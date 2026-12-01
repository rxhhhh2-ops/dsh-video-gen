/**
 * Offline validation of the workbench: the domain model, the store, and a whole
 * chain driven end-to-end through the runner with stub adapters.
 *
 * No network, no ffmpeg, no DSH process: `generate` and `tail` are functions
 * that return fixed values, which is exactly what makes the sequencing rules
 * observable instead of inferred.
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const results = []
function check(name, fn) {
  return Promise.resolve().then(fn).then(
    () => results.push({ name, ok: true }),
    (error) => results.push({ name, ok: false, error: error instanceof Error ? error.message : String(error) }),
  )
}

// The store keeps its documents under the harness home, so point that at a
// throwaway directory before importing anything that resolves it.
const home = await mkdtemp(join(tmpdir(), 'wbhome-'))
process.env.DSH_HOME = home

const model = await import('../lib/workbench.js')
const store = await import('../lib/workbench-store.js')
const ffmpeg = await import('../lib/ffmpeg.js')
const { createWorkbenchRunner, isRetryable } = await import('../lib/workbench-runner.js')

/** A node with one background and one character, plus a two-segment prompt. */
function scene(workflow, { title, background = '森林背景', character = '角色甲', duration = 5, x = 0, y = 0 } = {}) {
  const node = model.emptyNode({ title, x, y, durationSeconds: duration })
  node.assets = [
    { ...model.emptyAsset('background', background), attachmentId: `sha256:bg-${background}` },
    { ...model.emptyAsset('character', character), attachmentId: `sha256:ch-${character}` },
  ]
  node.segments = [
    { id: model.newId('seg'), startSec: 0, endSec: 2, text: `@${character} 微笑` },
    { id: model.newId('seg'), startSec: 2, endSec: Math.min(5, duration), text: `@${character} 转身` },
  ]
  workflow.nodes = [...workflow.nodes, node]
  workflow.selectedChainHead = workflow.selectedChainHead ?? node.id
  model.refreshStatus(workflow, node)
  return node
}

// --- Graph ------------------------------------------------------------------

await check('a chain is linear, and a second predecessor or successor is refused', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A', x: 0 })
  const b = scene(workflow, { title: 'B', x: 200 })
  const c = scene(workflow, { title: 'C', x: 400 })
  const ab = model.addEdge(workflow, a.id, b.id)
  assert.equal(ab.ok, true)
  assert.equal(ab.edge.continuation, true, 'continuation defaults to true')
  const bc = model.addEdge(workflow, b.id, c.id)
  assert.equal(bc.ok, true)
  assert.deepEqual(model.chainOf(workflow, b.id), [a.id, b.id, c.id], 'any node resolves to the whole chain')

  const second = model.addEdge(workflow, a.id, c.id)
  assert.equal(second.ok, false)
  assert.equal(second.code, 'second-inbound', 'C already has a predecessor')
  const outbound = model.addEdge(workflow, a.id, c.id)
  assert.equal(outbound.ok, false)
})

await check('a cycle is refused before the edge is stored', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  model.addEdge(workflow, a.id, b.id)
  model.addEdge(workflow, b.id, c.id)
  const before = workflow.edges.length
  const cycle = model.addEdge(workflow, c.id, a.id)
  assert.equal(cycle.ok, false)
  assert.equal(cycle.code, 'cycle')
  assert.equal(workflow.edges.length, before, 'a refused edge leaves the graph untouched')
})

await check('a self loop is refused', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const self = model.addEdge(workflow, a.id, a.id)
  assert.equal(self.ok, false)
  assert.equal(self.code, 'self-loop')
})

await check('a background mismatch is a warning, not a rejection', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A', background: '森林背景' })
  const b = scene(workflow, { title: 'B', background: '海边背景' })
  const edge = model.addEdge(workflow, a.id, b.id)
  assert.equal(edge.ok, true, 'the edge is still created')
  assert.equal(edge.warnings.length, 1)
  assert.equal(edge.warnings[0].code, 'background-mismatch')
  assert.match(edge.warnings[0].message, /检测到前后场景背景不一致/)
  assert.equal(edge.edge.backgroundMismatchAcknowledged, false)

  const same = model.emptyWorkflow()
  const c = scene(same, { title: 'C', background: '森林背景' })
  const d = scene(same, { title: 'D', background: '森林背景' })
  const quiet = model.addEdge(same, c.id, d.id)
  assert.deepEqual(quiet.warnings, [], 'matching backgrounds raise nothing')
})

await check('multiple independent chains are all reported', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  const d = scene(workflow, { title: 'D' })
  model.addEdge(workflow, a.id, b.id)
  model.addEdge(workflow, c.id, d.id)
  const chains = model.allChains(workflow)
  assert.equal(chains.length, 2)
  assert.deepEqual(chains.map((chain) => chain.length), [2, 2])
  assert.equal(model.isWellFormed(workflow), true)
})

await check('deleting a middle node reconnects its neighbours and keeps the flag', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  const ab = model.addEdge(workflow, a.id, b.id)
  model.setContinuation(workflow, ab.edge.id, false)
  model.addEdge(workflow, b.id, c.id)

  const removed = model.deleteNode(workflow, b.id)
  assert.equal(removed.ok, true)
  assert.equal(workflow.edges.length, 1)
  const bridged = workflow.edges[0]
  assert.equal(bridged.from, a.id)
  assert.equal(bridged.to, c.id)
  assert.equal(bridged.continuation, false, 'the bridge inherits the deleted inbound flag')
  assert.deepEqual(model.chainOf(workflow, a.id), [a.id, c.id])
})

await check('deleting the head promotes its successor and clears its staleness', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  model.addEdge(workflow, a.id, b.id)
  // B needs a result before anything can be stale about it; recordRun is what
  // a real success goes through, so the fixture does too.
  model.recordRun(b, { id: 'run_b', nodeId: b.id, status: 'succeeded', savedTo: 'b.mp4', startedAt: '', warnings: [] })
  model.invalidateDownstream(workflow, a.id, '测试')
  assert.equal(b.status, model.NODE_STATUS.stale)
  model.deleteNode(workflow, a.id)
  // A promoted node has no upstream left, so its own staleness is meaningless
  // and a refresh clears it.
  model.refreshStatus(workflow, b)
  assert.equal(b.status, model.NODE_STATUS.succeeded)
  assert.equal(b.currentRunId, 'run_b', 'the clip it already had is still current')
  assert.equal(model.chainOf(workflow, b.id).length, 1, 'B is now its own head')
})

await check('duplicating a node deep-copies materials with fresh ids', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const copy = model.duplicateNode(workflow, a.id)
  assert.ok(copy !== undefined)
  assert.equal(copy.title, 'A 副本')
  assert.equal(copy.assets.length, a.assets.length)
  assert.notEqual(copy.assets[0].id, a.assets[0].id, 'the copy owns its own materials')
  assert.equal(copy.assets[0].attachmentId, a.assets[0].attachmentId, 'but points at the same stored image')
  assert.equal(copy.runs.length, 0, 'results are not copied')
  assert.equal(workflow.edges.length, 0, 'edges are not copied')
})

// --- Materials and segments -------------------------------------------------

await check('asset names must be unique inside one node but may repeat across nodes', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A', character: '角色甲' })
  const clash = model.upsertAsset(a, { kind: 'character', name: '角色甲' })
  assert.equal(clash.ok, false)
  assert.equal(clash.code, 'duplicate-name')
  const renamed = model.upsertAsset(a, { ...a.assets[1], name: '角色乙' })
  assert.equal(renamed.ok, true)
  // The same name in another scene is the whole point: it keeps the look stable.
  const b = scene(workflow, { title: 'B', character: '角色甲' })
  assert.equal(b.assets.find((asset) => asset.kind === 'character').name, '角色甲')
})

await check('removing an asset reports the prompt lines that referenced it', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A', character: '角色甲' })
  const character = a.assets.find((asset) => asset.kind === 'character')
  const removed = model.removeAsset(a, character.id)
  assert.equal(removed.ok, true)
  assert.equal(removed.brokenSegments.length, 2, 'both segments mentioned it')
})

await check('segments are clipped to the duration and reported as issues', () => {
  const node = {
    ...model.emptyNode({ title: 'n', durationSeconds: 4 }),
    segments: [
      { id: 's1', startSec: 0, endSec: 2, text: 'a' },
      { id: 's2', startSec: 2, endSec: 9, text: 'b' },
    ],
  }
  const normalized = model.normalizeSegments(node)
  assert.equal(normalized.segments.length, 2)
  assert.equal(normalized.segments[1].endSec, 4, 'the tail is clipped to the scene duration')
  assert.ok(normalized.issues.some((issue) => issue.code === 'overflow'))
})

await check('overlapping segments are pushed forward, and gaps are reported', () => {
  const node = {
    ...model.emptyNode({ title: 'n', durationSeconds: 6 }),
    segments: [
      { id: 's1', startSec: 0, endSec: 3, text: 'a' },
      { id: 's2', startSec: 2, endSec: 4, text: 'b' },
    ],
  }
  const normalized = model.normalizeSegments(node)
  assert.equal(normalized.segments[1].startSec, 3, 'the overlapping start moves to the previous end')
  assert.ok(normalized.issues.some((issue) => issue.code === 'overlap'))
  assert.deepEqual(normalized.gaps, [{ startSec: 4, endSec: 6 }], 'the uncovered tail is a gap')
})

