/**
 * Workbench domain model for dsh-video-gen.
 *
 * A workbench is a linear chain of scene nodes joined by one-way edges. This
 * module owns everything that can be decided without touching the network or
 * the filesystem: id generation, validation, graph algorithms, prompt assembly,
 * parameter alignment, staleness propagation, and the run state machine.
 *
 * It is deliberately pure. The store, the ffmpeg helpers, and the HTTP routes
 * all build on these functions, and the offline test suite drives them directly.
 *
 * @module dsh-video-gen/lib/workbench
 */

/** Every status a scene node can hold. */
export const NODE_STATUS = Object.freeze({
  empty: 'empty',
  ready: 'ready',
  pending: 'pending',
  generating: 'generating',
  succeeded: 'succeeded',
  failed: 'failed',
  stale: 'stale',
  cancelled: 'cancelled',
})

/** Statuses that carry a playable clip. */
const PLAYABLE = new Set([NODE_STATUS.succeeded, NODE_STATUS.stale])

/** Asset kinds a node can hold. */
export const ASSET_KINDS = Object.freeze(['character', 'background', 'prop'])

/** Allowed transition kinds for export. */
export const TRANSITIONS = Object.freeze(['none', 'fade', 'crossfade'])

/** Hard ceiling on one node's duration; the providers themselves cap lower. */
export const MAX_DURATION_SECONDS = 60
export const MIN_DURATION_SECONDS = 1

/** Longest prompt segment text this plugin will forward. */
export const MAX_SEGMENT_CHARS = 2000

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

let counter = 0

/**
 * A short, collision-resistant id.
 *
 * `crypto.randomUUID` is available on every supported runtime, but ids are also
 * persisted in JSON that a user may hand-edit, so they stay short and readable.
 */
export function newId(prefix = 'id') {
  counter = (counter + 1) % 100000
  const random = Math.random().toString(36).slice(2, 8)
  const stamp = Date.now().toString(36).slice(-6)
  return `${prefix}_${stamp}${counter.toString(36)}${random}`
}

/** Current time as the ISO string this module stores everywhere. */
export function nowIso() {
  return new Date().toISOString()
}

// ---------------------------------------------------------------------------
// Empty shapes
// ---------------------------------------------------------------------------

/** A workflow's parameter block; every field may be null to mean "provider default". */
export function emptyParams() {
  return {
    provider: null,
    model: null,
    resolution: null,
    fps: null,
    seed: null,
    motionStrength: null,
  }
}

/** An empty asset of one kind, ready for the editor to fill in. */
export function emptyAsset(kind = 'character', name = '') {
  return {
    id: newId('asset'),
    kind: ASSET_KINDS.includes(kind) ? kind : 'character',
    name,
    attachmentId: undefined,
    workspacePath: undefined,
    mediaType: 'image/jpeg',
    bytes: 0,
    width: undefined,
    height: undefined,
    notes: undefined,
  }
}

/** An empty prompt segment. */
export function emptySegment(startSec = 0, endSec = 3, text = '') {
  return {
    id: newId('seg'),
    startSec: clampNumber(startSec, 0, MAX_DURATION_SECONDS, 0),
    endSec: clampNumber(endSec, 0, MAX_DURATION_SECONDS, 3),
    text,
    mentions: [],
  }
}

/** A new scene node placed at the given canvas coordinate. */
export function emptyNode({ title = '场景', x = 0, y = 0, durationSeconds = 5 } = {}) {
  const stamp = nowIso()
  return {
    id: newId('node'),
    title,
    x: Math.round(Number(x) || 0),
    y: Math.round(Number(y) || 0),
    durationSeconds: clampNumber(durationSeconds, MIN_DURATION_SECONDS, MAX_DURATION_SECONDS, 5),
    globalPromptOverride: '',
    assets: [],
    segments: [],
    paramsOverride: null,
    status: NODE_STATUS.empty,
    staleReason: undefined,
    staleAcknowledged: false,
    staleAt: undefined,
    runs: [],
    currentRunId: undefined,
    createdAt: stamp,
    updatedAt: stamp,
  }
}

/** A new, empty workflow. */
export function emptyWorkflow({ name = '未命名工作流' } = {}) {
  const stamp = nowIso()
  return {
    id: newId('wf'),
    name,
    createdAt: stamp,
    updatedAt: stamp,
    globalPrompt: '',
    params: emptyParams(),
    continuationDefaults: { tailSkipFrames: 2 },
    export: { transition: 'fade', transitionMs: 500 },
    nodes: [],
    edges: [],
    selectedChainHead: undefined,
    workspaceRoot: undefined,
  }
}

/**
 * Where a storyboard's clips are filed.
 *
 * A storyboard is authored from a project, so its clips belong in that project.
 * The path is stored on the document the first time a generation runs, because
 * a job has no request to read a session from: `process.cwd()` there is the
 * harness's own launch directory, which would scatter clips outside the user's
 * workspace.
 */
export function workspaceOf(workflow) {
  const stored = typeof workflow?.workspaceRoot === 'string' ? workflow.workspaceRoot.trim() : ''
  return stored.length > 0 ? stored : undefined
}

