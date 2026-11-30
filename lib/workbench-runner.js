/**
 * Workbench job runner.
 *
 * Owns the in-process job queue that walks a chain and generates its scenes in
 * order. Everything that touches the outside world is passed in as an adapter,
 * so this module decides *what* happens and the Host decides *how*:
 *
 * - `load(id)` / `save(workflow)` read and write the document;
 * - `generate(request)` runs one provider call and returns a stored clip;
 * - `tail(request)` extracts a join frame from a finished clip;
 * - `resolveAsset(asset)` maps a scene asset to a readable image on disk.
 *
 * That split is what lets the offline suite drive a whole chain with no network
 * and no ffmpeg.
 *
 * @module dsh-video-gen/lib/workbench-runner
 */

import {
  NODE_STATUS,
  alignParams,
  buildPrompt,
  chainOf,
  continuesFrom,
  currentRunOf,
  inboundEdgeOf,
  invalidateDownstream,
  isWellFormed,
  newId,
  nodeOf,
  nowIso,
  recordRun,
  refreshStatus,
  resolveMentions,
  validateNode,
} from './workbench.js'

/** Statuses a run passes through. */
const RUN_STATUS = Object.freeze({
  queued: 'queued',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'cancelled',
})

/**
 * Create one runner bound to a Host context.
 *
 * `generate` and `tail` must honour the `signal` they receive: cancellation is
 * cooperative, and a job is only *reported* cancelled once its in-flight call
 * has returned.
 */
const MAX_ATTEMPTS = 3
const RETRY_DELAYS_MS = [2000, 5000]

/**
 * Whether a failed generation is worth re-submitting.
 *
 * A transient network failure or a rate limit usually clears on the next try; a
 * rejected prompt, a bad key, or an unsupported duration does not, and retrying
 * those only spends quota to reach the same error three times.
 */
export function isRetryable(error) {
  if (error === null || error === undefined) return false
  const code = typeof error.code === 'string' ? error.code : ''
  if (['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE'].includes(code)) return true
  const status = Number(error.status ?? error.statusCode ?? 0)
  if (status === 408 || status === 425 || status === 429) return true
  if (status >= 500 && status <= 599) return true
  const message = String(error.message ?? error).toLowerCase()
  // Vendor prose is not structured, so the common phrasings are matched here
  // rather than inside each adapter.
  return /timeout|timed out|rate limit|too many requests|temporar|unavailable|econnreset|socket hang up|gateway|502|503|504/.test(message)
}

/** Wait before one retry, without letting a cancelled job sleep through it. */
function waitForRetry(delayMs, signal) {
  if (delayMs <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(finish, delayMs)
    function finish() {
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', finish)
      resolve()
    }
    // A cancel during the backoff must not wait out the delay.
    signal?.addEventListener?.('abort', finish, { once: true })
  })
}