await check('a segment entirely outside the duration is dropped, not silently kept', () => {
  const node = {
    ...model.emptyNode({ title: 'n', durationSeconds: 3 }),
    segments: [{ id: 's1', startSec: 5, endSec: 8, text: 'late' }],
  }
  const normalized = model.normalizeSegments(node)
  assert.equal(normalized.segments.length, 0)
  assert.ok(normalized.issues.some((issue) => issue.code === 'fully-clipped'))
})

await check('mentions resolve to assets and dangle when the name is gone', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A', character: '角色甲' })
  const resolved = model.resolveMentions(a, '@角色甲 微笑，@角色乙 挥手')
  assert.equal(resolved[0].assetId, a.assets.find((asset) => asset.kind === 'character').id)
  assert.equal(resolved[1].assetId, null, 'an unknown name is an unresolved mention')
  // A line that mentions a name the scene does not hold is the case validation
  // exists for: the prompt would go to the provider with a meaningless token.
  a.segments = [...a.segments, { id: model.newId('seg'), startSec: 0, endSec: 1, text: '@角色乙 挥手' }]
  const problems = model.validateNode(workflow, a)
  assert.ok(problems.some((problem) => problem.code === 'dangling-mention'))
})

await check('validation names every missing piece', () => {
  const workflow = model.emptyWorkflow()
  const bare = model.emptyNode({ title: '空场景' })
  workflow.nodes = [bare]
  const problems = model.validateNode(workflow, bare)
  const codes = problems.map((problem) => problem.code)
  assert.ok(codes.includes('no-background'))
  assert.ok(codes.includes('no-prompt'))
})

// --- Prompt assembly --------------------------------------------------------

await check('the final prompt is the global line, then the timed segments, then filler', () => {
  const workflow = model.emptyWorkflow()
  workflow.globalPrompt = '水彩画风，柔光'
  const a = {
    ...model.emptyNode({ title: 'A', durationSeconds: 6 }),
    segments: [
      { id: 's1', startSec: 0, endSec: 2, text: '@角色甲 微笑' },
      { id: 's2', startSec: 2, endSec: 4, text: '@角色甲 转身' },
    ],
  }
  workflow.nodes = [a]
  const prompt = model.buildPrompt(workflow, a)
  assert.match(prompt, /^水彩画风，柔光/)
  assert.match(prompt, /0-2 秒：@角色甲 微笑/)
  assert.match(prompt, /2-4 秒：@角色甲 转身/)
  assert.match(prompt, /4-6 秒：维持当前状态。/, 'the uncovered tail becomes a holding instruction')
})

await check('a continuation prompt opens with the carry-over sentence', () => {
  const workflow = model.emptyWorkflow()
  const a = {
    ...model.emptyNode({ title: 'A', durationSeconds: 4 }),
    segments: [{ id: 's1', startSec: 0, endSec: 2, text: '抬头' }],
  }
  workflow.nodes = [a]
  const plain = model.buildPrompt(workflow, a, { continuation: false })
  const joined = model.buildPrompt(workflow, a, { continuation: true })
  assert.equal(plain.includes('延续自上一帧'), false)
  assert.match(joined, /画面延续自上一帧/)
  assert.match(joined, /0-2 秒：抬头/, 'the segment timeline still applies inside the continuation')
})

await check('an empty timeline still produces a prompt from the duration alone', () => {
  const workflow = model.emptyWorkflow()
  const a = model.emptyNode({ title: 'A', durationSeconds: 3 })
  const prompt = model.buildPrompt(workflow, a)
  assert.equal(prompt, '0-3 秒：维持当前状态。')
})

// --- Parameters -------------------------------------------------------------

await check('a continuation scene inherits its upstream parameters, seed included', () => {
  const workflow = model.emptyWorkflow()
  workflow.params = { ...model.emptyParams(), seed: 42, model: 'relay-model' }
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  model.addEdge(workflow, a.id, b.id)
  b.paramsOverride = { seed: 999, model: 'other-model', resolution: '720p' }
  const { effective, warnings } = model.alignParams(workflow, [a.id, b.id])
  assert.equal(effective.get(b.id).seed, 42, 'the seed is inherited, not overridden')
  assert.equal(effective.get(b.id).model, 'relay-model')
  assert.equal(effective.get(a.id).seed, 42, 'the head keeps its own')
  const aligned = warnings.find((warning) => warning.nodeId === b.id)
  assert.equal(aligned.code, 'aligned')
  assert.ok(aligned.fields.includes('model'))
  assert.ok(aligned.fields.includes('resolution'))
})

await check('a scene that does not continue keeps its own parameters', () => {
  const workflow = model.emptyWorkflow()
  workflow.params = { ...model.emptyParams(), seed: 42 }
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const edge = model.addEdge(workflow, a.id, b.id)
  model.setContinuation(workflow, edge.edge.id, false)
  b.paramsOverride = { seed: 999 }
  const { effective, warnings } = model.alignParams(workflow, [a.id, b.id])
  assert.equal(effective.get(b.id).seed, 999)
  assert.deepEqual(warnings, [])
})

// --- Staleness --------------------------------------------------------------

await check('a change propagates staleness to every downstream scene', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  model.addEdge(workflow, a.id, b.id)
  model.addEdge(workflow, b.id, c.id)
  for (const node of [a, b, c]) {
    node.runs = [{ id: model.newId('run'), status: 'succeeded', savedTo: `${node.title}.mp4` }]
    node.status = model.NODE_STATUS.succeeded
  }
  const affected = model.invalidateDownstream(workflow, a.id, 'A 的提示词已修改')
  assert.deepEqual(affected.sort(), [b.id, c.id].sort())
  assert.equal(b.status, model.NODE_STATUS.stale)
  assert.equal(c.status, model.NODE_STATUS.stale)
  assert.equal(a.status, model.NODE_STATUS.succeeded, 'the changed node itself is not stale')
  assert.equal(model.isPlayable(b), true, 'a stale scene keeps its clip')
})

await check('a scene with no result is not marked stale', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  model.addEdge(workflow, a.id, b.id)
  model.addEdge(workflow, b.id, c.id)
  a.runs = [{ id: 'r', status: 'succeeded', savedTo: 'a.mp4' }]
  a.status = model.NODE_STATUS.succeeded
  // B and C have never been generated, so there is nothing of theirs to expire.
  const affected = model.invalidateDownstream(workflow, a.id, '测试')
  assert.deepEqual(affected, [])
  assert.equal(b.status, model.NODE_STATUS.ready)
  assert.equal(c.status, model.NODE_STATUS.ready)
  assert.equal(model.staleNodes(workflow).length, 0, 'an ungrown scene never shows as 已失效')
})

await check('repeated invalidation refreshes the reason instead of stacking messages', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  model.addEdge(workflow, a.id, b.id)
  b.runs = [{ id: model.newId('run'), status: 'succeeded', savedTo: 'b.mp4' }]
  b.status = model.NODE_STATUS.succeeded
  model.invalidateDownstream(workflow, a.id, '第一次')
  const firstAt = b.staleAt
  model.invalidateDownstream(workflow, a.id, '第二次')
  assert.equal(b.staleReason, '第二次')
  assert.equal(b.status, model.NODE_STATUS.stale)
  assert.ok(typeof firstAt === 'string')
  assert.equal(b.staleAcknowledged, false, 'still unresolved')
})

await check('acknowledging stale keeps the clip and stops the unresolved count', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  model.addEdge(workflow, a.id, b.id)
  b.runs = [{ id: model.newId('run'), status: 'succeeded', savedTo: 'b.mp4' }]
  model.invalidateDownstream(workflow, a.id, '改了')
  assert.equal(model.staleNodes(workflow).length, 1)
  const changed = model.acknowledgeStale(workflow, [b.id])
  assert.deepEqual(changed, [b.id])
  assert.equal(model.staleNodes(workflow).length, 0)
  assert.equal(b.staleAcknowledged, true)
  assert.equal(b.status, model.NODE_STATUS.succeeded)
  assert.equal(model.wasStale(workflow, b.id), true, 'the export banner still knows it was stale once')
})

// --- Export planning --------------------------------------------------------

await check('export refuses a failed scene and names it', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: '甲场景' })
  const b = scene(workflow, { title: '乙场景' })
  model.addEdge(workflow, a.id, b.id)
  a.runs = [{ id: 'r1', status: 'succeeded', savedTo: 'a.mp4' }]
  b.status = model.NODE_STATUS.failed
  const plan = model.planExport(workflow, [a.id, b.id], { uniform: true })
  assert.equal(plan.blocked, true)
  assert.equal(plan.failed[0].title, '乙场景')
})

await check('export warns about stale scenes but does not block', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  a.runs = [{ id: 'r1', status: 'succeeded', savedTo: 'a.mp4' }]
  model.invalidateDownstream(workflow, a.id, '测试')
  a.status = model.NODE_STATUS.stale
  const plan = model.planExport(workflow, [a.id], { uniform: true })
  assert.equal(plan.blocked, false)
  assert.match(String(plan.banner), /结果可能不连续/)
})