/** Remember the root this storyboard writes into; an existing value is kept. */
export function setWorkspace(workflow, root) {
  if (typeof root !== 'string' || root.trim().length === 0) return undefined
  if (workspaceOf(workflow) !== undefined) return workflow.workspaceRoot
  workflow.workspaceRoot = root.trim()
  workflow.updatedAt = nowIso()
  return workflow.workspaceRoot
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function clampNumber(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The node with this id, or undefined. */
export function nodeOf(workflow, nodeId) {
  return (workflow?.nodes ?? []).find((node) => node.id === nodeId)
}

/** The node's display title, falling back to its id. */
export function titleOf(workflow, nodeId) {
  return nodeOf(workflow, nodeId)?.title ?? nodeId
}

/** The inbound edge of one node, if it has a predecessor. */
export function inboundEdgeOf(workflow, nodeId) {
  return (workflow?.edges ?? []).find((edge) => edge.to === nodeId)
}

/** The outbound edge of one node, if it has a successor. */
export function outboundEdgeOf(workflow, nodeId) {
  return (workflow?.edges ?? []).find((edge) => edge.from === nodeId)
}

/** The first background asset's name, or null when the node has none. */
export function backgroundNameOf(node) {
  const background = (node?.assets ?? []).find((asset) => asset.kind === 'background')
  const name = typeof background?.name === 'string' ? background.name.trim() : ''
  return name.length > 0 ? name : null
}

/** True when this node is waiting on an upstream tail frame. */
export function continuesFrom(workflow, nodeId) {
  return inboundEdgeOf(workflow, nodeId)?.continuation === true
}

// ---------------------------------------------------------------------------
// Graph algorithms
// ---------------------------------------------------------------------------

/**
 * True when `target` is reachable from `start` by following edges forward.
 *
 * Cycle detection uses this with the arguments reversed: before adding
 * `from -> to`, ask whether `to` already reaches `from`.
 */
export function reaches(workflow, start, target) {
  const edges = workflow?.edges ?? []
  const seen = new Set()
  const stack = [start]
  while (stack.length > 0) {
    const current = stack.pop()
    if (current === target) return true
    if (seen.has(current)) continue
    seen.add(current)
    for (const edge of edges) if (edge.from === current) stack.push(edge.to)
  }
  return false
}

/**
 * Validate one candidate edge without mutating the graph.
 *
 * Returns `{ ok: true, warnings }` or `{ ok: false, code, message }`. The
 * background-mismatch case is a warning, not a rejection: it becomes a prompt
 * the user may decline.
 */
export function validateEdge(workflow, from, to) {
  if (from === to) {
    return { ok: false, code: 'self-loop', message: '场景不能连到自己' }
  }
  const fromNode = nodeOf(workflow, from)
  const toNode = nodeOf(workflow, to)
  if (fromNode === undefined) return { ok: false, code: 'missing-from', message: `找不到上游场景 ${from}` }
  if (toNode === undefined) return { ok: false, code: 'missing-to', message: `找不到下游场景 ${to}` }
  if ((workflow.edges ?? []).some((edge) => edge.to === to && edge.from !== from)) {
    return { ok: false, code: 'second-inbound', message: '一个场景只能有一个上游' }
  }
  if ((workflow.edges ?? []).some((edge) => edge.from === from && edge.to !== to)) {
    return { ok: false, code: 'second-outbound', message: '一个场景只能有一个下游' }
  }
  if (reaches(workflow, to, from)) {
    return { ok: false, code: 'cycle', message: '不能成环：这条线会绕回上游' }
  }
  const warnings = []
  const backgroundFrom = backgroundNameOf(fromNode)
  const backgroundTo = backgroundNameOf(toNode)
  const signature = `${backgroundFrom ?? '∅'}→${backgroundTo ?? '∅'}`
  if (backgroundFrom !== backgroundTo) {
    warnings.push({
      code: 'background-mismatch',
      signature,
      message: '检测到前后场景背景不一致，直接衔接可能导致画面跳变。建议关闭衔接，或统一前后背景素材。',
    })
  }
  return { ok: true, warnings, backgroundSignature: signature }
}

/** Append an edge after validation; returns the new edge or the rejection. */
export function addEdge(workflow, from, to, { continuation = true, acknowledged = false } = {}) {
  const check = validateEdge(workflow, from, to)
  if (!check.ok) return check
  const mismatch = check.warnings.find((warning) => warning.code === 'background-mismatch')
  const edge = {
    id: newId('edge'),
    from,
    to,
    continuation: continuation !== false,
    backgroundMismatchAcknowledged: mismatch === undefined ? false : acknowledged === true,
    backgroundMismatchSignature: mismatch?.signature,
    createdAt: nowIso(),
  }
  workflow.edges = [...(workflow.edges ?? []), edge]
  workflow.updatedAt = nowIso()
  return { ok: true, edge, warnings: check.warnings }
}

/** Remove one edge. */
export function removeEdge(workflow, edgeId) {
  const before = (workflow.edges ?? []).length
  workflow.edges = (workflow.edges ?? []).filter((edge) => edge.id !== edgeId)
  workflow.updatedAt = nowIso()
  return workflow.edges.length !== before
}

/** Flip one edge's continuation; returns the updated edge or undefined. */
export function setContinuation(workflow, edgeId, continuation) {
  const edge = (workflow.edges ?? []).find((candidate) => candidate.id === edgeId)
  if (edge === undefined) return undefined
  edge.continuation = continuation !== false
  // Turning continuation off answers the background question: there is no join
  // left to disagree about, so the acknowledgement is cleared with it.
  if (edge.continuation === false) {
    edge.backgroundMismatchAcknowledged = false
    edge.backgroundMismatchSignature = undefined
  }
  workflow.updatedAt = nowIso()
  return edge
}

/**
 * The ordered chain a node belongs to: from its head, along outbound edges.
 *
 * Throws when the stored graph is cyclic, which can only happen if a document
 * was edited by hand; the caller opens such a workflow read-only.
 */
export function chainOf(workflow, nodeId) {
  if (nodeOf(workflow, nodeId) === undefined) return []
  let head = nodeId
  const guard = new Set()
  while (true) {
    if (guard.has(head)) throw new Error('图结构损坏：检测到环路')
    guard.add(head)
    const inbound = inboundEdgeOf(workflow, head)
    if (inbound === undefined) break
    head = inbound.from
  }
  const chain = [head]
  const seen = new Set([head])
  while (true) {
    const out = outboundEdgeOf(workflow, chain[chain.length - 1])
    if (out === undefined) break
    if (seen.has(out.to)) throw new Error('图结构损坏：检测到环路')
    seen.add(out.to)
    chain.push(out.to)
  }
  return chain
}

/** Every chain in the workflow, each starting at a node with no predecessor. */
export function allChains(workflow) {
  const heads = (workflow?.nodes ?? [])
    .filter((node) => inboundEdgeOf(workflow, node.id) === undefined)
    .map((node) => node.id)
  return heads.map((head) => chainOf(workflow, head))
}

/** True when the workflow's stored graph is acyclic and every node has at most one predecessor and successor. */
export function isWellFormed(workflow) {
  try {
    const chains = allChains(workflow)
    const total = chains.reduce((sum, chain) => sum + chain.length, 0)
    if (total !== (workflow?.nodes ?? []).length) return false
    for (const chain of chains) {
      if (new Set(chain).size !== chain.length) return false
    }
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Materials and prompt segments
// ---------------------------------------------------------------------------

/** Reject a duplicate asset name inside one node. */
export function assetNameConflict(node, name, ignoreAssetId) {
  const wanted = String(name ?? '').trim().toLowerCase()
  if (wanted.length === 0) return false
  return (node?.assets ?? []).some((asset) => asset.id !== ignoreAssetId && String(asset.name ?? '').trim().toLowerCase() === wanted)
}

/** Insert or replace one asset, keeping the node's status honest. */
export function upsertAsset(node, asset) {
  const candidate = {
    ...emptyAsset(asset.kind, asset.name),
    ...asset,
    name: String(asset.name ?? '').trim(),
  }
  if (assetNameConflict(node, candidate.name, candidate.id)) {
    return { ok: false, code: 'duplicate-name', message: `本场景已有同名素材「${candidate.name}」` }
  }
  const existing = (node.assets ?? []).findIndex((entry) => entry.id === candidate.id)
  node.assets = existing === -1
    ? [...(node.assets ?? []), candidate]
    : node.assets.map((entry, index) => (index === existing ? { ...entry, ...candidate } : entry))
  node.updatedAt = nowIso()
  return { ok: true, asset: candidate }
}

/** Remove one asset and report the prompt mentions that pointed at it. */
export function removeAsset(node, assetId) {
  const asset = (node.assets ?? []).find((entry) => entry.id === assetId)
  if (asset === undefined) return { ok: false, code: 'missing' }
  node.assets = (node.assets ?? []).filter((entry) => entry.id !== assetId)
  const brokenSegments = (node.segments ?? [])
    .filter((segment) => parseMentions(segment.text).includes(String(asset.name ?? '').trim()))
    .map((segment) => segment.id)
  node.updatedAt = nowIso()
  return { ok: true, asset, brokenSegments }
}

/**
 * Every `@名称` token in one prompt text, in order of appearance.
 *
 * A token runs from `@` to the next whitespace, so Chinese names without spaces
 * work: `@角色甲微笑` would be one token, which is why the editor inserts a
 * space after an autocompleted mention.
 */
export function parseMentions(text) {
  const found = []
  const source = String(text ?? '')
  const pattern = /@([^\s@,，。；;:：、]+)/g
  let match = pattern.exec(source)
  while (match !== null) {
    found.push(match[1])
    match = pattern.exec(source)
  }
  return found
}

/** Resolve each mention against the node's assets. */
export function resolveMentions(node, text) {
  return parseMentions(text).map((name) => {
    const asset = (node?.assets ?? []).find((entry) => String(entry.name ?? '').trim() === name)
    return { name, assetId: asset?.id ?? null }
  })
}

/**
 * Normalize one node's segments: sort, clamp to the node's duration window,
 * push overlapping starts forward, and record what the editor should highlight.
 *
 * The returned `issues` are advisory; the caller may still save. Validation
 * errors are reported separately by `validateNode`.
 */
export function normalizeSegments(node) {
  const duration = clampNumber(node.durationSeconds, MIN_DURATION_SECONDS, MAX_DURATION_SECONDS, 5)
  const sorted = [...(node?.segments ?? [])].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
  const issues = []
  const out = []
  let cursor = 0
  for (const segment of sorted) {
    let start = Math.max(0, Number(segment.startSec) || 0)
    let end = Number(segment.endSec)
    if (!Number.isFinite(end)) end = start + 1
    if (end <= start) {
      issues.push({ code: 'empty-range', segmentId: segment.id, message: '该段结束时间不晚于开始时间' })
      continue
    }
    if (start < cursor) {
      issues.push({ code: 'overlap', segmentId: segment.id, message: `与前一段重叠，起点已从 ${start}s 调到 ${cursor}s` })
      start = cursor
    }
    const overflow = end > duration
    if (overflow) {
      issues.push({ code: 'overflow', segmentId: segment.id, message: `超出 ${String(duration)}s 时长 ${(end - duration).toFixed(2)}s，将被裁剪` })
    }
    const clipped = Math.min(end, duration)
    if (clipped <= start) {
      issues.push({ code: 'fully-clipped', segmentId: segment.id, message: '该段完全在时长之外，生成时会被忽略' })
      continue
    }
    const text = String(segment.text ?? '').slice(0, MAX_SEGMENT_CHARS)
    if (text.length !== String(segment.text ?? '').length) {
      issues.push({ code: 'too-long', segmentId: segment.id, message: `文本过长，已截断到 ${String(MAX_SEGMENT_CHARS)} 字符` })
    }
    out.push({
      id: segment.id ?? newId('seg'),
      startSec: start,
      endSec: clipped,
      text,
      mentions: resolveMentions(node, text),
    })
    cursor = clipped
  }
  // Gaps are computed after clipping, against the node's own duration.
  const gaps = []
  let position = 0
  for (const segment of out) {
    if (segment.startSec > position) gaps.push({ startSec: position, endSec: segment.startSec })
    position = Math.max(position, segment.endSec)
  }
  if (position < duration) gaps.push({ startSec: position, endSec: duration })
  return { segments: out, issues, gaps, duration }
}

// ---------------------------------------------------------------------------
// Prompt assembly
// ---------------------------------------------------------------------------

/**
 * The final prompt handed to a provider.
 *
 * The global prompt carries style, quality, and camera language and always goes
 * first; the node's own timed segments follow, so anything the node states wins
 * on a shared dimension without any semantic merging (which no one can do
 * reliably).
 */
export function buildPrompt(workflow, node, { continuation = false } = {}) {
  // A node's own override wins, but an empty override is not an override: it
  // means "inherit the workflow's global line", not "have no global line".
  const override = typeof node?.globalPromptOverride === 'string' ? node.globalPromptOverride.trim() : ''
  const global = override.length > 0 ? override : String(workflow?.globalPrompt ?? '').trim()
  const { segments, duration } = normalizeSegments(node)
  const parts = [global]
  if (continuation) {
    // The first frame already exists, so only the change is described.
    parts.push('画面延续自上一帧，保持主体形象、构图与配色不变。')
  }
  let cursor = 0
  for (const segment of segments) {
    if (segment.startSec > cursor) parts.push(`${formatSec(cursor)}-${formatSec(segment.startSec)} 秒：维持当前状态。`)
    parts.push(`${formatSec(segment.startSec)}-${formatSec(segment.endSec)} 秒：${segment.text}`)
    cursor = segment.endSec
  }
  if (cursor < duration) parts.push(`${formatSec(cursor)}-${formatSec(duration)} 秒：维持当前状态。`)
  return parts.filter((part) => part.length > 0).join(' ').trim()
}

function formatSec(value) {
  const number = Number(value)
  return Number.isInteger(number) ? String(number) : number.toFixed(1)
}

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

/** Merge a node's override over the workflow's parameters. */
export function mergeParams(workflow, node) {
  const base = { ...emptyParams(), ...(workflow?.params ?? {}) }
  const override = isRecord(node?.paramsOverride) ? node.paramsOverride : {}
  const out = { ...base }
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined || value === null) continue
    out[key] = value
  }
  return out
}

/**
 * Resolve the parameter block every node in a chain will use.
 *
 * Once a link is a continuation, the downstream node must match its upstream
 * exactly — seed included, because the same first frame with a different seed
 * produces different noise and reads as a cut rather than a continuation.
 */
export function alignParams(workflow, chain) {
  const effective = new Map()
  const warnings = []
  for (const nodeId of chain) {
    const node = nodeOf(workflow, nodeId)
    if (node === undefined) continue
    const inbound = inboundEdgeOf(workflow, nodeId)
    const own = mergeParams(workflow, node)
    if (inbound?.continuation !== true) {
      effective.set(nodeId, own)
      continue
    }
    const upstream = effective.get(inbound.from)
    if (upstream === undefined) {
      warnings.push({ nodeId, code: 'broken-order', message: '链路顺序异常，无法对齐上游参数', fields: [] })
      effective.set(nodeId, own)
      continue
    }
    const aligned = { ...upstream }
    const differing = Object.keys(aligned).filter((key) => {
      const mine = own[key]
      return mine !== undefined && mine !== null && String(mine) !== String(aligned[key])
    })
    if (differing.length > 0) {
      warnings.push({
        nodeId,
        code: 'aligned',
        fields: differing,
        message: `衔接场景的参数必须与上游一致，已自动对齐上游（${differing.join(', ')}）`,
      })
    }
    effective.set(nodeId, aligned)
  }
  return { effective, warnings }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Every reason this node cannot be generated right now.
 *
 * `assets` may carry an `exists` flag set by the caller after checking the
 * filesystem; a missing file is reported here rather than at request time.
 */
export function validateNode(workflow, node, { checkTail = true } = {}) {
  const problems = []
  if (node === undefined) return [{ nodeId: null, code: 'missing-node', message: '场景不存在' }]

  const backgrounds = (node.assets ?? []).filter((asset) => asset.kind === 'background')
  if (backgrounds.length === 0) {
    problems.push({ nodeId: node.id, code: 'no-background', message: `${node.title} 缺少背景素材` })
  }
  for (const asset of node.assets ?? []) {
    if (String(asset.name ?? '').trim().length === 0) {
      problems.push({ nodeId: node.id, code: 'unnamed-asset', message: `${node.title} 有素材没有名称` })
    }
    if (asset.exists === false) {
      problems.push({ nodeId: node.id, code: 'missing-file', message: `${node.title} 的素材「${asset.name}」文件不存在` })
    }
  }

  const { segments, issues } = normalizeSegments(node)
  if (segments.length === 0) {
    problems.push({ nodeId: node.id, code: 'no-prompt', message: `${node.title} 没有可用提示词` })
  }
  const allClipped = issues.some((issue) => issue.code === 'fully-clipped') && segments.length === 0
  if (allClipped) {
    problems.push({ nodeId: node.id, code: 'prompt-out-of-range', message: `${node.title} 的提示词全部超出时长` })
  }

  // Mentions are checked against the raw text, not the normalized segments: a
  // line that got clipped away still shows a broken reference in the editor.
  for (const segment of node.segments ?? []) {
    for (const mention of resolveMentions(node, segment.text)) {
      if (mention.assetId === null) {
        problems.push({
          nodeId: node.id,
          code: 'dangling-mention',
          message: `${node.title} 的提示词引用了不存在的素材 @${mention.name}`,
        })
      }
    }
  }

  if (checkTail) {
    const inbound = inboundEdgeOf(workflow, node.id)
    if (inbound?.continuation === true) {
      const upstream = nodeOf(workflow, inbound.from)
      const upstreamRun = latestSucceededRun(upstream)
      if (upstreamRun === undefined) {
        problems.push({
          nodeId: node.id,
          code: 'no-upstream-clip',
          message: `${node.title} 开启了衔接，但上游「${upstream?.title ?? inbound.from}」还没有可用视频`,
        })
      }
    }
  }
  return problems
}

/** Validation for a whole chain, plus the run-blocking summary. */
export function validateChain(workflow, chain) {
  const problems = []
  for (const nodeId of chain) problems.push(...validateNode(workflow, nodeOf(workflow, nodeId)))
  return { ok: problems.length === 0, problems }
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

/** The newest successful run of one node. */
export function latestSucceededRun(node) {
  const runs = (node?.runs ?? []).filter((run) => run.status === 'succeeded')
  return runs.length === 0 ? undefined : runs[runs.length - 1]
}

/** The run a preview should play: the pinned current one, else the newest success. */
export function currentRunOf(node) {
  const pinned = (node?.runs ?? []).find((run) => run.id === node?.currentRunId)
  if (pinned !== undefined && pinned.status === 'succeeded') return pinned
  return latestSucceededRun(node)
}

/** Append one run and make it the node's status source of truth. */
export function recordRun(node, run) {
  const entry = {
    warnings: [],
    ...run,
    id: run.id ?? newId('run'),
  }
  node.runs = [...(node.runs ?? []), entry]
  if (entry.status === 'succeeded') {
    node.currentRunId = entry.id
    node.status = NODE_STATUS.succeeded
    node.staleReason = undefined
    node.staleAcknowledged = false
    node.staleAt = undefined
  } else if (entry.status === 'failed') {
    node.status = NODE_STATUS.failed
  } else if (entry.status === 'cancelled') {
    node.status = NODE_STATUS.cancelled
  }
  node.updatedAt = nowIso()
  return entry
}

/**
 * Recompute a node's resting status from its inputs and runs.
 *
 * Called after any edit: it decides between empty, ready, succeeded and stale
 * without touching an in-flight generation.
 */
export function refreshStatus(workflow, node) {
  if (node.status === NODE_STATUS.generating || node.status === NODE_STATUS.pending) return node.status
  const problems = validateNode(workflow, node, { checkTail: false })
  const run = currentRunOf(node)
  // A scene whose upstream is gone (it became the head) has nothing left to be
  // stale about, so its own staleness expires with the link.
  if (node.status === NODE_STATUS.stale && inboundEdgeOf(workflow, node.id) === undefined) {
    node.status = NODE_STATUS.succeeded
    node.staleReason = undefined
    node.staleAt = undefined
    node.staleAcknowledged = false
    return node.status
  }
  if (problems.length > 0) {
    if (run !== undefined) return node.status
    node.status = NODE_STATUS.empty
    return node.status
  }
  if (run !== undefined) {
    if (node.status !== NODE_STATUS.stale) node.status = NODE_STATUS.succeeded
    return node.status
  }
  node.status = NODE_STATUS.ready
  return node.status
}

/** True when a node holds a clip a preview can play. */
export function isPlayable(node) {
  return PLAYABLE.has(node?.status) && currentRunOf(node) !== undefined
}

/** True when a node is stale in a way the user has not acknowledged. */
export function isUnresolvedStale(node) {
  return node?.status === NODE_STATUS.stale && node?.staleAcknowledged !== true
}

// ---------------------------------------------------------------------------
// Staleness
// ---------------------------------------------------------------------------

/**
 * Mark everything downstream of a changed node stale.
 *
 * Propagation deliberately ignores `continuation`: even an independently
 * generated successor needs a human decision when its predecessor changed,
 * because the join at that point is what the user is judging.
 *
 * A node already stale only has its reason and timestamp refreshed, so repeated
 * edits do not stack messages.
 */
export function invalidateDownstream(workflow, changedNodeId, reason) {
  const affected = []
  const visited = new Set([changedNodeId])
  let cursor = changedNodeId
  while (true) {
    const out = outboundEdgeOf(workflow, cursor)
    if (out === undefined || visited.has(out.to)) break
    visited.add(out.to)
    const node = nodeOf(workflow, out.to)
    if (node === undefined) break
    // "Stale" means "this result no longer matches its inputs". A node that has
    // no result yet has nothing to invalidate — marking it stale would leave an
    // empty scene permanently flagged with no way to clear it.
    if (currentRunOf(node) === undefined) {
      cursor = out.to
      continue
    }
    const first = node.status !== NODE_STATUS.stale
    node.status = NODE_STATUS.stale
    node.staleReason = reason
    node.staleAt = nowIso()
    if (first) {
      node.staleAcknowledged = false
      affected.push(node.id)
    }
    node.updatedAt = nowIso()
    cursor = out.to
  }
  workflow.updatedAt = nowIso()
  return affected
}

/** Accept stale results as they are; the flag keeps the export banner honest. */
export function acknowledgeStale(workflow, nodeIds) {
  const changed = []
  for (const nodeId of nodeIds) {
    const node = nodeOf(workflow, nodeId)
    if (node === undefined || node.status !== NODE_STATUS.stale) continue
    node.staleAcknowledged = true
    node.status = NODE_STATUS.succeeded
    node.updatedAt = nowIso()
    changed.push(nodeId)
  }
  workflow.updatedAt = nowIso()
  return changed
}

/** Every node the interface must show as "needs attention". */
export function staleNodes(workflow) {
  return (workflow?.nodes ?? []).filter((node) => isUnresolvedStale(node))
}

/** Nodes of one chain that carry a clip but were marked stale at least once. */
export function wasStale(workflow, nodeId) {
  const node = nodeOf(workflow, nodeId)
  return node?.staleAcknowledged === true || typeof node?.staleAt === 'string'
}

// ---------------------------------------------------------------------------
// Node operations
// ---------------------------------------------------------------------------

/** Deep-copy an asset array with fresh ids so the copy owns its own materials. */
function cloneAssets(assets) {
  return (assets ?? []).map((asset) => ({ ...asset, id: newId('asset') }))
}

/** Deep-copy a segment array with fresh ids. */
function cloneSegments(segments, node) {
  return (segments ?? []).map((segment) => ({
    id: newId('seg'),
    startSec: segment.startSec,
    endSec: segment.endSec,
    text: segment.text,
    mentions: resolveMentions(node, segment.text),
  }))
}

/** Duplicate a node without its edges or its results. */
export function duplicateNode(workflow, nodeId, { offset = 40 } = {}) {
  const node = nodeOf(workflow, nodeId)
  if (node === undefined) return undefined
  const copy = {
    ...emptyNode({
      title: `${node.title} 副本`,
      x: node.x + offset,
      y: node.y + offset,
      durationSeconds: node.durationSeconds,
    }),
    globalPromptOverride: node.globalPromptOverride ?? '',
    paramsOverride: node.paramsOverride === null ? null : { ...node.paramsOverride },
  }
  copy.assets = cloneAssets(node.assets)
  copy.segments = cloneSegments(node.segments, copy)
  copy.status = NODE_STATUS.ready
  const problems = validateNode(workflow, copy, { checkTail: false })
  if (problems.length > 0) copy.status = NODE_STATUS.empty
  workflow.nodes = [...(workflow.nodes ?? []), copy]
  workflow.updatedAt = nowIso()
  return copy
}

/**
 * Delete one node.
 *
 * A middle node's predecessor and successor are reconnected, inheriting the
 * deleted link's continuation flag; everything downstream goes stale, because
 * the join it relied on has changed.
 */
export function deleteNode(workflow, nodeId) {
  const node = nodeOf(workflow, nodeId)
  if (node === undefined) return { ok: false, code: 'missing' }

  const inbound = inboundEdgeOf(workflow, nodeId)
  const outbound = outboundEdgeOf(workflow, nodeId)
  workflow.nodes = (workflow.nodes ?? []).filter((entry) => entry.id !== nodeId)
  workflow.edges = (workflow.edges ?? []).filter((edge) => edge.from !== nodeId && edge.to !== nodeId)

  let bridged
  if (inbound !== undefined && outbound !== undefined) {
    bridged = {
      ok: true,
      edge: {
        id: newId('edge'),
        from: inbound.from,
        to: outbound.to,
        continuation: inbound.continuation,
        backgroundMismatchAcknowledged: false,
        backgroundMismatchSignature: undefined,
        createdAt: nowIso(),
      },
    }
    workflow.edges = [...workflow.edges, bridged.edge]
  }

  const affected = inbound === undefined ? [] : invalidateDownstream(workflow, inbound.from, `${node.title} 已被删除，衔接点变化`)
  if (bridged !== undefined) {
    affected.push(...invalidateDownstream(workflow, bridged.edge.from, `${node.title} 已被删除，衔接点变化`))
  }
  workflow.updatedAt = nowIso()
  return { ok: true, node, bridged, affected: [...new Set(affected)] }
}

/** Rename one node; an empty title falls back to its previous value. */
export function renameNode(workflow, nodeId, title) {
  const node = nodeOf(workflow, nodeId)
  if (node === undefined) return undefined
  const next = String(title ?? '').trim()
  if (next.length > 0) node.title = next
  node.updatedAt = nowIso()
  workflow.updatedAt = nowIso()
  return node
}

/** Move one node on the canvas. */
export function moveNode(workflow, nodeId, x, y) {
  const node = nodeOf(workflow, nodeId)
  if (node === undefined) return undefined
  node.x = Math.round(Number(x) || 0)
  node.y = Math.round(Number(y) || 0)
  node.updatedAt = nowIso()
  workflow.updatedAt = nowIso()
  return node
}

// ---------------------------------------------------------------------------
// Export planning
// ---------------------------------------------------------------------------

/**
 * Decide how a chain can be joined and what must be reported first.
 *
 * A failed node blocks export outright; a stale node only raises a banner. When
 * the clips disagree on geometry or codec, a plain concatenation would corrupt,
 * so the plan silently upgrades to a re-encode.
 */
export function planExport(workflow, chain, { uniform } = {}) {
  const failed = []
  const stale = []
  const missing = []
  for (const nodeId of chain) {
    const node = nodeOf(workflow, nodeId)
    if (node === undefined) continue
    const run = currentRunOf(node)
    if (node.status === NODE_STATUS.failed) failed.push({ nodeId, title: node.title })
    if (isUnresolvedStale(node) || wasStale(workflow, nodeId)) stale.push({ nodeId, title: node.title, acknowledged: node.staleAcknowledged === true })
    if (run === undefined) missing.push({ nodeId, title: node.title })
  }
  const requested = workflow?.export?.transition ?? 'fade'
  const transitionMs = clampNumber(workflow?.export?.transitionMs, 0, 3000, 500)
  // A stream copy is only safe when the user asked for no transition AND every
  // clip was probed with matching geometry, codec, and frame rate.
  const canCopy = requested === 'none' && uniform === true
  const mismatch = requested === 'none' && uniform === false
  return {
    ok: failed.length === 0 && missing.length === 0,
    blocked: failed.length > 0,
    failed,
    missing,
    stale,
    banner: stale.length > 0 ? '结果可能不连续（存在已失效场景）' : undefined,
    transition: canCopy ? 'none' : requested === 'none' ? 'crossfade' : requested,
    transitionMs,
    reencode: !canCopy,
    reason: mismatch ? '各段参数不一致，已改为重编码拼接' : undefined,
  }
}

/** Compare two clips' probed geometry to decide whether a stream copy is safe. */
export function clipsAreUniform(clips) {
  const list = (clips ?? []).filter((clip) => isRecord(clip))
  if (list.length <= 1) return true
  const first = list[0]
  const key = (clip) => [
    clip.width ?? '?',
    clip.height ?? '?',
    clip.codec ?? '?',
    normalizeRate(clip.frameRate),
  ].join('|')
  const reference = key(first)
  return list.every((clip) => key(clip) === reference)
}

function normalizeRate(rate) {
  const text = String(rate ?? '').trim()
  if (!text.includes('/')) return text
  const [num, den] = text.split('/').map(Number)
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return text
  return String(Math.round((num / den) * 1000) / 1000)
}

// ---------------------------------------------------------------------------
// Human-readable script
// ---------------------------------------------------------------------------

/** Seconds as a script reads it: `2` or `2.5`, never `2.0`. */
function secLabel(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '0'
  return Number.isInteger(number) ? String(number) : String(Number(number.toFixed(2)))
}

/** `0–2s` with an en dash, the way a shot list is written. */
function rangeLabel(start, end) {
  return `${secLabel(start)}–${secLabel(end)}s`
}

/**
 * Render one storyboard as a plain-text script a person can read.
 *
 * The generator-facing prompt is not the same thing as a screenplay: a prompt is
 * one run-on paragraph of directives, while a script separates who is on screen,
 * what happens when, and what the picture looks like. This produces the second
 * from the same document, so the two never disagree.
 *
 * It is deliberately plain text: a `.txt` a director can read in any editor, diff
 * in git, or paste into a message.
 */
export function renderScript(workflow, { chainHead, now = new Date() } = {}) {
  const head = typeof chainHead === 'string' && chainHead.length > 0
    ? chainHead
    : (workflow?.selectedChainHead ?? allChains(workflow)[0]?.nodes?.[0])
  const chain = head === undefined ? [] : chainOf(workflow, head)
  const lines = []

  const total = chain.reduce((sum, id) => sum + Number(nodeOf(workflow, id)?.durationSeconds ?? 0), 0)
  const title = String(workflow?.name ?? '未命名工作流')
  lines.push(`《${title}》`)
  lines.push(`分镜脚本 · 共 ${String(chain.length)} 场 · 约 ${secLabel(total)} 秒`)
  lines.push(`导出时间 ${now.toISOString().slice(0, 10)}`)
  lines.push('')

  const globalPrompt = String(workflow?.globalPrompt ?? '').trim()
  if (globalPrompt.length > 0) {
    lines.push('【全局风格】')
    lines.push(globalPrompt)
    lines.push('')
  }

  if (chain.length === 0) {
    lines.push('（这条链上还没有场景）')
    return lines.join('\n')
  }

  chain.forEach((nodeId, index) => {
    const node = nodeOf(workflow, nodeId)
    if (node === undefined) return
    const number = index + 1
    const inbound = inboundEdgeOf(workflow, nodeId)
    lines.push(`第 ${String(number)} 场　${node.title}　${secLabel(node.durationSeconds)} 秒`)

    // Who and what is on screen: a material is an @handle the prompt uses, and
    // a script reader needs the plain name plus what kind of thing it is.
    const assets = (node.assets ?? []).map((asset) => {
      const kind = asset.kind === 'background' ? '背景' : asset.kind === 'prop' ? '道具' : '角色'
      return `${asset.name}（${kind}）`
    })
    if (assets.length > 0) lines.push(`出场：${assets.join('、')}`)

    const { segments, issues, gaps } = normalizeSegments(node)
    if (inbound?.continuation === true) {
      const upstream = nodeOf(workflow, inbound.from)
      lines.push(`衔接：紧接第 ${String(chain.indexOf(inbound.from) + 1)} 场「${upstream?.title ?? inbound.from}」的尾帧`)
    }
    lines.push('')

    // The action, in order, as a timeline. A gap is a real instruction here:
    // the picture holds rather than jumping.
    let cursor = 0
    for (const segment of segments) {
      if (segment.startSec > cursor) {
        lines.push(`  ${rangeLabel(cursor, segment.startSec)}　（画面维持）`)
      }
      lines.push(`  ${rangeLabel(segment.startSec, segment.endSec)}　${segment.text}`)
      cursor = segment.endSec
    }
    if (segments.length === 0) lines.push('  （还没有写动作）')
    else if (cursor < Number(node.durationSeconds)) {
      lines.push(`  ${rangeLabel(cursor, node.durationSeconds)}　（画面维持）`)
    }

    // Things the author should know before shooting, not after paying.
    const notes = []
    const override = String(node.globalPromptOverride ?? '').trim()
    if (override.length > 0) notes.push(`本场风格：${override}`)
    for (const gap of gaps) notes.push(`${rangeLabel(gap.startSec, gap.endSec)} 没有动作，维持上一状态`)
    for (const issue of issues) notes.push(issue.message)
    for (const segment of node.segments ?? []) {
      for (const mention of resolveMentions(node, segment.text)) {
        if (mention.assetId === null) notes.push(`引用了不存在的素材 @${mention.name}`)
      }
    }
    if (node.status === NODE_STATUS.stale) notes.push('这场已失效，需要重新生成')
    const run = currentRunOf(node)
    if (run?.savedTo !== undefined) notes.push(`成片：${run.savedTo}`)
    if (notes.length > 0) {
      lines.push('')
      for (const note of [...new Set(notes)]) lines.push(`※ ${note}`)
    }
    lines.push('')
  })

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

// ---------------------------------------------------------------------------
// Serialization guard
// ---------------------------------------------------------------------------

/** Normalize a document read from disk so a hand-edited file cannot break the UI. */
export function normalizeWorkflow(raw) {
  const base = emptyWorkflow()
  if (!isRecord(raw)) return base
  const workflow = {
    ...base,
    ...raw,
    id: typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : base.id,
    name: typeof raw.name === 'string' && raw.name.length > 0 ? raw.name : base.name,
    globalPrompt: typeof raw.globalPrompt === 'string' ? raw.globalPrompt : '',
    params: { ...emptyParams(), ...(isRecord(raw.params) ? raw.params : {}) },
    continuationDefaults: {
      tailSkipFrames: clampNumber(raw?.continuationDefaults?.tailSkipFrames, 0, 30, 2),
    },
    export: {
      transition: TRANSITIONS.includes(raw?.export?.transition) ? raw.export.transition : 'fade',
      transitionMs: clampNumber(raw?.export?.transitionMs, 0, 3000, 500),
    },
    workspaceRoot: typeof raw.workspaceRoot === 'string' && raw.workspaceRoot.trim().length > 0 ? raw.workspaceRoot.trim() : undefined,
    nodes: [],
    edges: [],
  }
  const nodes = Array.isArray(raw.nodes) ? raw.nodes : []
  for (const entry of nodes) {
    if (!isRecord(entry)) continue
    const node = {
      ...emptyNode({ title: '场景', x: entry.x, y: entry.y, durationSeconds: entry.durationSeconds }),
      ...entry,
      id: typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : newId('node'),
      title: typeof entry.title === 'string' && entry.title.trim().length > 0 ? entry.title.trim() : '场景',
      durationSeconds: clampNumber(entry.durationSeconds, MIN_DURATION_SECONDS, MAX_DURATION_SECONDS, 5),
      assets: Array.isArray(entry.assets)
        ? entry.assets.filter(isRecord).map((asset) => ({
          id: typeof asset.id === 'string' && asset.id.length > 0 ? asset.id : newId('asset'),
          kind: ASSET_KINDS.includes(asset.kind) ? asset.kind : 'character',
          name: String(asset.name ?? '').trim(),
          attachmentId: typeof asset.attachmentId === 'string' ? asset.attachmentId : undefined,
          workspacePath: typeof asset.workspacePath === 'string' ? asset.workspacePath : undefined,
          mediaType: typeof asset.mediaType === 'string' ? asset.mediaType : 'image/jpeg',
          bytes: clampNumber(asset.bytes, 0, Number.MAX_SAFE_INTEGER, 0),
          width: Number.isFinite(Number(asset.width)) ? Number(asset.width) : undefined,
          height: Number.isFinite(Number(asset.height)) ? Number(asset.height) : undefined,
          notes: typeof asset.notes === 'string' ? asset.notes : undefined,
        }))
        : [],
      segments: Array.isArray(entry.segments)
        ? entry.segments.filter(isRecord).map((segment) => ({
          id: typeof segment.id === 'string' && segment.id.length > 0 ? segment.id : newId('seg'),
          startSec: clampNumber(segment.startSec, 0, MAX_DURATION_SECONDS, 0),
          endSec: clampNumber(segment.endSec, 0, MAX_DURATION_SECONDS, 1),
          text: String(segment.text ?? '').slice(0, MAX_SEGMENT_CHARS),
        }))
        : [],
      paramsOverride: isRecord(entry.paramsOverride) ? { ...entry.paramsOverride } : null,
      globalPromptOverride: typeof entry.globalPromptOverride === 'string' ? entry.globalPromptOverride : '',
      status: Object.values(NODE_STATUS).includes(entry.status) ? entry.status : NODE_STATUS.empty,
      staleReason: typeof entry.staleReason === 'string' ? entry.staleReason : undefined,
      staleAcknowledged: entry.staleAcknowledged === true,
      staleAt: typeof entry.staleAt === 'string' ? entry.staleAt : undefined,
      // A run recorded by an older build may lack fields the runner reads, so
      // every optional piece is filled in here instead of at each use site.
      runs: Array.isArray(entry.runs)
        ? entry.runs.filter(isRecord).map((run) => ({
          ...run,
          id: typeof run.id === 'string' && run.id.length > 0 ? run.id : newId('run'),
          status: typeof run.status === 'string' ? run.status : 'failed',
          warnings: Array.isArray(run.warnings) ? run.warnings.filter((warning) => typeof warning === 'string') : [],
          startedAt: typeof run.startedAt === 'string' ? run.startedAt : base.createdAt,
          provider: typeof run.provider === 'string' ? run.provider : '',
          model: typeof run.model === 'string' ? run.model : '',
        }))
        : [],
      currentRunId: typeof entry.currentRunId === 'string' ? entry.currentRunId : undefined,
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : base.createdAt,
      updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : base.updatedAt,
    }
    workflow.nodes.push(node)
  }

  const nodeIds = new Set(workflow.nodes.map((node) => node.id))
  const edges = Array.isArray(raw.edges) ? raw.edges : []
  for (const entry of edges) {
    if (!isRecord(entry)) continue
    if (!nodeIds.has(entry.from) || !nodeIds.has(entry.to) || entry.from === entry.to) continue
    if (workflow.edges.some((edge) => edge.to === entry.to || edge.from === entry.from)) continue
    workflow.edges.push({
      id: typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : newId('edge'),
      from: entry.from,
      to: entry.to,
      continuation: entry.continuation !== false,
      backgroundMismatchAcknowledged: entry.backgroundMismatchAcknowledged === true,
      backgroundMismatchSignature: typeof entry.backgroundMismatchSignature === 'string' ? entry.backgroundMismatchSignature : undefined,
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : base.createdAt,
    })
  }
  // Drop an edge that would close a cycle, which only a hand edit can produce.
  workflow.edges = workflow.edges.filter((edge, index) => {
    const previous = workflow.edges.slice(0, index)
    const probe = { ...workflow, edges: previous }
    return !reaches(probe, edge.to, edge.from)
  })

  workflow.selectedChainHead = nodeIds.has(raw.selectedChainHead) ? raw.selectedChainHead : undefined
  if (workflow.selectedChainHead === undefined && workflow.nodes.length > 0) {
    const heads = workflow.nodes.filter((node) => inboundEdgeOf(workflow, node.id) === undefined)
    workflow.selectedChainHead = heads[0]?.id ?? workflow.nodes[0].id
  }
  return workflow
}