export function createWorkbenchRunner({
  load,
  save,
  generate,
  tail,
  resolveAsset,
  workspaceRoot,
  config = () => ({}),
  logger,
  now = () => Date.now(),
}) {
  const deps = { workspaceRoot }
  /** workflowId -> job */
  const jobs = new Map()

  /** Describe one job for the browser. */
  function snapshotOf(job) {
    if (job === undefined) return undefined
    return {
      id: job.id,
      workflowId: job.workflowId,
      status: job.status,
      chain: job.chain,
      cursor: job.cursor,
      total: job.chain.length,
      currentNodeId: job.chain[job.cursor],
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      cancelled: job.cancelled,
      results: job.results,
      retrying: job.retrying,
      problems: job.problems,
      warnings: job.warnings,
      error: job.error,
      elapsedMs: now() - job.startedAtMs,
    }
  }

  /** The live job of one workflow, if any. */
  function jobOf(workflowId) {
    return jobs.get(String(workflowId))
  }

  /** True when a job is holding this workflow. */
  function isBusy(workflowId) {
    const job = jobs.get(String(workflowId))
    return job !== undefined && job.status === 'running'
  }

  /**
   * Start generating one chain.
   *
   * The whole chain is validated before anything is submitted, because paying
   * for scene 1 and scene 2 and then discovering scene 3 has no prompt is worse
   * than refusing up front.
   */
  /**
   * Answer "can this chain run" without submitting anything.
   *
   * `start` and this share the same checks; the difference is that nothing is
   * dispatched and no job is registered, so a preflight costs no provider quota.
   */
  async function inspect({ workflowId, nodeId, onlyStale = false }) {
    const id = String(workflowId)
    const workflow = await load(id)
    if (workflow === undefined) return { ok: false, code: 'missing', message: '工作流不存在' }
    if (isBusy(id)) {
      return { ok: false, code: 'busy', message: '这个工作流已经在生成中', job: snapshotOf(jobs.get(id)) }
    }
    if (!isWellFormed(workflow)) {
      return { ok: false, code: 'malformed', message: '链路结构异常（存在环路或分叉），请先修复连线' }
    }
    const head = nodeId ?? workflow.selectedChainHead ?? workflow.nodes[0]?.id
    if (head === undefined) return { ok: false, code: 'empty', message: '工作流里还没有场景' }

    let chain
    try {
      chain = chainOf(workflow, head)
    } catch (error) {
      return { ok: false, code: 'malformed', message: error instanceof Error ? error.message : String(error) }
    }
    if (onlyStale) {
      chain = chain.filter((entry) => {
        const node = nodeOf(workflow, entry)
        return node?.status === NODE_STATUS.stale || node?.status === NODE_STATUS.failed || node?.status === NODE_STATUS.cancelled
      })
      if (chain.length === 0) return { ok: false, code: 'nothing-to-do', message: '没有需要重新生成的场景' }
    }

    const problems = []
    for (const entry of chain) problems.push(...validateNode(workflow, nodeOf(workflow, entry), { checkTail: false }))
    if (problems.length > 0) return { ok: false, code: 'invalid', message: '还有场景没有配置完整', problems }

    const brokenTail = await checkJoinAvailability(workflow, chain, resolveAsset)
    if (brokenTail.length > 0) {
      return { ok: false, code: 'invalid', message: '衔接所需的素材或上游视频缺失', problems: brokenTail }
    }

    const { warnings } = alignParams(workflow, chain)
    return {
      ok: true,
      dryRun: true,
      workflowId: id,
      chain: [...chain],
      titles: chain.map((entry) => nodeOf(workflow, entry)?.title ?? entry),
      totalSeconds: chain.reduce((sum, entry) => sum + Number(nodeOf(workflow, entry)?.durationSeconds ?? 0), 0),
      warnings: warnings.map((warning) => warning.message),
    }
  }

  async function start({ workflowId, nodeId, onlyStale = false, signal }) {
    const id = String(workflowId)
    if (isBusy(id)) {
      return { ok: false, code: 'busy', message: '这个工作流已经在生成中', job: snapshotOf(jobs.get(id)) }
    }
    const workflow = await load(id)
    if (workflow === undefined) return { ok: false, code: 'missing', message: '工作流不存在' }
    if (!isWellFormed(workflow)) {
      return { ok: false, code: 'malformed', message: '链路结构异常（存在环路或分叉），请先修复连线' }
    }
    // Pin the workspace before the first clip lands: a job has no request to
    // read a session from, and an unpinned root would file clips under the
    // harness's launch directory.
    await pinWorkspace(workflow)

    const head = nodeId ?? workflow.selectedChainHead ?? workflow.nodes[0]?.id
    if (head === undefined) return { ok: false, code: 'empty', message: '工作流里还没有场景' }

    let chain
    try {
      chain = chainOf(workflow, head)
    } catch (error) {
      return { ok: false, code: 'malformed', message: error instanceof Error ? error.message : String(error) }
    }
    if (onlyStale) {
      chain = chain.filter((entry) => {
        const node = nodeOf(workflow, entry)
        return node?.status === NODE_STATUS.stale || node?.status === NODE_STATUS.failed || node?.status === NODE_STATUS.cancelled
      })
      if (chain.length === 0) return { ok: false, code: 'nothing-to-do', message: '没有需要重新生成的场景' }
    }

    const problems = []
    // The tail check is deliberately off here: a joined scene whose upstream is
    // earlier in this same chain will have a clip by the time it runs, and
    // `checkJoinAvailability` below is the one that knows the difference.
    for (const entry of chain) problems.push(...validateNode(workflow, nodeOf(workflow, entry), { checkTail: false }))
    if (problems.length > 0) {
      return { ok: false, code: 'invalid', message: '还有场景没有配置完整', problems }
    }

    const brokenTail = await checkJoinAvailability(workflow, chain, resolveAsset)
    if (brokenTail.length > 0) {
      return { ok: false, code: 'invalid', message: '衔接所需的素材或上游视频缺失', problems: brokenTail }
    }

    const { effective, warnings } = alignParams(workflow, chain)
    for (const warning of warnings) {
      const node = nodeOf(workflow, warning.nodeId)
      if (node !== undefined && warning.code === 'aligned') node.warningsSeen = [...(node.warningsSeen ?? []), warning.message]
    }

    const job = {
      id: newId('job'),
      workflowId: id,
      status: 'running',
      chain: [...chain],
      cursor: 0,
      results: [],
      problems: [],
      warnings: warnings.map((warning) => warning.message),
      cancelled: false,
      startedAt: nowIso(),
      startedAtMs: now(),
      controller: new AbortController(),
      effective,
    }
    // A caller-supplied signal (an aborted tool call, a page-level cancel)
    // forwards into the job's own controller so both paths stop the same work.
    if (signal !== undefined) {
      if (signal.aborted) job.controller.abort(signal.reason)
      else signal.addEventListener('abort', () => job.controller.abort(signal.reason), { once: true })
    }
    jobs.set(id, job)

    // Run detached: the HTTP request returns immediately and the browser polls.
    void drive(job, workflow).catch((error) => {
      job.status = 'failed'
      job.error = error instanceof Error ? error.message : String(error)
      job.finishedAt = nowIso()
      logger?.warn?.(`dsh-video-gen: 工作流任务异常结束：${job.error}`)
    })

    return { ok: true, job: snapshotOf(job) }
  }

  /**
   * Walk the chain, one scene at a time.
   *
   * Each scene is written back to disk as it settles, so a page reload during a
   * long job shows the true progress instead of the state from before it began.
   */
  async function drive(job, workflow) {
    const cfg = config()
    try {
      for (let index = 0; index < job.chain.length; index += 1) {
        job.cursor = index
        const nodeId = job.chain[index]
        const node = nodeOf(workflow, nodeId)
        if (node === undefined) continue

        if (job.controller.signal.aborted) {
          job.cancelled = true
          job.status = 'cancelled'
          break
        }

        const inbound = inboundEdgeOf(workflow, nodeId)
        const continuation = inbound?.continuation === true
        const params = job.effective.get(nodeId) ?? {}

        // First frame: the upstream tail when joined, the scene's own material
        // when not. No third option — a joined scene must not silently fall back
        // to its own asset, because that is exactly the cut the user asked to avoid.
        let firstFrame
        let upstreamRun
        if (continuation) {
          const upstreamNode = nodeOf(workflow, inbound.from)
          upstreamRun = currentRunOf(upstreamNode)
          if (upstreamRun === undefined) {
            failNode(workflow, node, '上游场景还没有可用视频，无法衔接')
            job.results.push({ nodeId, status: RUN_STATUS.failed, error: node.runs.at(-1)?.error })
            break
          }
          const extracted = await tail({
            workflow,
            nodeId: inbound.from,
            run: upstreamRun,
            skipFrames: workflow.continuationDefaults?.tailSkipFrames ?? 2,
            signal: job.controller.signal,
          })
          if (extracted?.ok !== true) {
            failNode(workflow, node, `上游尾帧不可用：${extracted?.error ?? '未知原因'}`)
            job.results.push({ nodeId, status: RUN_STATUS.failed, error: node.runs.at(-1)?.error })
            break
          }
          firstFrame = { path: extracted.path, source: extracted.source ?? 'upstream-tail', upstreamNodeId: inbound.from }
          for (const warning of extracted.warnings ?? []) {
            node.warningsSeen = [...(node.warningsSeen ?? []), warning]
          }
        } else {
          const asset = await pickSelfFrame(node, resolveAsset)
          if (asset === undefined) {
            failNode(workflow, node, '该场景缺少可用作图首帧的素材（需要一张背景图或角色图）')
            job.results.push({ nodeId, status: RUN_STATUS.failed, error: node.runs.at(-1)?.error })
            break
          }
          firstFrame = { path: asset.path, source: 'asset', assetId: asset.id }
        }

        const prompt = buildPrompt(workflow, node, { continuation })
        const run = {
          id: newId('run'),
          nodeId,
          status: RUN_STATUS.running,
          startedAt: nowIso(),
          provider: params.provider ?? cfg.provider ?? 'seedance',
          model: params.model ?? '',
          durationSeconds: node.durationSeconds,
          seed: params.seed ?? undefined,
          firstFrame,
          submittedPrompt: prompt,
          warnings: [],
        }
        node.status = NODE_STATUS.generating
        node.updatedAt = nowIso()
        await save(workflow)

        let outcome
        let attempt = 0
        try {
          // A transient failure is retried before it stops the chain: a whole
          // storyboard should not die because one scene hit a 429.
          for (;;) {
            attempt += 1
            try {
              outcome = await generate({
                workflow,
                node,
                run,
                prompt,
                params,
                firstFrame,
                signal: job.controller.signal,
              })
              break
            } catch (retryError) {
              const aborted = job.controller.signal.aborted
              if (aborted || attempt >= MAX_ATTEMPTS || !isRetryable(retryError)) throw retryError
              const delay = RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)]
              run.attempts = attempt
              const said = retryError instanceof Error ? retryError.message : String(retryError)
              run.warnings = [...(run.warnings ?? []), `第 ` + String(attempt) + ` 次失败，` + String(Math.round(delay / 1000)) + ` 秒后重试：` + said]
              await save(workflow)
              job.retrying = { nodeId, attempt, delayMs: delay }
              await waitForRetry(delay, job.controller.signal)
              job.retrying = undefined
            }
          }
        } catch (error) {
          const aborted = job.controller.signal.aborted
          const message = aborted
            ? '生成已取消'
            : error instanceof Error ? error.message : String(error)
          run.status = aborted ? RUN_STATUS.cancelled : RUN_STATUS.failed
          run.finishedAt = nowIso()
          run.error = message
          recordRun(node, run)
          node.status = aborted ? NODE_STATUS.cancelled : NODE_STATUS.failed
          job.results.push({ nodeId, status: run.status, error: message, attempts: run.attempts ?? attempt })
          await save(workflow)
          if (aborted) {
            job.cancelled = true
            job.status = 'cancelled'
            break
          }
          // A failed scene stops the chain: every downstream scene would join on
          // a frame that does not exist.
          break
        }

        run.status = RUN_STATUS.succeeded
        run.finishedAt = nowIso()
        // The adapter reports the provider's own terminal status and the stored
        // clip. Its `status` is a vendor word ("completed"), so it lands in a
        // separate field: overwriting the run's own status here would leave
        // `latestSucceededRun` unable to find the run that just finished.
        const produced = outcome ?? {}
        const { status: providerStatus, ...rest } = produced
        Object.assign(run, rest)
        if (providerStatus !== undefined) run.providerStatus = String(providerStatus)
        recordRun(node, run)
        node.status = NODE_STATUS.succeeded
        job.results.push({
          nodeId,
          status: RUN_STATUS.succeeded,
          runId: run.id,
          savedTo: run.savedTo,
          warnings: run.warnings,
        })
        invalidateDownstream(workflow, nodeId, `${node.title} 已重新生成`)
        await save(workflow)

        // A cancel that arrived while the provider was still working keeps the
        // clip — the render was paid for — but stops the chain here.
        if (job.controller.signal.aborted) {
          job.cancelled = true
          job.status = 'cancelled'
          break
        }
      }
    } finally {
      if (job.status === 'running') {
        job.status = job.cancelled ? 'cancelled' : job.results.some((row) => row.status === RUN_STATUS.failed) ? 'partial' : 'done'
      }
      job.finishedAt = nowIso()
      // The finished job stays readable for a while so a late poll still sees
      // the result, then the entry is dropped to keep the map small.
      setTimeout(() => {
        if (jobs.get(job.workflowId)?.id === job.id) jobs.delete(job.workflowId)
      }, 60000).unref?.()
    }
  }

  /** Record one failure on a node without inventing a run for it. */
  function failNode(workflow, node, message) {
    const run = {
      id: newId('run'),
      nodeId: node.id,
      status: RUN_STATUS.failed,
      startedAt: nowIso(),
      finishedAt: nowIso(),
      provider: '',
      model: '',
      durationSeconds: node.durationSeconds,
      firstFrame: { source: 'asset', path: '' },
      submittedPrompt: '',
      warnings: [],
      error: message,
    }
    recordRun(node, run)
    node.status = NODE_STATUS.failed
    node.updatedAt = nowIso()
  }

  /** Regenerate exactly one scene, leaving its neighbours' results alone. */
  async function regenerateNode({ workflowId, nodeId, signal }) {
    const id = String(workflowId)
    if (isBusy(id)) return { ok: false, code: 'busy', message: '这个工作流已经在生成中' }
    const workflow = await load(id)
    if (workflow === undefined) return { ok: false, code: 'missing', message: '工作流不存在' }
    const node = nodeOf(workflow, nodeId)
    if (node === undefined) return { ok: false, code: 'missing', message: '场景不存在' }

    // A single-scene regeneration still has to respect the chain: its own
    // upstream must already have a clip when it is joined.
    const problems = validateNode(workflow, node)
    if (problems.length > 0) return { ok: false, code: 'invalid', message: '场景还没有配置完整', problems }
    const { effective } = alignParams(workflow, chainOf(workflow, nodeId))
    const job = {
      id: newId('job'),
      workflowId: id,
      status: 'running',
      chain: [nodeId],
      cursor: 0,
      results: [],
      problems: [],
      warnings: [],
      cancelled: false,
      startedAt: nowIso(),
      startedAtMs: now(),
      controller: new AbortController(),
      effective,
    }
    if (signal !== undefined) {
      if (signal.aborted) job.controller.abort(signal.reason)
      else signal.addEventListener('abort', () => job.controller.abort(signal.reason), { once: true })
    }
    jobs.set(id, job)
    void drive(job, workflow).catch((error) => {
      job.status = 'failed'
      job.error = error instanceof Error ? error.message : String(error)
      job.finishedAt = nowIso()
    })
    return { ok: true, job: snapshotOf(job) }
  }

  /** Ask one running job to stop; the report arrives on the next poll. */
  function cancel(workflowId) {
    const job = jobs.get(String(workflowId))
    if (job === undefined || job.status !== 'running') {
      return { ok: false, code: 'idle', message: '这个工作流没有正在进行的生成' }
    }
    job.cancelled = true
    job.controller.abort(new Error('用户取消了生成'))
    return { ok: true, job: snapshotOf(job) }
  }

  /**
   * Confirm every join in the chain can be built before spending anything.
   *
   * Checks the two inputs a joined scene needs: an upstream clip that already
   * exists, and a readable own-asset image for a scene that starts cold.
   */
  async function checkJoinAvailability(workflow, chain, resolveAssetFn) {
    const problems = []
    for (const nodeId of chain) {
      const node = nodeOf(workflow, nodeId)
      if (node === undefined) continue
      if (continuesFrom(workflow, nodeId)) {
        const inbound = inboundEdgeOf(workflow, nodeId)
        const upstream = nodeOf(workflow, inbound.from)
        // A joined scene is satisfied by a live upstream clip *earlier in this
        // same chain*, which the run itself will produce; only a cold start
        // (a joined scene whose upstream is outside the chain) needs one now.
        const upstreamInChain = inbound !== undefined && chain.includes(inbound.from) && chain.indexOf(inbound.from) < chain.indexOf(nodeId)
        if (!upstreamInChain && currentRunOf(upstream) === undefined) {
          problems.push({
            nodeId,
            code: 'no-upstream-clip',
            message: `${node.title} 开启了衔接，但上游「${upstream?.title ?? inbound.from}」还没有可用视频`,
          })
        }
        continue
      }
      const asset = await pickSelfFrame(node, resolveAssetFn)
      if (asset === undefined) {
        problems.push({ nodeId, code: 'no-first-frame', message: `${node.title} 缺少可用作图首帧的素材` })
      }
    }
    return problems
  }

  /** Record the workspace this storyboard writes into, once. */
  async function pinWorkspace(workflow) {
    if (typeof deps?.workspaceRoot !== 'function') return undefined
    const root = deps.workspaceRoot(workflow)
    if (typeof root !== 'string' || root.trim().length === 0) return undefined
    if (typeof workflow.workspaceRoot === 'string' && workflow.workspaceRoot.trim().length > 0) return workflow.workspaceRoot
    workflow.workspaceRoot = root.trim()
    await save(workflow)
    return workflow.workspaceRoot
  }

  /** Recompute every node's resting status after an edit. */
  async function refreshAll({ workflowId }) {
    const workflow = await load(workflowId)
    if (workflow === undefined) return undefined
    for (const node of workflow.nodes) refreshStatus(workflow, node)
    return save(workflow)
  }

  return {
    start,
    inspect,
    regenerateNode,
    cancel,
    jobOf,
    snapshotOf,
    isBusy,
    refreshAll,
    runStatus: RUN_STATUS,
    /** Exposed for the route layer so it can decide "already running". */
    activeJobs: () => [...jobs.values()].map((job) => snapshotOf(job)),
  }
}

/**
 * The image a cold scene starts from: its own background first, then any
 * character image, then any prop. A scene with none cannot be generated.
 */
export async function pickSelfFrame(node, resolveAsset) {
  const order = ['background', 'character', 'prop']
  const usable = [...(node?.assets ?? [])]
    .filter((asset) => String(asset.name ?? '').trim().length > 0)
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  for (const asset of usable) {
    const resolved = await resolveAsset?.(asset)
    if (resolved?.ok === true && typeof resolved.path === 'string') return { ...asset, path: resolved.path }
  }
  return undefined
}

/** Every `@名称` a segment points at, resolved to the node's assets. */
export function mentionTargets(node, segment) {
  const resolved = resolveMentions(node, segment?.text ?? '')
  return resolved
}