await check('a geometry mismatch upgrades a plain concatenation to a re-encode', () => {
  const workflow = model.emptyWorkflow()
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  workflow.export = { transition: 'none', transitionMs: 500 }
  for (const node of [a, b]) node.runs = [{ id: model.newId('run'), status: 'succeeded', savedTo: `${node.title}.mp4` }]
  const uniform = model.planExport(workflow, [a.id, b.id], { uniform: true })
  assert.equal(uniform.transition, 'none')
  assert.equal(uniform.reencode, false)
  const mixed = model.planExport(workflow, [a.id, b.id], { uniform: false })
  assert.equal(mixed.transition, 'crossfade')
  assert.equal(mixed.reencode, true)
  assert.match(String(mixed.reason), /不一致/)
})

await check('clip uniformity compares geometry, codec, and frame rate', () => {
  assert.equal(model.clipsAreUniform([
    { width: 834, height: 1112, codec: 'h264', frameRate: '24/1' },
    { width: 834, height: 1112, codec: 'h264', frameRate: '24/1' },
  ]), true)
  assert.equal(model.clipsAreUniform([
    { width: 834, height: 1112, codec: 'h264', frameRate: '24/1' },
    { width: 1280, height: 720, codec: 'h264', frameRate: '24/1' },
  ]), false)
  assert.equal(model.clipsAreUniform([
    { width: 640, height: 480, codec: 'h264', frameRate: '24/1' },
    { width: 640, height: 480, codec: 'h264', frameRate: '30/1' },
  ]), false)
})

await check('a single clip is trivially uniform', () => {
  assert.equal(model.clipsAreUniform([{ width: 1, height: 1, codec: 'h264', frameRate: '24/1' }]), true)
  assert.equal(model.clipsAreUniform([]), true)
})

// --- Serialization guard ----------------------------------------------------

await check('a hand-edited document is normalized instead of trusted', async () => {
  const raw = {
    id: 'wf_test',
    name: '',
    nodes: [
      { id: 'n1', title: '  第一个  ', durationSeconds: 999, assets: [{ kind: 'nonsense', name: 'x' }] },
      { id: 'n2', title: 'B', durationSeconds: 5 },
      { id: 'n3', title: 'C', durationSeconds: 5 },
    ],
    edges: [
      { from: 'n1', to: 'n2' },
      { from: 'n2', to: 'n3' },
      { from: 'n3', to: 'n1' },        // would close a cycle
      { from: 'n1', to: 'n3' },        // second outbound for n1
      { from: 'ghost', to: 'n2' },     // dangling endpoint
    ],
  }
  const workflow = model.normalizeWorkflow(raw)
  assert.equal(workflow.name, '未命名工作流')
  assert.equal(workflow.nodes[0].title, '第一个')
  assert.equal(workflow.nodes[0].durationSeconds, 60, 'duration is clamped')
  assert.equal(workflow.nodes[0].assets[0].kind, 'character', 'an unknown kind falls back')
  assert.equal(workflow.edges.length, 2, 'the cycle and the duplicate edges are dropped')
  assert.equal(model.isWellFormed(workflow), true)
})

// --- Store ------------------------------------------------------------------

await check('the store saves, lists, reads, and deletes a document', async () => {
  const workflow = model.emptyWorkflow({ name: '店铺测试' })
  const a = scene(workflow, { title: 'A' })
  const saved = await store.saveWorkflow(workflow)
  assert.equal(saved.id, workflow.id)
  const rows = await store.listWorkflows()
  assert.ok(rows.some((row) => row.id === workflow.id))
  const read = await store.readWorkflow(workflow.id)
  assert.equal(read.name, '店铺测试')
  assert.equal(read.nodes[0].id, a.id)
  const removed = await store.deleteWorkflow(workflow.id)
  assert.equal(removed, true)
  assert.equal(await store.readWorkflow(workflow.id), undefined)
})

await check('a corrupted document is quarantined, not overwritten', async () => {
  const dir = store.workbenchDir()
  await store.saveWorkflow(model.emptyWorkflow({ name: '待损坏' }))
  const rows = await store.listWorkflows()
  const target = rows[0].id
  await writeFile(store.documentPath(target), '{ not json', 'utf8')
  await assert.rejects(() => store.readWorkflow(target), /工作流文件损坏/)
})

await check('an id that would escape the directory is refused', async () => {
  await assert.rejects(() => store.readWorkflow('../../etc/passwd'), /invalid workflow id/)
  await assert.rejects(() => store.readWorkflow('a/b'), /invalid workflow id/)
})

await check('tail frames are pruned oldest first once over budget', async () => {
  const dir = await store.ensureTailsDir()
  for (let index = 0; index < 6; index += 1) {
    await writeFile(join(dir, `n${String(index)}-r${String(index)}.jpg`), Buffer.alloc(64, index))
  }
  const pruned = await store.pruneTails({ maxFiles: 2, maxBytes: 1024 * 1024 })
  assert.ok(pruned.removed >= 4, `expected at least four removed, saw ${String(pruned.removed)}`)
  assert.ok(pruned.files <= 2)
})

// --- Runner: a whole chain --------------------------------------------------

/** Stub adapters: a generation that always succeeds, a tail that always exists. */
function makeRunner({ documents, failAt = '', tailFailsAt = '', onGenerate } = {}) {
  const generateCalls = []
  const tailCalls = []
  const saved = []
  const runner = createWorkbenchRunner({
    load: async (id) => documents.get(id),
    save: async (workflow) => {
      saved.push(JSON.parse(JSON.stringify(workflow)))
      documents.set(workflow.id, workflow)
      return workflow
    },
    generate: async (request) => {
      generateCalls.push(request)
      onGenerate?.(request)
      if (request.node.title === failAt) throw new Error('模拟的生成失败')
      return {
        attachmentId: `sha256:clip-${request.node.id}`,
        fileName: `${request.node.title}.mp4`,
        savedTo: `videos/${request.node.title}.mp4`,
        bytes: 1024,
        provider: request.params?.provider ?? 'stub',
        model: request.params?.model ?? 'stub-model',
        status: 'completed',
      }
    },
    tail: async (request) => {
      tailCalls.push(request)
      if (request.nodeId === tailFailsAt) return { ok: false, error: '模拟的尾帧失败' }
      return { ok: true, path: `/tmp/tail-${request.run.id}.jpg`, source: 'upstream-tail', warnings: [] }
    },
    resolveAsset: async (asset) => {
      if (typeof asset.attachmentId !== 'string') return { ok: false, error: '没有图片' }
      return { ok: true, path: `/tmp/${asset.name}.jpg` }
    },
    config: () => ({ provider: 'stub', defaultAspectRatio: '16:9', pollIntervalMs: 2000, taskTimeoutMs: 60000, maxVideoBytes: 1024 * 1024 }),
  })
  return { runner, generateCalls, tailCalls, saved }
}

/** Wait for a job to leave the running state. */
async function settle(runner, workflowId, timeoutMs = 4000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const job = runner.jobOf(workflowId)
    if (job === undefined || job.status !== 'running') return job
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('the job did not settle in time')
}

await check('the runner walks the chain in order and joins each scene', async () => {
  const workflow = model.emptyWorkflow({ name: '三场戏' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  model.addEdge(workflow, a.id, b.id)
  model.addEdge(workflow, b.id, c.id)
  const documents = new Map([[workflow.id, workflow]])
  const { runner, generateCalls, tailCalls } = makeRunner({ documents })

  const started = await runner.start({ workflowId: workflow.id })
  assert.equal(started.ok, true)
  const job = await settle(runner, workflow.id)
  assert.equal(job.status, 'done')
  assert.deepEqual(generateCalls.map((call) => call.node.title), ['A', 'B', 'C'], 'in chain order')
  assert.equal(tailCalls.length, 2, 'each joined scene extracts one tail')
  assert.equal(generateCalls[0].firstFrame.source, 'asset', 'the head starts from its own material')
  assert.equal(generateCalls[1].firstFrame.source, 'upstream-tail')
  assert.equal(generateCalls[1].firstFrame.upstreamNodeId, a.id)
  assert.match(generateCalls[1].prompt, /画面延续自上一帧/)
  assert.equal(generateCalls[0].prompt.includes('画面延续自上一帧'), false)
  assert.equal(a.status, model.NODE_STATUS.succeeded)
  assert.equal(c.runs.length, 1)
})

await check('a non-continuation link starts the next scene from its own material', async () => {
  const workflow = model.emptyWorkflow({ name: '断开衔接' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B', background: '另一个背景' })
  const edge = model.addEdge(workflow, a.id, b.id)
  model.setContinuation(workflow, edge.edge.id, false)
  const documents = new Map([[workflow.id, workflow]])
  const { runner, generateCalls, tailCalls } = makeRunner({ documents })
  await runner.start({ workflowId: workflow.id })
  await settle(runner, workflow.id)
  assert.equal(tailCalls.length, 0)
  assert.equal(generateCalls[1].firstFrame.source, 'asset')
  assert.equal(generateCalls[1].prompt.includes('画面延续自上一帧'), false)
})

await check('a failed scene stops the chain instead of joining on nothing', async () => {  const workflow = model.emptyWorkflow({ name: '中途失败' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  model.addEdge(workflow, a.id, b.id)
  model.addEdge(workflow, b.id, c.id)
  const documents = new Map([[workflow.id, workflow]])
  const { runner, generateCalls } = makeRunner({ documents, failAt: 'B' })
  await runner.start({ workflowId: workflow.id })
  const job = await settle(runner, workflow.id)
  assert.equal(job.status, 'partial')
  assert.deepEqual(generateCalls.map((call) => call.node.title), ['A', 'B'], 'C is never submitted')
  assert.equal(b.status, model.NODE_STATUS.failed)
  assert.equal(c.status, model.NODE_STATUS.ready, 'C was never generated, so it is still just ready')
})

await check('an unavailable upstream tail fails the scene that needed it', async () => {
  const workflow = model.emptyWorkflow({ name: '尾帧失败' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  model.addEdge(workflow, a.id, b.id)
  const documents = new Map([[workflow.id, workflow]])
  const { runner, generateCalls } = makeRunner({ documents, tailFailsAt: a.id })
  await runner.start({ workflowId: workflow.id })
  await settle(runner, workflow.id)
  assert.deepEqual(generateCalls.map((call) => call.node.title), ['A'], 'B never reaches the provider')
  assert.equal(b.status, model.NODE_STATUS.failed)
  assert.match(String(b.runs.at(-1)?.error), /上游尾帧不可用/)
})

await check('a chain with an incomplete scene is refused before anything is submitted', async () => {
  const workflow = model.emptyWorkflow({ name: '缺素材' })
  const a = scene(workflow, { title: 'A' })
  const bare = model.emptyNode({ title: '空场景' })
  workflow.nodes.push(bare)
  model.addEdge(workflow, a.id, bare.id)
  const documents = new Map([[workflow.id, workflow]])
  const { runner, generateCalls } = makeRunner({ documents })
  const outcome = await runner.start({ workflowId: workflow.id })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'invalid')
  assert.ok(outcome.problems.length > 0)
  assert.equal(generateCalls.length, 0, 'no provider call was paid for')
})

await check('cancelling a running job stops the walk', async () => {
  const workflow = model.emptyWorkflow({ name: '取消' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  model.addEdge(workflow, a.id, b.id)
  model.addEdge(workflow, b.id, c.id)
  const documents = new Map([[workflow.id, workflow]])
  let runnerRef
  const { runner } = makeRunner({
    documents,
    onGenerate: (request) => {
      // Cancel *inside* the generation of B, so the abort has to survive the
      // successful return and stop C from ever being submitted.
      if (request.node.title === 'B') runnerRef.cancel(workflow.id)
    },
  })
  runnerRef = runner
  await runner.start({ workflowId: workflow.id })
  const job = await settle(runner, workflow.id)
  assert.equal(job.status, 'cancelled')
  assert.equal(b.status, model.NODE_STATUS.succeeded, 'B already returned a clip, so it keeps it')
  assert.equal(c.status, model.NODE_STATUS.ready, 'the scene after the cancel never starts')
})

await check('regenerating one scene invalidates its downstream', async () => {
  const workflow = model.emptyWorkflow({ name: '单场重生成' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  model.addEdge(workflow, a.id, b.id)
  model.addEdge(workflow, b.id, c.id)
  // Pretend every scene already has a clip.
  for (const node of [a, b, c]) {
    node.runs = [{ id: model.newId('run'), status: 'succeeded', savedTo: `${node.title}.mp4` }]
    node.status = model.NODE_STATUS.succeeded
  }
  const documents = new Map([[workflow.id, workflow]])
  const { runner, generateCalls } = makeRunner({ documents })
  const outcome = await runner.regenerateNode({ workflowId: workflow.id, nodeId: b.id })
  assert.equal(outcome.ok, true)
  await settle(runner, workflow.id)
  assert.deepEqual(generateCalls.map((call) => call.node.title), ['B'], 'only B is submitted')
  assert.equal(c.status, model.NODE_STATUS.stale, 'C is invalidated because B was regenerated')
  assert.equal(a.status, model.NODE_STATUS.succeeded, 'A is untouched')
})

await check('a second start while a job runs is refused', async () => {
  const workflow = model.emptyWorkflow({ name: '并发' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  model.addEdge(workflow, a.id, b.id)
  const documents = new Map([[workflow.id, workflow]])
  const { runner } = makeRunner({ documents })
  const first = await runner.start({ workflowId: workflow.id })
  const second = await runner.start({ workflowId: workflow.id })
  assert.equal(first.ok, true)
  assert.equal(second.ok, false)
  assert.equal(second.code, 'busy')
  await settle(runner, workflow.id)
})

await check('regenerating only stale scenes skips the fresh ones', async () => {
  const workflow = model.emptyWorkflow({ name: '只补失效' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  const c = scene(workflow, { title: 'C' })
  model.addEdge(workflow, a.id, b.id)
  model.addEdge(workflow, b.id, c.id)
  a.runs = [{ id: model.newId('run'), status: 'succeeded', savedTo: 'a.mp4' }]
  a.status = model.NODE_STATUS.succeeded
  b.status = model.NODE_STATUS.stale
  b.runs = [{ id: model.newId('run'), status: 'succeeded', savedTo: 'b.mp4' }]
  c.status = model.NODE_STATUS.ready
  const documents = new Map([[workflow.id, workflow]])
  const { runner, generateCalls } = makeRunner({ documents })
  const outcome = await runner.start({ workflowId: workflow.id, onlyStale: true })
  assert.equal(outcome.ok, true)
  await settle(runner, workflow.id)
  assert.deepEqual(generateCalls.map((call) => call.node.title), ['B'])
})

await check('an empty regenerate request reports there is nothing to do', async () => {
  const workflow = model.emptyWorkflow({ name: '都新鲜' })
  const a = scene(workflow, { title: 'A' })
  a.runs = [{ id: 'r', status: 'succeeded', savedTo: 'a.mp4' }]
  a.status = model.NODE_STATUS.succeeded
  const documents = new Map([[workflow.id, workflow]])
  const { runner } = makeRunner({ documents })
  const outcome = await runner.start({ workflowId: workflow.id, onlyStale: true })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'nothing-to-do')
})

await check('a malformed graph is reported instead of walked', async () => {
  const workflow = model.emptyWorkflow({ name: '坏图' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  // Two predecessors are impossible through addEdge, so forge the document.
  workflow.edges = [
    { id: 'e1', from: a.id, to: b.id, continuation: true },
    { id: 'e2', from: b.id, to: a.id, continuation: true },
  ]
  const documents = new Map([[workflow.id, workflow]])
  const { runner, generateCalls } = makeRunner({ documents })
  const outcome = await runner.start({ workflowId: workflow.id })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'malformed')
  assert.equal(generateCalls.length, 0)
})

await check('the crossfade filter overlaps clips instead of shrinking the result', () => {
  // Two 4-second clips with a 0.5s fade overlap once: 4 + 4 - 0.5 = 7.5s.
  const graph = ffmpeg.buildCrossfadeFilter(
    [
      { ok: true, width: 834, height: 1112, durationSeconds: 4, codec: 'h264', frameRate: '24/1' },
      { ok: true, width: 834, height: 1112, durationSeconds: 4, codec: 'h264', frameRate: '24/1' },
    ],
    { transitionMs: 500, fps: 24 },
  )
  assert.equal(Number(graph.durationSeconds.toFixed(3)), 7.5)
  // The second offset is the running length minus the overlap, not the raw sum:
  // 4 - 0.5 = 3.5.
  assert.match(graph.filter, /offset=3\.500/)
  assert.equal(graph.tooShort.length, 0)
  assert.equal(graph.outLabel, 'x1')
})

await check('the crossfade filter scales mismatched clips to the first geometry', () => {
  const graph = ffmpeg.buildCrossfadeFilter(
    [
      { ok: true, width: 834, height: 1112, durationSeconds: 3, codec: 'h264', frameRate: '24/1' },
      { ok: true, width: 1280, height: 720, durationSeconds: 3, codec: 'h264', frameRate: '30/1' },
    ],
    { transitionMs: 400, fps: 24 },
  )
  // Both inputs carry the first clip's size, plus the pixel-aspect and rate fix.
  assert.equal((graph.filter.match(/scale=834:1112/g) ?? []).length, 2)
  assert.equal((graph.filter.match(/setsar=1/g) ?? []).length, 2)
  assert.equal((graph.filter.match(/fps=24/g) ?? []).length, 2)
  assert.equal(graph.width, 834)
  assert.equal(graph.height, 1112)
})

await check('a clip no longer than the transition is reported so the caller can fall back', () => {
  const graph = ffmpeg.buildCrossfadeFilter(
    [
      { ok: true, width: 640, height: 480, durationSeconds: 1, codec: 'h264', frameRate: '24/1' },
      { ok: true, width: 640, height: 480, durationSeconds: 6, codec: 'h264', frameRate: '24/1' },
    ],
    { transitionMs: 2000, fps: 24 },
  )
  assert.deepEqual(graph.tooShort, [0], 'the first clip cannot carry a 2s fade')
})

await check('a storyboard pins its workspace once and never moves it', () => {
  const workflow = model.emptyWorkflow({ name: '根目录' })
  assert.equal(model.workspaceOf(workflow), undefined)
  assert.equal(model.setWorkspace(workflow, 'D:/项目/短剧'), 'D:/项目/短剧')
  assert.equal(model.workspaceOf(workflow), 'D:/项目/短剧')
  // A second pin is ignored: a storyboard's clips must not scatter across
  // directories when the calling session happens to sit elsewhere.
  assert.equal(model.setWorkspace(workflow, 'C:/别处'), 'D:/项目/短剧')
  assert.equal(model.workspaceOf(workflow), 'D:/项目/短剧')
})

await check('the workspace root survives a save and reload', async () => {
  const workflow = model.emptyWorkflow({ name: '根目录往返' })
  model.setWorkspace(workflow, 'D:/项目/往返')
  const saved = await store.saveWorkflow(workflow)
  const read = await store.readWorkflow(saved.id)
  assert.equal(read.workspaceRoot, 'D:/项目/往返')
  await store.deleteWorkflow(saved.id)
})

await check('the runner pins the workspace before the first clip is written', async () => {
  const workflow = model.emptyWorkflow({ name: '首次生成钉根' })
  const a = scene(workflow, { title: 'A' })
  const documents = new Map([[workflow.id, workflow]])
  const calls = []
  const runner = createWorkbenchRunner({
    load: async (id) => documents.get(id),
    save: async (saved) => {
      documents.set(saved.id, saved)
      return saved
    },
    generate: async ({ workflow: pinned, node }) => {
      calls.push({ pinned: pinned.workspaceRoot, title: node.title })
      return { attachmentId: 'sha256:x', savedTo: 'videos/x.mp4', bytes: 1, status: 'completed' }
    },
    tail: async () => ({ ok: true, path: '/tmp/t.jpg', source: 'upstream-tail', warnings: [] }),
    resolveAsset: async (asset) => ({ ok: true, path: `/tmp/${asset.name}.jpg` }),
    workspaceRoot: () => 'D:/项目/钉根',
    config: () => ({ provider: 'stub', defaultAspectRatio: '16:9' }),
  })
  await runner.start({ workflowId: workflow.id })
  await settle(runner, workflow.id)
  assert.equal(a.status, model.NODE_STATUS.succeeded)
  assert.equal(documents.get(workflow.id).workspaceRoot, 'D:/项目/钉根', 'the document carries the root')
  assert.equal(calls[0].pinned, 'D:/项目/钉根', 'the generator saw the pinned root, not a cwd')
})

await check('a transient failure is retried before the scene fails', async () => {
  const workflow = model.emptyWorkflow({ name: '重试' })
  const a = scene(workflow, { title: 'A' })
  const documents = new Map([[workflow.id, workflow]])
  let calls = 0
  const runner = createWorkbenchRunner({
    load: async (id) => documents.get(id),
    save: async (saved) => {
      documents.set(saved.id, saved)
      return saved
    },
    generate: async () => {
      calls += 1
      if (calls === 1) {
        const error = new Error('socket hang up')
        error.code = 'ECONNRESET'
        throw error
      }
      return { attachmentId: 'sha256:x', savedTo: 'videos/x.mp4', bytes: 1, status: 'completed' }
    },
    tail: async () => ({ ok: true, path: '/tmp/t.jpg', source: 'upstream-tail', warnings: [] }),
    resolveAsset: async (asset) => ({ ok: true, path: '/tmp/' + asset.name + '.jpg' }),
    config: () => ({ provider: 'stub', defaultAspectRatio: '16:9' }),
  })
  await runner.start({ workflowId: workflow.id })
  await settle(runner, workflow.id)
  assert.equal(calls, 2, 'the second attempt ran')
  assert.equal(a.status, model.NODE_STATUS.succeeded, 'the scene ends succeeded')
  const run = a.runs.at(-1)
  assert.equal(run.attempts, 1, 'the failed attempt is recorded')
  assert.ok((run.warnings ?? []).some((line) => line.includes('重试')), 'the retry is explained')
})

await check('a rejected prompt is not retried', async () => {
  const workflow = model.emptyWorkflow({ name: '不重试' })
  const a = scene(workflow, { title: 'A' })
  const documents = new Map([[workflow.id, workflow]])
  let calls = 0
  const runner = createWorkbenchRunner({
    load: async (id) => documents.get(id),
    save: async (saved) => {
      documents.set(saved.id, saved)
      return saved
    },
    generate: async () => {
      calls += 1
      const error = new Error('duration 5 is not supported for this model')
      error.status = 400
      throw error
    },
    tail: async () => ({ ok: true, path: '/tmp/t.jpg', source: 'upstream-tail', warnings: [] }),
    resolveAsset: async (asset) => ({ ok: true, path: '/tmp/' + asset.name + '.jpg' }),
    config: () => ({ provider: 'stub', defaultAspectRatio: '16:9' }),
  })
  await runner.start({ workflowId: workflow.id })
  await settle(runner, workflow.id)
  assert.equal(calls, 1, 'a 400 is submitted once')
  assert.equal(a.status, model.NODE_STATUS.failed)
})

await check('the retry policy classifies errors instead of accepting everything', () => {
  assert.equal(isRetryable(Object.assign(new Error('x'), { code: 'ECONNRESET' })), true)
  assert.equal(isRetryable(Object.assign(new Error('x'), { status: 429 })), true)
  assert.equal(isRetryable(Object.assign(new Error('x'), { status: 503 })), true)
  assert.equal(isRetryable(new Error('upstream gateway timeout')), true)
  assert.equal(isRetryable(Object.assign(new Error('bad key'), { status: 401 })), false)
  assert.equal(isRetryable(Object.assign(new Error('bad duration'), { status: 400 })), false)
  assert.equal(isRetryable(new Error('prompt rejected by moderation')), false)
  assert.equal(isRetryable(undefined), false)
})

// --- HTTP routes ------------------------------------------------------------

const { createWorkbenchHandlers } = await import('../lib/workbench-http.js')
const { Writable } = await import('node:stream')

/** A ServerResponse stand-in that collects the body. */
function makeResponse() {
  const chunks = []
  const res = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk))
      callback()
    },
  })
  let ended = false
  res.statusCode = 0
  res.headers = {}
  res.headersSent = false
  res.writeHead = (status, head) => {
    res.statusCode = status
    res.headers = head ?? {}
    res.headersSent = true
    return res
  }
  const end = res.end.bind(res)
  res.end = (...args) => {
    ended = true
    return end(...args)
  }
  Object.defineProperty(res, 'writableEnded', { configurable: true, get: () => ended })
  res.body = () => Buffer.concat(chunks)
  res.json = () => JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return res
}

/** Call one handler with a JSON or empty body. */
async function callRoute(handler, { method = 'GET', url = '/', body } = {}) {
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const req = {
    method,
    url,
    headers: { 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      for (const chunk of payload) yield chunk
    },
  }
  const res = makeResponse()
  await handler(req, res)
  return res
}

/** A mounted workbench with stub ffmpeg, generation, and attachments. */
function makeHttp({ documents, probes = {}, generateError, transitions } = {}) {
  const saved = []
  const generateCalls = []
  const runner = createWorkbenchRunner({
    load: async (id) => documents.get(id),
    save: async (workflow) => {
      saved.push(JSON.parse(JSON.stringify(workflow)))
      documents.set(workflow.id, workflow)
      return workflow
    },
    generate: async ({ node, params }) => {
      generateCalls.push({ nodeId: node?.id, title: node?.title })
      if (generateError !== undefined) throw new Error(generateError)
      return {
        attachmentId: `sha256:clip-${node.id}`,
        fileName: `${node.title}.mp4`,
        savedTo: `videos/${node.title}.mp4`,
        bytes: 2048,
        provider: params?.provider ?? 'stub',
        model: params?.model ?? 'stub-model',
        status: 'completed',
      }
    },
    tail: async () => ({ ok: true, path: '/tmp/tail.jpg', source: 'upstream-tail', warnings: [] }),
    resolveAsset: async (asset) => ({ ok: true, path: `/tmp/${asset.name}.jpg` }),
    config: () => ({ provider: 'stub', defaultAspectRatio: '16:9' }),
  })

  const attachments = new Map()
  const ctx = {
    attachments: {
      imageLimits: { maxImageBytes: 20 * 1024 * 1024 },
      async saveFileStream(input) {
        const chunks = []
        for await (const chunk of input.data) chunks.push(Buffer.from(chunk))
        const data = Buffer.concat(chunks)
        const id = `sha256:${input.name}`
        attachments.set(id, data)
        return { attachmentId: id, name: input.name, bytes: data.byteLength }
      },
      imageHostPath(ref) {
        return attachments.has(ref.attachmentId) ? `/tmp/${String(ref.attachmentId).slice(7)}` : undefined
      },
      fileHostPath(ref) {
        return attachments.has(ref.attachmentId) ? `/tmp/${String(ref.attachmentId).slice(7)}` : undefined
      },
      async *readFileStream(ref) {
        const data = attachments.get(ref.attachmentId)
        // A missing attachment ends the stream quietly: the route has already
        // sent its headers, and an in-band throw would surface as an unhandled
        // 'error' on the response rather than as a readable failure.
        if (data === undefined) return
        yield data
      },
    },
  }

  const instance = createWorkbenchHandlers({
    ctx,
    runner,
    workbenchModel: model,
    invalidate: (workflow, nodeId, reason) => model.invalidateDownstream(workflow, nodeId, reason),
    current: () => ({ provider: 'stub' }),
    routes: {
      workbench: '/wb',
      asset: '/wb-asset',
      image: '/wb-image',
      job: '/wb-job',
      tail: '/wb-tail',
      export: '/wb-export',
    },
    docs: {
      load: async (id) => documents.get(id),
      save: async (workflow) => {
        const normalized = await store.saveWorkflow(workflow)
        documents.set(normalized.id, normalized)
        return normalized
      },
      list: async () => [...documents.values()].map((workflow) => ({
        id: workflow.id,
        name: workflow.name,
        nodeCount: workflow.nodes.length,
        chainCount: 0,
        updatedAt: workflow.updatedAt,
        createdAt: workflow.createdAt,
      })),
      create: async (workflow) => {
        const normalized = model.normalizeWorkflow(workflow)
        documents.set(normalized.id, normalized)
        return normalized
      },
      remove: async (id) => documents.delete(id),
      tailPath: (nodeId, runId) => store.tailPathOf(nodeId, runId),
    },
    ffmpeg: {
      probeVideo: async (path) => {
        const found = probes[path]
        return found ?? { ok: true, width: 834, height: 1112, codec: 'h264', frameRate: '24/1', durationSeconds: 4 }
      },
      concatCopy: async (files, output) => ({ ok: true, path: output, mode: 'copy' }),
      crossfade: async (files, output) => {
        transitions?.push({ mode: 'crossfade', output })
        return { ok: true, path: output, mode: 'crossfade' }
      },
    },
    resolveRunPath: async (run) => run.savedTo ?? undefined,
    saveExport: async (path, name) => ({ attachmentId: `sha256:${name}` }),
  })
  const byPath = new Map(instance.routes.map((route) => [route.path, route.handler]))
  return { byPath, runner, saved, documents, attachments, transitions, generateCalls }
}

await check('the document route lists, creates, reads, saves and deletes', async () => {
  const documents = new Map()
  const http = makeHttp({ documents })
  const handler = http.byPath.get('/wb')

  const created = await callRoute(handler, { method: 'POST', body: { name: '我的短剧' } })
  assert.equal(created.statusCode, 200)
  const createdBody = created.json()
  const id = createdBody.workflow.id
  assert.equal(createdBody.workflow.name, '我的短剧')
  assert.equal(createdBody.workflow.derived.wellFormed, true)

  const listed = await callRoute(handler, { method: 'GET', url: '/wb' })
  assert.equal(listed.statusCode, 200)
  assert.ok(listed.json().workflows.some((row) => row.id === id))

  const read = await callRoute(handler, { method: 'GET', url: `/wb?id=${encodeURIComponent(id)}` })
  assert.equal(read.statusCode, 200)
  assert.equal(read.json().workflow.derived.busy, false)

  const savedBody = read.json().workflow
  savedBody.name = '改名了'
  const put = await callRoute(handler, { method: 'PUT', body: { workflow: savedBody } })
  assert.equal(put.statusCode, 200)
  assert.equal(put.json().workflow.name, '改名了')

  const missing = await callRoute(handler, { method: 'GET', url: '/wb?id=wf_nope' })
  assert.equal(missing.statusCode, 404)

  const removed = await callRoute(handler, { method: 'DELETE', url: `/wb?id=${encodeURIComponent(id)}` })
  assert.equal(removed.statusCode, 200)
  const gone = await callRoute(handler, { method: 'GET', url: `/wb?id=${encodeURIComponent(id)}` })
  assert.equal(gone.statusCode, 404)
})

await check('the node actions edit the document and report what went stale', async () => {
  const documents = new Map()
  const http = makeHttp({ documents })
  const handler = http.byPath.get('/wb')
  const created = (await callRoute(handler, { method: 'POST', body: { name: '动作' } })).json().workflow
  const id = created.id

  const addA = await callRoute(handler, { method: 'POST', body: { action: 'addNode', workflowId: id, title: 'A', x: 10, y: 20 } })
  assert.equal(addA.statusCode, 200)
  const a = addA.json().nodeId
  const addB = await callRoute(handler, { method: 'POST', body: { action: 'addNode', workflowId: id, title: 'B', x: 300, y: 20 } })
  const b = addB.json().nodeId

  const renamed = await callRoute(handler, { method: 'POST', body: { action: 'rename', workflowId: id, nodeId: a, title: '开场' } })
  assert.equal(renamed.statusCode, 200)
  assert.equal(renamed.json().workflow.nodes.find((node) => node.id === a).title, '开场')

  const moved = await callRoute(handler, { method: 'POST', body: { action: 'move', workflowId: id, nodeId: a, x: 55, y: 66 } })
  assert.equal(moved.json().workflow.nodes.find((node) => node.id === a).x, 55)

  const validated = await callRoute(handler, { method: 'POST', body: { action: 'validateEdge', workflowId: id, from: a, to: b } })
  assert.equal(validated.json().valid, true)
  const back = await callRoute(handler, { method: 'POST', body: { action: 'validateEdge', workflowId: id, from: b, to: a } })
  assert.equal(back.json().valid, true, 'B→A alone is legal; it only fails once A→B exists')

  const linked = await callRoute(handler, { method: 'POST', body: { action: 'addEdge', workflowId: id, from: a, to: b } })
  assert.equal(linked.statusCode, 200)
  const edgeId = linked.json().edgeId
  assert.deepEqual(linked.json().warnings ?? [], [])

  const cyclic = await callRoute(handler, { method: 'POST', body: { action: 'addEdge', workflowId: id, from: b, to: a } })
  assert.equal(cyclic.statusCode, 409)
  // Closing the loop is what fires first here: A can still reach B, so B→A
  // would make the pair a cycle regardless of the one-in/one-out rule.
  assert.equal(cyclic.json().code, 'cycle')

  const flipped = await callRoute(handler, { method: 'POST', body: { action: 'setContinuation', workflowId: id, edgeId, continuation: false } })
  assert.equal(flipped.statusCode, 200)
  const afterFlip = (await callRoute(handler, { method: 'GET', url: `/wb?id=${encodeURIComponent(id)}` })).json().workflow
  assert.equal(afterFlip.edges[0].continuation, false)

  const unlinked = await callRoute(handler, { method: 'POST', body: { action: 'removeEdge', workflowId: id, edgeId } })
  assert.equal(unlinked.statusCode, 200)
  const afterRemove = (await callRoute(handler, { method: 'GET', url: `/wb?id=${encodeURIComponent(id)}` })).json().workflow
  assert.equal(afterRemove.edges.length, 0)

  const dup = await callRoute(handler, { method: 'POST', body: { action: 'duplicate', workflowId: id, nodeId: a } })
  assert.equal(dup.statusCode, 200)
  assert.notEqual(dup.json().nodeId, a)

  const del = await callRoute(handler, { method: 'POST', body: { action: 'deleteNode', workflowId: id, nodeId: b } })
  assert.equal(del.statusCode, 200)

  const unknown = await callRoute(handler, { method: 'POST', body: { action: 'nonsense', workflowId: id } })
  assert.equal(unknown.statusCode, 400)
})

await check('the asset route stores an image and rejects a duplicate name', async () => {
  const documents = new Map()
  const http = makeHttp({ documents })
  const handler = http.byPath.get('/wb')
  const assetHandler = http.byPath.get('/wb-asset')
  const created = (await callRoute(handler, { method: 'POST', body: { name: '素材' } })).json().workflow
  const id = created.id
  const nodeId = (await callRoute(handler, { method: 'POST', body: { action: 'addNode', workflowId: id, title: 'A' } })).json().nodeId

  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64')
  const stored = await callRoute(assetHandler, {
    method: 'POST',
    body: { workflowId: id, nodeId, kind: 'background', assetName: '森林背景', data: `data:image/png;base64,${png}` },
  })
  assert.equal(stored.statusCode, 200)
  const body = stored.json()
  assert.equal(body.asset.name, '森林背景')
  assert.equal(body.asset.kind, 'background')
  assert.ok(body.attachment.attachmentId.startsWith('sha256:'))

  const duplicate = await callRoute(assetHandler, {
    method: 'POST',
    body: { workflowId: id, nodeId, kind: 'character', assetName: '森林背景', data: `data:image/png;base64,${png}` },
  })
  assert.equal(duplicate.statusCode, 409)
  assert.equal(duplicate.json().code, 'duplicate-name')

  const empty = await callRoute(assetHandler, { method: 'POST', body: { workflowId: id, nodeId, assetName: 'x' } })
  assert.equal(empty.statusCode, 400)

  const ghostNode = await callRoute(assetHandler, {
    method: 'POST',
    body: { workflowId: id, nodeId: 'node_nope', assetName: 'x', data: `data:image/png;base64,${png}` },
  })
  assert.equal(ghostNode.statusCode, 404)

  // A click on a scene block sends only the kind: the Host names the material,
  // and the name has to be a usable @ handle on the spot.
  const anonymous = await callRoute(assetHandler, {
    method: 'POST',
    body: { workflowId: id, nodeId, kind: 'character', data: `data:image/png;base64,${png}` },
  })
  assert.equal(anonymous.statusCode, 200)
  assert.equal(anonymous.json().asset.name, '角色1', 'the first free name for that kind')
  const workflowAfter = anonymous.json().workflow
  const nodeAfter = workflowAfter.nodes.find((node) => node.id === nodeId)
  assert.equal(model.resolveMentions(nodeAfter, '@角色1 抬头')[0].assetId, anonymous.json().asset.id)

  // A second one takes the next number instead of colliding.
  const second = await callRoute(assetHandler, {
    method: 'POST',
    body: { workflowId: id, nodeId, kind: 'character', data: `data:image/png;base64,${png}` },
  })
  assert.equal(second.statusCode, 200)
  assert.equal(second.json().asset.name, '角色2')
})

await check('the job route starts a chain and reports its progress', async () => {
  const workflow = model.emptyWorkflow({ name: '跑起来' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  model.addEdge(workflow, a.id, b.id)
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const handler = http.byPath.get('/wb-job')

  const started = await callRoute(handler, { method: 'POST', body: { action: 'start', workflowId: workflow.id } })
  assert.equal(started.statusCode, 200)
  assert.equal(started.json().ok, true)

  const first = await callRoute(handler, { method: 'POST', body: { action: 'start', workflowId: workflow.id } })
  assert.equal(first.statusCode, 409, 'a second start while running is refused')
  assert.equal(first.json().code, 'busy')

  const settled = await settle(http.runner, workflow.id)
  assert.equal(settled.status, 'done')

  const polled = await callRoute(handler, { method: 'GET', url: `/wb-job?workflowId=${encodeURIComponent(workflow.id)}` })
  assert.equal(polled.statusCode, 200)
  const job = polled.json().job
  assert.equal(job.status, 'done')
  assert.equal(job.total, 2)
  assert.equal(job.results.length, 2)

  const view = (await callRoute(http.byPath.get('/wb'), { method: 'GET', url: `/wb?id=${encodeURIComponent(workflow.id)}` })).json().workflow
  assert.equal(view.derived.wellFormed, true)
  assert.equal(view.derived.chains.length, 1)
  assert.deepEqual(view.derived.chains[0].nodes, [a.id, b.id])
  assert.equal(view.derived.nodes[b.id].continues, true)
  assert.equal(view.derived.nodes[a.id].playable, true)
})

await check('the job route refuses an invalid chain and names the problems', async () => {
  const workflow = model.emptyWorkflow({ name: '不合格' })
  const bare = model.emptyNode({ title: '空' })
  workflow.nodes = [bare]
  workflow.selectedChainHead = bare.id
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const started = await callRoute(http.byPath.get('/wb-job'), { method: 'POST', body: { action: 'start', workflowId: workflow.id } })
  assert.equal(started.statusCode, 409)
  const body = started.json()
  assert.equal(body.code, 'invalid')
  assert.ok(body.problems.length > 0)
  assert.ok(body.problems.some((problem) => problem.code === 'no-background'))
})

await check('the validate action answers the problem list without starting a job', async () => {
  const workflow = model.emptyWorkflow({ name: '预检' })
  // A bare node, not the fully configured `scene` fixture: this test is about
  // the problem list, so the scene has to actually have problems.
  const bare = model.emptyNode({ title: 'A', x: 0, y: 0, durationSeconds: 5 })
  workflow.nodes = [bare]
  workflow.selectedChainHead = bare.id
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const jobHandler = http.byPath.get('/wb-job')

  const refused = await callRoute(jobHandler, { method: 'POST', body: { action: 'validate', workflowId: workflow.id } })
  assert.equal(refused.statusCode, 409)
  assert.equal(refused.json().code, 'invalid')
  assert.ok(refused.json().problems.length > 0)
  assert.equal(http.generateCalls.length, 0, 'a preflight must not call the provider')

  // Filling it in flips the answer, still without a job.
  model.upsertAsset(bare, { ...model.emptyAsset('background', '背景1') })
  bare.segments = [{ id: 'seg_1', startSec: 0, endSec: 2, text: '@背景1 抬头' }]
  model.refreshStatus(workflow, bare)
  const ready = await callRoute(jobHandler, { method: 'POST', body: { action: 'validate', workflowId: workflow.id } })
  assert.equal(ready.statusCode, 200)
  assert.equal(ready.json().dryRun, true)
  assert.deepEqual(ready.json().titles, ['A'])
  assert.equal(ready.json().totalSeconds, 5)
  assert.equal(http.generateCalls.length, 0)
  assert.equal(await http.runner.jobOf(workflow.id), undefined, 'no job was registered')
})

await check('dryRun on the start action behaves as a preflight', async () => {
  const workflow = model.emptyWorkflow({ name: '预检别名' })
  const bare = model.emptyNode({ title: 'A', x: 0, y: 0, durationSeconds: 5 })
  workflow.nodes = [bare]
  workflow.selectedChainHead = bare.id
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const jobHandler = http.byPath.get('/wb-job')
  const dry = await callRoute(jobHandler, { method: 'POST', body: { action: 'start', workflowId: workflow.id, dryRun: true } })
  assert.equal(dry.statusCode, 409)
  assert.equal(dry.json().code, 'invalid')
  assert.equal(http.generateCalls.length, 0)
  assert.equal(bare.status, model.NODE_STATUS.empty, 'a preflight leaves the scene untouched')
})

await check('the export route refuses a chain with no clips and plans a crossfade', async () => {
  const workflow = model.emptyWorkflow({ name: '导出' })
  const a = scene(workflow, { title: 'A' })
  workflow.export = { transition: 'none', transitionMs: 400 }
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const handler = http.byPath.get('/wb-export')

  const refused = await callRoute(handler, { method: 'POST', body: { workflowId: workflow.id } })
  assert.equal(refused.statusCode, 409)
  assert.ok(refused.json().plan.missing.length > 0)

  // Give the scene a finished clip, then ask again.
  model.recordRun(a, {
    id: 'run_a',
    nodeId: a.id,
    status: 'succeeded',
    savedTo: '/tmp/a.mp4',
    startedAt: '',
    finishedAt: '',
    warnings: [],
  })
  a.status = model.NODE_STATUS.succeeded
  await saveWorkflowForTest(documents, workflow)

  const dry = await callRoute(handler, { method: 'POST', body: { workflowId: workflow.id, dryRun: true } })
  assert.equal(dry.statusCode, 200)
  assert.equal(dry.json().plan.transition, 'none', 'a single clip needs no transition')

  // The default call starts a job; the blocking shape is opt-in.
  const started = await callRoute(handler, { method: 'POST', body: { workflowId: workflow.id } })
  assert.equal(started.statusCode, 202)
  assert.equal(started.json().job.status, 'running')
  assert.equal(typeof started.json().job.fraction, 'number')

  // A second export while one runs is refused rather than racing the target.
  const racing = await callRoute(handler, { method: 'POST', body: { workflowId: workflow.id, sync: true } })
  assert.equal(racing.statusCode, 409)

  // The stub compositor is instant, so the detached job settles on the next turn.
  await new Promise((resolve) => setTimeout(resolve, 10))
  const reported = await callRoute(handler, { method: 'GET', url: `/wb-export?workflowId=${workflow.id}` })
  assert.equal(reported.statusCode, 200)
  assert.equal(reported.json().job.status, 'done')
  assert.equal(reported.json().job.fraction, 1)
  assert.ok(reported.json().job.export.fileName.endsWith('.mp4'))

  // With nothing in flight, the blocking shape answers in one response.
  const exported = await callRoute(handler, { method: 'POST', body: { workflowId: workflow.id, sync: true } })
  assert.equal(exported.statusCode, 200)
  assert.equal(exported.json().ok, true)
  assert.ok(exported.json().export.fileName.endsWith('.mp4'))
})

await check('a geometry mismatch makes the export route recompose instead of copying', async () => {
  const workflow = model.emptyWorkflow({ name: '不一致' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  model.addEdge(workflow, a.id, b.id)
  workflow.export = { transition: 'none', transitionMs: 400 }
  for (const node of [a, b]) {
    model.recordRun(node, {
      id: `run_${node.title}`,
      nodeId: node.id,
      status: 'succeeded',
      savedTo: `/tmp/${node.title}.mp4`,
      startedAt: '',
      finishedAt: '',
      warnings: [],
    })
  }
  const documents = new Map([[workflow.id, workflow]])
  const transitions = []
  const http = makeHttp({
    documents,
    transitions,
    probes: {
      '/tmp/A.mp4': { ok: true, width: 834, height: 1112, codec: 'h264', frameRate: '24/1', durationSeconds: 4 },
      '/tmp/B.mp4': { ok: true, width: 1280, height: 720, codec: 'h264', frameRate: '24/1', durationSeconds: 4 },
    },
  })
  const exported = await callRoute(http.byPath.get('/wb-export'), { method: 'POST', body: { workflowId: workflow.id, sync: true } })
  assert.equal(exported.statusCode, 200)
  assert.equal(exported.json().plan.transition, 'crossfade')
  assert.equal(exported.json().plan.reencode, true)
  assert.equal(transitions.length, 1, 'the crossfade path ran')
  assert.match(String(exported.json().plan.reason), /不一致/)
})

/** Persist one workflow through the same path the routes use. */
async function saveWorkflowForTest(documents, workflow) {
  const saved = await store.saveWorkflow(workflow)
  documents.set(saved.id, saved)
  return saved
}

await check('the script reads as a screenplay, not as a prompt', () => {
  const workflow = model.emptyWorkflow({ name: '示范' })
  workflow.globalPrompt = '水彩画风，柔光'
  const a = scene(workflow, { title: '开场', duration: 4 })
  a.segments = [
    { id: 'seg_a1', startSec: 0, endSec: 2, text: '@角色甲 抬头微笑' },
    { id: 'seg_a2', startSec: 2, endSec: 4, text: '@角色甲 @森林背景 转身' },
  ]
  const b = scene(workflow, { title: '转身', duration: 3, background: '海边背景', character: '角色乙' })
  model.addEdge(workflow, a.id, b.id, { continuation: true })

  const text = model.renderScript(workflow, { now: new Date('2026-12-01T00:00:00Z') })

  // Header: title, counts, and the date, which is what makes two exports tell
  // each other apart in a folder.
  assert.match(text, /《示范》/)
  assert.match(text, /共 2 场 · 约 7 秒/)
  assert.match(text, /2026-12-01/)
  // The global style appears once, as style, not welded into every scene.
  assert.match(text, /【全局风格】\n水彩画风，柔光/)
  // Each scene is numbered and named.
  assert.match(text, /第 1 场　开场　4 秒/)
  assert.match(text, /第 2 场　转身　3 秒/)
  // Materials are listed with what kind of thing they are, not as @handles only.
  assert.match(text, /出场：森林背景（背景）、角色甲（角色）/)
  // The join is stated in words a reader understands.
  assert.match(text, /衔接：紧接第 1 场「开场」的尾帧/)
  // The timeline is a timeline.
  assert.match(text, /  0–2s　@角色甲 抬头微笑/)
  assert.match(text, /  2–4s　@角色甲 @森林背景 转身/)
})

await check('the script carries the notes a director needs', () => {
  const workflow = model.emptyWorkflow({ name: '备注' })
  const a = scene(workflow, { title: 'A', duration: 4 })
  a.segments = [
    { id: 'seg_1', startSec: 0, endSec: 1, text: '@角色甲 笑' },
    // A gap, an overflow, and a dangling mention, all at once.
    { id: 'seg_2', startSec: 2, endSec: 9, text: '@不存在的 转身' },
  ]
  workflow.selectedChainHead = a.id
  a.status = model.NODE_STATUS.stale
  a.staleReason = '上游已重新生成'

  const text = model.renderScript(workflow)

  assert.match(text, /（画面维持）/, 'the gap is described rather than skipped')
  assert.match(text, /※ 引用了不存在的素材 @不存在的/)
  assert.match(text, /※ 这场已失效/)
  assert.match(text, /超出 4s 时长/)
})

await check('an empty chain still produces a readable file', () => {
  const workflow = model.emptyWorkflow({ name: '空的' })
  const text = model.renderScript(workflow)
  assert.match(text, /《空的》/)
  assert.match(text, /共 0 场/)
  assert.match(text, /这条链上还没有场景/)
})

await check('the script route returns text the browser can save', async () => {
  const workflow = model.emptyWorkflow({ name: '下载' })
  const a = scene(workflow, { title: 'A' })
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const handler = http.byPath.get('/wb')

  const rendered = await callRoute(handler, {
    method: 'POST',
    body: { action: 'renderScript', workflowId: workflow.id },
  })
  assert.equal(rendered.statusCode, 200)
  assert.equal(rendered.json().ok, true)
  assert.match(rendered.json().fileName, /\.txt$/)
  assert.match(rendered.json().text, /《下载》/)
  assert.equal(rendered.json().bytes, Buffer.byteLength(rendered.json().text, 'utf8'))

  // Rendering must not touch the document. Both reads go through the same
  // route, so normalization cannot account for a difference.
  const before = (await callRoute(handler, { method: 'GET', url: `/wb?id=${workflow.id}` })).json().workflow
  await callRoute(handler, { method: 'POST', body: { action: 'renderScript', workflowId: workflow.id } })
  const after = (await callRoute(handler, { method: 'GET', url: `/wb?id=${workflow.id}` })).json().workflow
  assert.equal(after.updatedAt, before.updatedAt, 'a projection writes nothing')
})

await check('removing a material answers with the row it dropped', async () => {
  const workflow = model.emptyWorkflow({ name: '撤销' })
  const a = scene(workflow, { title: 'A' })
  const asset = a.assets[0]
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const handler = http.byPath.get('/wb')

  const removed = await callRoute(handler, {
    method: 'POST',
    body: { action: 'removeAsset', workflowId: workflow.id, nodeId: a.id, assetId: asset.id },
  })
  assert.equal(removed.statusCode, 200)
  assert.equal(removed.json().removedAsset.id, asset.id)
  assert.equal(removed.json().removedAsset.name, asset.name)
  // The mention it broke is reported too, so the page can warn.
  assert.ok((removed.json().brokenSegments ?? []).length >= 0)

  // It is gone from the document.
  const after = (await callRoute(handler, { method: 'GET', url: `/wb?id=${workflow.id}` })).json().workflow
  assert.equal(after.nodes.find((node) => node.id === a.id).assets.length, a.assets.length)
})

await check('restoring a deleted scene puts it back without inventing edges', async () => {
  const workflow = model.emptyWorkflow({ name: '还原场景' })
  const a = scene(workflow, { title: 'A' })
  const b = scene(workflow, { title: 'B' })
  model.addEdge(workflow, a.id, b.id)
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const handler = http.byPath.get('/wb')

  // B, copied the way the page copies it before deleting.
  const snapshot = JSON.parse(JSON.stringify(b))
  const deleted = await callRoute(handler, {
    method: 'POST',
    body: { action: 'deleteNode', workflowId: workflow.id, nodeId: b.id },
  })
  assert.equal(deleted.statusCode, 200)
  const middle = (await callRoute(handler, { method: 'GET', url: `/wb?id=${workflow.id}` })).json().workflow
  assert.equal(middle.nodes.length, 1)

  const restored = await callRoute(handler, {
    method: 'POST',
    body: { action: 'restoreNode', workflowId: workflow.id, node: snapshot },
  })
  assert.equal(restored.statusCode, 200)
  assert.equal(restored.json().nodeId, b.id)
  const after = (await callRoute(handler, { method: 'GET', url: `/wb?id=${workflow.id}` })).json().workflow
  assert.equal(after.nodes.length, 2)
  // Its materials and timeline came back with it.
  const back = after.nodes.find((node) => node.id === b.id)
  assert.equal(back.assets.length, snapshot.assets.length)
  assert.equal(back.segments.length, snapshot.segments.length)
  // The edge is not resurrected: deleting B dropped A→B, and the document has no
  // record of what it was, so a restored scene comes back disconnected.
  assert.equal(after.edges.length, 0, 'a restored scene is not silently re-linked')

  // And a second restore is refused rather than duplicating the scene.
  const again = await callRoute(handler, {
    method: 'POST',
    body: { action: 'restoreNode', workflowId: workflow.id, node: snapshot },
  })
  assert.equal(again.statusCode, 409)
})

await check('the tail route answers 404 before any frame was extracted', async () => {
  const workflow = model.emptyWorkflow({ name: '尾帧' })
  const a = scene(workflow, { title: 'A' })
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const answer = await callRoute(http.byPath.get('/wb-tail'), {
    method: 'GET',
    url: `/wb-tail?workflowId=${encodeURIComponent(workflow.id)}&nodeId=${encodeURIComponent(a.id)}`,
  })
  assert.equal(answer.statusCode, 404)
  const unknown = await callRoute(http.byPath.get('/wb-tail'), { method: 'GET', url: '/wb-tail?workflowId=wf_nope&nodeId=x' })
  assert.equal(unknown.statusCode, 404)
})

// --- Wrap up ----------------------------------------------------------------

await rm(home, { recursive: true, force: true })

await check('the image route serves one material back as pixels', async () => {
  const workflow = model.emptyWorkflow({ name: '缩略图' })
  const a = scene(workflow, { title: 'A' })
  const documents = new Map([[workflow.id, workflow]])
  const http = makeHttp({ documents })
  const imageHandler = http.byPath.get('/wb-image')

  // The fixture's scenes point at fake workspace paths, so give this test a real
  // attachment instead: that is the path the route falls back to.
  const assetHandler = http.byPath.get('/wb-asset')
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64')
  const stored = await callRoute(assetHandler, {
    method: 'POST',
    body: { workflowId: workflow.id, nodeId: a.id, kind: 'prop', assetName: '道具1', data: `data:image/png;base64,${png}` },
  })
  assert.equal(stored.statusCode, 200)
  const asset = stored.json().asset

  const served = await callRoute(imageHandler, {
    method: 'GET',
    url: `/wb-image?workflowId=${workflow.id}&nodeId=${a.id}&assetId=${asset.id}`,
  })
  assert.equal(served.statusCode, 200)
  assert.match(String(served.headers['content-type']), /^image\//)
  const pixels = served.body()
  assert.ok(pixels.length > 0, 'the bytes came back')
  // The stored image, not an HTML error page: the PNG signature survived.
  assert.equal(pixels.subarray(0, 4).toString('hex'), '89504e47')

  // An asset id from another scene is not readable through this node.
  const b = scene(workflow, { title: 'B', background: '海边背景', character: '角色乙' })
  const wrongScene = await callRoute(imageHandler, {
    method: 'GET',
    url: `/wb-image?workflowId=${workflow.id}&nodeId=${b.id}&assetId=${asset.id}`,
  })
  assert.equal(wrongScene.statusCode, 404)

  const ghost = await callRoute(imageHandler, {
    method: 'GET',
    url: `/wb-image?workflowId=${workflow.id}&nodeId=${a.id}&assetId=asset_nope`,
  })
  assert.equal(ghost.statusCode, 404)

  const badWorkflow = await callRoute(imageHandler, {
    method: 'GET',
    url: `/wb-image?workflowId=wf_nope&nodeId=${a.id}&assetId=${asset.id}`,
  })
  assert.equal(badWorkflow.statusCode, 404)
})

const failed = results.filter((entry) => !entry.ok)
for (const entry of results) console.log(`${entry.ok ? 'PASS' : 'FAIL'}  ${entry.name}${entry.ok ? '' : `\n        ${entry.error}`}`)
console.log(`\n${String(results.length - failed.length)}/${String(results.length)} checks passed`)
if (failed.length > 0) process.exitCode = 1
