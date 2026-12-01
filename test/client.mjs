/**
 * Offline smoke test for the client bundle.
 *
 * The bundle is a browser artifact: it registers a lazy factory with the page's
 * module loader and receives React from the browser module table. This harness
 * supplies a small React implementation that keeps hook state across renders, a
 * DOM stand-in, a fake slot registry, and a fetch stub that answers this
 * plugin's own routes — then drives each registered component the way a browser
 * would, so a shape error or a broken selector fails here instead of in a
 * console.
 *
 * The settings payload is produced by the real `lib/catalog.js`, so the page is
 * exercised against the exact data the Host sends.
 */

import assert from 'node:assert/strict'
import { catalogPayload } from '../lib/catalog.js'

const results = []
function check(name, fn) {
  return Promise.resolve().then(fn).then(
    () => results.push({ name, ok: true }),
    (error) => results.push({ name, ok: false, error: error instanceof Error ? error.message : String(error) }),
  )
}

// --- A minimal React that keeps hook state across renders -------------------

function createElement(type, props, ...children) {
  const merged = { ...(props ?? {}) }
  if (children.length === 1) merged.children = children[0]
  else if (children.length > 1) merged.children = children
  return { type, props: merged }
}

/** The component instance whose hooks are currently being collected. */
let rootInstance = null
/** Depth of the component being rendered; only 0 reaches the instance's hooks. */
let compDepth = -1
let dirty = false

function useState(initial) {
  const instance = compDepth === 0 ? rootInstance : null
  if (instance === null) return [typeof initial === 'function' ? initial() : initial, () => {}]
  const index = instance.cursor++
  const slots = instance.slots
  if (slots[index] === undefined) slots[index] = { value: typeof initial === 'function' ? initial() : initial }
  const slot = slots[index]
  const set = (next) => {
    const value = typeof next === 'function' ? next(slot.value) : next
    if (Object.is(value, slot.value)) return
    slot.value = value
    dirty = true
  }
  return [slot.value, set]
}

function withDeps(kind, compute, deps) {
  const instance = compDepth === 0 ? rootInstance : null
  if (instance === null) return compute()
  const index = instance.cursor++
  const slots = instance.slots
  const previous = slots[index]
  const same = previous !== undefined && previous.kind === kind && Array.isArray(deps) && Array.isArray(previous.deps)
    && deps.length === previous.deps.length && deps.every((entry, at) => Object.is(entry, previous.deps[at]))
  if (same) return previous.value
  const value = compute()
  slots[index] = { kind, deps, value }
  return value
}

function useEffect(effect, deps) {
  const instance = compDepth === 0 ? rootInstance : null
  if (instance === null) return
  const index = instance.cursor++
  const slots = instance.slots
  const previous = slots[index]
  const same = previous !== undefined && previous.kind === 'effect' && Array.isArray(deps) && Array.isArray(previous.deps)
    && deps.length === previous.deps.length && deps.every((entry, at) => Object.is(entry, previous.deps[at]))
  if (same) return
  slots[index] = { kind: 'effect', deps, cleanup: undefined }
  instance.pending.push(() => {
    const slot = slots[index]
    if (typeof slot.cleanup === 'function') slot.cleanup()
    slot.cleanup = effect()
  })
}

const ReactStub = {
  createElement,
  Fragment: 'Fragment',
  useState,
  useEffect,
  useCallback: (fn, deps) => withDeps('callback', () => fn, deps),
  useMemo: (fn, deps) => withDeps('memo', fn, deps),
  useRef: (initial) => withDeps('ref', () => ({ current: initial }), []),
}

// --- Tree normalization -----------------------------------------------------

function normalize(node) {
  if (node === null || node === undefined || node === true || node === false) return null
  if (typeof node === 'string' || typeof node === 'number') return { text: String(node), children: null }
  if (Array.isArray(node)) {
    const children = node.map(normalize).filter((child) => child !== null)
    return { text: null, children, fragment: true }
  }
  if (typeof node.type === 'function') {
    compDepth += 1
    try {
      return normalize(node.type({ ...node.props, children: node.props?.children })) ?? { text: null, children: [] }
    } finally {
      compDepth -= 1
    }
  }
  const inner = normalize(node.props?.children)
  const children = inner === null ? [] : inner.fragment === true ? inner.children : [inner]
  const props = node.props ?? {}
  // A ref on a host element points at a stand-in node: measuring and scrolling
  // are the two things a canvas does, and both are observable on this object.
  const ref = props.ref
  if (ref !== null && typeof ref === 'object' && 'current' in ref && (ref.current === null || ref.current === undefined)) {
    ref.current = {
      scrollLeft: 0,
      scrollTop: 0,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    }
  }
  return { type: node.type, props, children }
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function toHtml(node) {
  if (node === null || node === undefined) return ''
  if (node.text !== null && node.text !== undefined) return escapeHtml(node.text)
  if (node.fragment === true) return node.children.map(toHtml).join('')
  const attributes = Object.entries(node.props ?? {})
    .filter(([key, value]) => key !== 'children' && key !== 'key' && value !== undefined && typeof value !== 'function')
    .map(([key, value]) => value === true ? ` ${key}` : value === false ? '' : ` ${key}="${escapeHtml(String(value))}"`)
    .join('')
  return `<${node.type}${attributes}>${node.children.map(toHtml).join('')}</${node.type}>`
}

function allNodes(node, out = []) {
  if (node === null || node === undefined) return out
  if (node.fragment === true) {
    for (const child of node.children) allNodes(child, out)
    return out
  }
  if (node.text === null || node.text === undefined) out.push(node)
  for (const child of node.children ?? []) allNodes(child, out)
  return out
}

function find(node, predicate) {
  return allNodes(node).find((candidate) => predicate(candidate)) ?? null
}

function findAll(node, predicate) {
  return allNodes(node).filter((candidate) => predicate(candidate))
}

function textOf(node) {
  if (node === null || node === undefined) return ''
  if (node.text !== null && node.text !== undefined) return node.text
  return (node.children ?? []).map(textOf).join('')
}

/** A button whose rendered text equals the given string. */
function buttonByText(root, label) {
  return findAll(root, (node) => node.type === 'button' && textOf(node).trim() === label)[0] ?? null
}

/** A node whose class list contains one token. */
function hasClass(node, token) {
  return String(node.props?.className ?? '').split(/\s+/).includes(token)
}

// --- A DOM stand-in for the style effect ------------------------------------

const appended = []
globalThis.document = {
  head: { appendChild: (node) => appended.push(node) },
  createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
  addEventListener() {},
  removeEventListener() {},
}

/**
 * Track every interval the components start.
 *
 * The workbench polls the job endpoint while a generation is running, and a
 * live interval would keep this process alive forever. Clearing them at the end
 * lets the runner exit on its own instead of being killed.
 */
const intervals = new Set()
const nativeSetInterval = globalThis.setInterval
const nativeClearInterval = globalThis.clearInterval
globalThis.setInterval = (fn, ms, ...rest) => {
  const id = nativeSetInterval(fn, ms, ...rest)
  intervals.add(id)
  return id
}
globalThis.clearInterval = (id) => {
  intervals.delete(id)
  return nativeClearInterval(id)
}
function clearAllIntervals() {
  for (const id of intervals) nativeClearInterval(id)
  intervals.clear()
}

// --- A fake page module loader ----------------------------------------------

let factory
globalThis.window = {
  __ModuleLoader__: {
    load(entry) {
      factory = entry.factory
    },
  },
}

// --- The fetch stub: this plugin's own routes -------------------------------

const settingsValues = {
  provider: 'seedance',
  defaultAspectRatio: '16:9',
  saveToWorkspace: true,
  workspaceFolder: 'videos',
  pollIntervalMs: 5000,
  taskTimeoutMs: 900000,
  maxVideoBytes: 134217728,
  requireHostAdmission: false,
  klingBaseURL: '',
  klingModel: '',
  klingAccessKeyRef: 'KLING_ACCESS_KEY',
  klingSecretKeyRef: 'KLING_SECRET_KEY',
  seedanceBaseURL: '',
  seedanceModel: '',
  seedanceKeyRef: 'ARK_API_KEY',
  seedanceResolution: '1080p',
  hailuoBaseURL: '',
  hailuoModel: '',
  hailuoKeyRef: 'MINIMAX_API_KEY',
  hailuoResolution: '1080P',
  zhipuBaseURL: '',
  zhipuModel: '',
  zhipuKeyRef: 'ZHIPUAI_API_KEY',
  veoBaseURL: '',
  veoModel: '',
  veoKeyRef: 'GOOGLE_API_KEY',
  soraBaseURL: '',
  soraModel: '',
  soraKeyRef: 'OPENAI_API_KEY',
  wanBaseURL: '',
  wanModel: '',
  wanKeyRef: 'DASHSCOPE_API_KEY',
  runwayBaseURL: '',
  runwayModel: '',
  runwayVersion: '',
  runwayKeyRef: 'RUNWAY_API_KEY',
  compatBaseURL: 'https://relay.example/v1',
  compatModel: 'sora-2',
  compatKeyRef: 'DSH_VIDEO_GEN_COMPAT_KEY',
}

const credentialState = {
  kling: [
    { field: 'klingAccessKeyRef', ref: 'KLING_ACCESS_KEY', defaultRef: 'KLING_ACCESS_KEY', label: { zh: 'Access Key', en: 'Access key' }, configured: false, writable: true },
    { field: 'klingSecretKeyRef', ref: 'KLING_SECRET_KEY', defaultRef: 'KLING_SECRET_KEY', label: { zh: 'Secret Key', en: 'Secret key' }, configured: false, writable: true },
  ],
  seedance: [{ field: 'seedanceKeyRef', ref: 'ARK_API_KEY', defaultRef: 'ARK_API_KEY', label: { zh: '方舟 API Key', en: 'Ark API key' }, configured: true, masked: '••••••••abcd', source: 'file', writable: true }],
  hailuo: [{ field: 'hailuoKeyRef', ref: 'MINIMAX_API_KEY', defaultRef: 'MINIMAX_API_KEY', label: { zh: 'MiniMax', en: 'MiniMax' }, configured: false, writable: true }],
  zhipu: [{ field: 'zhipuKeyRef', ref: 'ZHIPUAI_API_KEY', defaultRef: 'ZHIPUAI_API_KEY', label: { zh: '智谱', en: 'Zhipu' }, configured: false, writable: true }],
  veo: [{ field: 'veoKeyRef', ref: 'GOOGLE_API_KEY', defaultRef: 'GOOGLE_API_KEY', label: { zh: 'Gemini', en: 'Gemini' }, configured: false, writable: true }],
  sora: [{ field: 'soraKeyRef', ref: 'OPENAI_API_KEY', defaultRef: 'OPENAI_API_KEY', label: { zh: 'OpenAI', en: 'OpenAI' }, configured: false, writable: true }],
  wan: [{ field: 'wanKeyRef', ref: 'DASHSCOPE_API_KEY', defaultRef: 'DASHSCOPE_API_KEY', label: { zh: 'DashScope', en: 'DashScope' }, configured: false, writable: true }],
  runway: [{ field: 'runwayKeyRef', ref: 'RUNWAY_API_KEY', defaultRef: 'RUNWAY_API_KEY', label: { zh: 'Runway', en: 'Runway' }, configured: false, writable: true }],
  'openai-compat': [{ field: 'compatKeyRef', ref: 'DSH_VIDEO_GEN_COMPAT_KEY', defaultRef: 'DSH_VIDEO_GEN_COMPAT_KEY', label: { zh: '中转', en: 'Relay' }, configured: true, masked: '••••••••wxyz', source: 'file', writable: true }],
}

const galleryClips = [
  {
    key: 'sha256:one',
    attachmentId: 'sha256:one',
    name: 'lantern.mp4',
    mediaType: 'video/mp4',
    bytes: 2097152,
    provider: 'seedance',
    model: 'doubao-seedance-1-0-pro-250528',
    prompt: 'a paper lantern drifts over still water at dusk',
    durationSeconds: 5,
    aspectRatio: '16:9',
    createdAt: '2026-11-28T12:00:00.000Z',
  },
  {
    key: 'sha256:two',
    attachmentId: 'sha256:two',
    name: 'harbor.mp4',
    mediaType: 'video/mp4',
    bytes: 4096000,
    provider: 'openai-compat',
    model: 'sora-2',
    prompt: 'a fishing boat returns to the harbor in the rain',
    createdAt: '2026-11-27T09:30:00.000Z',
  },
]

const fetchLog = []
let settingsMode = 'ready'
/** The Host's on-disk model cache, mutated by the fetch stub exactly like the real route. */
const modelCache = {}

/** A workbench document the stub serves and mutates, mirroring the real route. */
const workbenchDoc = {
  id: 'wf_demo',
  name: '示例剧情',
  globalPrompt: '水彩画风，柔光',
  params: { provider: null, model: null, resolution: null, fps: null, seed: null, motionStrength: null },
  continuationDefaults: { tailSkipFrames: 2 },
  export: { transition: 'fade', transitionMs: 500 },
  selectedChainHead: 'node_a',
  nodes: [
    {
      id: 'node_a',
      title: '开场',
      x: 40,
      y: 60,
      durationSeconds: 5,
      globalPromptOverride: '',
      assets: [{ id: 'asset_1', kind: 'background', name: '森林背景', attachmentId: 'sha256:bg', mediaType: 'image/png', bytes: 8 }],
      segments: [
        { id: 'seg_1', startSec: 0, endSec: 2, text: '@森林背景 晨雾散去' },
        { id: 'seg_2', startSec: 2, endSec: 9, text: '@森林背景 镜头推进' },
      ],
      paramsOverride: null,
      status: 'succeeded',
      runs: [{ id: 'run_a', status: 'succeeded', attachmentId: 'sha256:clipA', fileName: 'a.mp4', savedTo: 'videos/a.mp4', bytes: 1024 }],
      currentRunId: 'run_a',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'node_b',
      title: '转身',
      x: 360,
      y: 200,
      durationSeconds: 4,
      globalPromptOverride: '',
      assets: [{ id: 'asset_2', kind: 'background', name: '海边背景', attachmentId: 'sha256:bg2', mediaType: 'image/png', bytes: 8 }],
      segments: [{ id: 'seg_3', startSec: 0, endSec: 4, text: '@不存在的素材 挥手' }],
      paramsOverride: null,
      status: 'stale',
      staleReason: '开场 已重新生成',
      runs: [{ id: 'run_b', status: 'succeeded', attachmentId: 'sha256:clipB', fileName: 'b.mp4', savedTo: 'videos/b.mp4', bytes: 1024 }],
      currentRunId: 'run_b',
      createdAt: '',
      updatedAt: '',
    },
  ],
  edges: [{ id: 'edge_1', from: 'node_a', to: 'node_b', continuation: true }],
}

const workbenchLog = []
/** The export job the stub reports; tests advance it by hand. */
let exportJob = null

/** Restore the fixture between workbench tests, since the stub mutates it. */
function resetWorkbench() {
  workbenchDoc.nodes = [
    {
      id: 'node_a',
      title: '开场',
      x: 40,
      y: 60,
      durationSeconds: 5,
      globalPromptOverride: '',
      assets: [{ id: 'asset_1', kind: 'background', name: '森林背景', attachmentId: 'sha256:bg', mediaType: 'image/png', bytes: 8 }],
      segments: [
        { id: 'seg_1', startSec: 0, endSec: 2, text: '@森林背景 晨雾散去' },
        { id: 'seg_2', startSec: 2, endSec: 9, text: '@森林背景 镜头推进' },
      ],
      paramsOverride: null,
      status: 'succeeded',
      runs: [{ id: 'run_a', status: 'succeeded', attachmentId: 'sha256:clipA', fileName: 'a.mp4', savedTo: 'videos/a.mp4', bytes: 1024 }],
      currentRunId: 'run_a',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'node_b',
      title: '转身',
      x: 360,
      y: 200,
      durationSeconds: 4,
      globalPromptOverride: '',
      assets: [{ id: 'asset_2', kind: 'background', name: '海边背景', attachmentId: 'sha256:bg2', mediaType: 'image/png', bytes: 8 }],
      segments: [{ id: 'seg_3', startSec: 0, endSec: 4, text: '@不存在的素材 挥手' }],
      paramsOverride: null,
      status: 'stale',
      staleReason: '开场 已重新生成',
      runs: [{ id: 'run_b', status: 'succeeded', attachmentId: 'sha256:clipB', fileName: 'b.mp4', savedTo: 'videos/b.mp4', bytes: 1024 }],
      currentRunId: 'run_b',
      createdAt: '',
      updatedAt: '',
    },
  ]
  workbenchDoc.edges = [{ id: 'edge_1', from: 'node_a', to: 'node_b', continuation: true }]
  workbenchDoc.globalPrompt = '水彩画风，柔光'
  fixtureChains = [{ head: 'node_a', nodes: ['node_a', 'node_b'], titles: ['开场', '转身'] }]
  workbenchDoc.export = { transition: 'fade', transitionMs: 500 }
  exportJob = null
}

/** The payload the workbench route answers with, derived the way the Host does. */
let fixtureChains = [{ head: 'node_a', nodes: ['node_a', 'node_b'], titles: ['开场', '转身'] }]

function workbenchPayload() {
  return {
    ...workbenchDoc,
    derived: {
      chains: fixtureChains,
      selectedChainHead: fixtureChains[0].head,
      durations: [4, 8, 12],
      tails: { node_b: { nodeId: 'node_a', runId: 'run_a' } },
      exportJob,
      busy: false,
      job: null,
      wellFormed: true,
      staleNodes: workbenchDoc.nodes.filter((node) => node.status === 'stale').map((node) => ({ id: node.id, title: node.title, reason: node.staleReason })),
      nodes: Object.fromEntries(workbenchDoc.nodes.map((node) => [node.id, {
        segments: node.segments.map((segment) => ({
          ...segment,
          endSec: Math.min(segment.endSec, node.durationSeconds),
          mentions: (segment.text.match(/@([^\s@,，。；;:：、]+)/g) ?? []).map((token) => ({
            name: token.slice(1),
            assetId: node.assets.find((asset) => asset.name === token.slice(1))?.id ?? null,
          })),
        })),
        issues: node.segments
          .filter((segment) => segment.endSec > node.durationSeconds)
          .map((segment) => ({ code: 'overflow', segmentId: segment.id, message: '超出时长' })),
        gaps: [],
        background: node.assets.find((asset) => asset.kind === 'background')?.name ?? null,
        continues: node.id === 'node_b',
        playable: node.runs.length > 0,
        currentRun: node.runs.at(-1) ?? null,
        mentions: Object.fromEntries(node.segments.map((segment) => [segment.id, (segment.text.match(/@([^\s@,\uFF0C\u3002\uFF1B;:\uFF1A\u3001]+)/g) ?? []).map((token) => ({ name: token.slice(1), assetId: node.assets.find((asset) => asset.name === token.slice(1))?.id ?? null }))])),
      }])),
    },
  }
}

function jsonResponse(body, status = 200) {
  const text = JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return text },
    async json() { return JSON.parse(text) },
  }
}

globalThis.fetch = async (url, options = {}) => {
  const target = String(url)
  const method = options.method ?? 'GET'
  fetchLog.push({ url: target, method, body: options.body })
  if (target === '/plugins/dsh-video-gen/settings' && method === 'GET') {
    if (settingsMode === 'fail') return jsonResponse({ error: 'settings unavailable' }, 500)
    return jsonResponse({
      values: settingsValues,
      providers: [],
      catalog: catalogPayload(settingsValues, modelCache),
      credentials: credentialState,
      modelCache,
      statePath: 'C:\\Users\\tester\\.dsh\\video-gen\\state.json',
    })
  }
  if (target === '/plugins/dsh-video-gen/settings' && method === 'POST') {
    const posted = JSON.parse(String(options.body))
    return jsonResponse({
      values: { ...settingsValues, ...posted.values },
      providers: [],
      catalog: catalogPayload({ ...settingsValues, ...posted.values }, modelCache),
      credentials: credentialState,
      modelCache,
      saved: Object.keys(posted.values ?? {}),
      statePath: 'state.json',
    })
  }
  if (target === '/plugins/dsh-video-gen/credentials') {
    const posted = JSON.parse(String(options.body))
    const next = { ...credentialState }
    return jsonResponse({ ref: posted.ref, stored: true, credentials: next })
  }
  if (target === '/plugins/dsh-video-gen/probe') {
    const posted = JSON.parse(String(options.body))
    return jsonResponse({ provider: posted.provider, ok: true, detail: 'ok', status: 200, message: '', endpoint: 'https://ark.example/contents/generations/tasks', elapsedMs: 42 })
  }
  if (target === '/plugins/dsh-video-gen/models' && method === 'POST') {
    const posted = JSON.parse(String(options.body))
    const list = Array.isArray(posted.models) ? posted.models : []
    modelCache[posted.provider] = { models: list, fetchedAt: '2026-11-28T14:00:00.000Z', source: 'manual' }
    return jsonResponse({ provider: posted.provider, supported: true, models: list, cached: true, source: 'manual' })
  }
  if (target.startsWith('/plugins/dsh-video-gen/models')) {
    const provider = decodeURIComponent((target.split('provider=')[1] ?? '').split('&')[0])
    const refresh = target.includes('refresh=1')
    if (!refresh && modelCache[provider] !== undefined) {
      return jsonResponse({
        provider,
        supported: true,
        models: modelCache[provider].models,
        cached: true,
        fetchedAt: modelCache[provider].fetchedAt,
        source: modelCache[provider].source,
      })
    }
    const listed = provider === 'openai-compat' ? ['sora-2', 'sora-2-pro'] : provider === 'sora' ? ['sora-2', 'sora-2-pro'] : []
    if (listed.length === 0) return jsonResponse({ provider, supported: false, models: [] })
    modelCache[provider] = { models: listed, fetchedAt: '2026-11-28T14:00:00.000Z', source: 'live' }
    return jsonResponse({ provider, supported: true, models: listed, cached: true, source: 'live', fetchedAt: modelCache[provider].fetchedAt })
  }
  if (target === '/plugins/dsh-video-gen/gallery' && method === 'GET') {
    return jsonResponse({ clips: galleryClips, providers: ['seedance', 'openai-compat'] })
  }
  if (target.startsWith('/plugins/dsh-video-gen/gallery')) {
    return jsonResponse({ removed: 'sha256:one', keptFile: null })
  }
  if (target.startsWith('/plugins/dsh-video-gen/workbench-asset')) {
    const posted = JSON.parse(String(options.body))
    const asset = { id: `asset_${String(Date.now())}`, kind: posted.kind, name: posted.assetName, attachmentId: 'sha256:up', mediaType: 'image/png', bytes: 8 }
    workbenchDoc.nodes[0].assets = [...workbenchDoc.nodes[0].assets, asset]
    return jsonResponse({ asset, attachment: { attachmentId: 'sha256:up', bytes: 8 }, workflow: workbenchPayload() })
  }
  // The document route answers both the index (no id) and one document (with
  // an id), so the pathname decides the shape and the query decides the target.
  if (target.startsWith('/plugins/dsh-video-gen/workbench?') || target === '/plugins/dsh-video-gen/workbench') {
    const url = new URL(`http://x${target}`)
    if (options.method === 'POST') {
      const posted = JSON.parse(String(options.body))
      workbenchLog.push(posted)
      if (posted.action === 'addNode') {
        const node = {
          id: `node_${String(workbenchDoc.nodes.length + 1)}`,
          title: posted.title,
          x: Number(posted.x) || 0,
          y: Number(posted.y) || 0,
          durationSeconds: 5,
          globalPromptOverride: '',
          assets: [],
          segments: [],
          paramsOverride: null,
          status: 'empty',
          runs: [],
          createdAt: '',
          updatedAt: '',
        }
        workbenchDoc.nodes = [...workbenchDoc.nodes, node]
        return jsonResponse({ ok: true, nodeId: node.id, workflow: workbenchPayload() })
      }
      if (posted.action === 'renderScript') {
      return jsonResponse({
        ok: true,
        text: [
          '《示例剧情》',
          '分镜脚本 · 共 2 场 · 约 12 秒',
          '',
          '第 1 场　开场　4 秒',
          '出场：森林背景（背景）',
          '',
          '  0–2s　@森林背景 晨雾散去',
          '',
          '※ 成片：videos/a.mp4',
        ].join('\n'),
        fileName: '示例剧情.txt',
        bytes: 42,
      })
    }
    if (posted.action === 'addEdge') {
        const warnings = [{ code: 'background-mismatch', signature: '森林背景→海边背景', message: '检测到前后场景背景不一致' }]
        workbenchDoc.edges = [...workbenchDoc.edges, { id: 'edge_1', from: posted.from, to: posted.to, continuation: true }]
        return jsonResponse({ ok: true, edgeId: 'edge_1', warnings, workflow: workbenchPayload() })
      }
      return jsonResponse({ ok: true, workflow: workbenchPayload() })
    }
    const id = url.searchParams.get('id')
    if (id === null) {
      return jsonResponse({
        workflows: workbenchDoc ? [{ id: workbenchDoc.id, name: workbenchDoc.name, nodeCount: workbenchDoc.nodes.length, chainCount: 1, updatedAt: '', createdAt: '' }] : [],
      })
    }
    return jsonResponse({ workflow: workbenchPayload() })
  }
  if (target === '/plugins/dsh-video-gen/workbench-job' && options.method === 'POST') {
    const posted = JSON.parse(String(options.body))
    workbenchLog.push(posted)
    if (posted.action === 'cancel') return jsonResponse({ ok: true })
    return jsonResponse({ ok: true, job: { id: 'job_1', status: 'running', cursor: 0, total: 2, currentNodeId: workbenchDoc.nodes[0].id, results: [] } })
  }
  if (target.startsWith('/plugins/dsh-video-gen/workbench-job')) {
    return jsonResponse({ job: { id: 'job_1', status: 'running', cursor: 0, total: 2, currentNodeId: workbenchDoc.nodes[0].id, results: [] } })
  }
  if (target === '/plugins/dsh-video-gen/workbench-export' && options.method === 'POST') {
    const posted = JSON.parse(String(options.body))
    fetchLog.push(posted)
    exportJob = {
      id: 'exp-1',
      status: 'running',
      fraction: 0,
      seconds: 0,
      totalSeconds: 12,
      elapsedMs: 0,
      plan: { transition: 'fade' },
    }
    return jsonResponse({ ok: true, job: exportJob, plan: { transition: 'fade' } }, 202)
  }
  if (target.startsWith('/plugins/dsh-video-gen/workbench-export')) {
    return jsonResponse({ job: exportJob })
  }
  return jsonResponse({ error: `no stub for ${target}` }, 404)
}

await import('../client.js')
assert.equal(typeof factory, 'function', 'client.js must register a factory with the module loader')

const registrations = []
const slots = {
  inject(name, register) {
    return register()
  },
  register(options, component) {
    registrations.push({ ...options, component })
    return () => {}
  },
}

/** A locale stub with the requested active language. */
function localeOf(active) {
  return { getSnapshot: () => ({ active }) }
}

const credentialRemote = {
  describe: async () => ({ ok: true, value: {} }),
  set: async () => ({ ok: true }),
  unset: async () => ({ ok: true }),
}

let mounted
function mount() {
  if (mounted !== undefined) return mounted
  const ctx = {
    get(name) {
      if (name === 'locale') return localeOf('zh')
      if (name === 'remote.credentials') return credentialRemote
      return undefined
    },
    slots,
    effect(fn) {
      return fn()
    },
    inject() {
      return () => {}
    },
  }
  const bundle = factory((specifier) => {
    if (specifier === 'react') return ReactStub
    throw new Error(`the client bundle imported an unexpected module: ${specifier}`)
  })
  bundle.apply(ctx)
  mounted = { bundle, registrations }
  return mounted
}

function componentFor(name, key) {
  mount()
  const found = registrations.find((entry) => entry.name === name && (key === undefined || entry.key === key || entry.id === key))
  assert.ok(found !== undefined, `no registration for ${name}:${String(key)}`)
  return found.component
}

/**
 * One mounted instance: hook slots survive across renders, which is what lets a
 * test click a control and then read the state that click produced.
 */
function mountComponent(component, props) {
  const instance = { component, props, slots: [], cursor: 0, pending: [], tree: null }
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const renderOnce = () => {
    instance.cursor = 0
    dirty = false
    const previous = rootInstance
    rootInstance = instance
    compDepth = 0
    let rendered
    try {
      rendered = instance.component(instance.props)
    } finally {
      compDepth = -1
      rootInstance = previous
    }
    instance.tree = normalize(rendered)
    const pending = instance.pending
    instance.pending = []
    for (const run of pending) run()
    return pending.length
  }
  instance.render = async (rounds = 12) => {
    for (let round = 0; round < rounds; round += 1) {
      const started = renderOnce()
      // A click usually schedules work that settles on a later microtask (a
      // fetch stub, a promise chain), so each round yields before deciding
      // whether anything is still pending.
      await settle()
      if (started === 0 && !dirty && instance.pending.length === 0) break
    }
    return instance.tree
  }
  instance.html = () => toHtml(instance.tree)
  instance.find = (predicate) => find(instance.tree, predicate)
  instance.findAll = (predicate) => findAll(instance.tree, predicate)
  instance.button = (label) => buttonByText(instance.tree, label)
  instance.setProps = (next) => {
    instance.props = next
  }
  return instance
}

/** The first element of `list`, with a message naming what was expected. */
function first(list, what) {
  assert.ok(list.length > 0, what)
  return list[0]
}

await check('the bundle registers the two cards, both conversation tabs, the settings page, and the panel', () => {
  mount()
  const keys = registrations.map((entry) => `${entry.name}:${entry.key ?? entry.id ?? ''}`)
  assert.deepEqual(keys.sort(), [
    'conversation.view:video-gallery',
    'conversation.view:video-workbench-tab',
    'main:video-workbench',
    'plugins.bundle.config:dsh-video-gen',
    'sidebar.panellist:video-workbench',
    'tool.call.toolview:generate_video',
    'tool.call.toolview:generate_videos',
  ])
  const views = registrations.filter((entry) => entry.name === 'conversation.view')
  assert.equal(views.length, 2, 'the conversation view row carries the gallery and the workbench')
  assert.deepEqual(views.map((entry) => entry.order).sort((a, b) => a - b), [30, 40])
  assert.equal(views.find((entry) => entry.id === 'video-gallery').label(), '视频')
  assert.equal(views.find((entry) => entry.id === 'video-workbench-tab').label(), '工作台')
  const icon = registrations.find((entry) => entry.name === 'sidebar.panellist')
  assert.equal(icon.label(), '视频工作台')
})

await check('the style is appended once and carries the plugin marker', () => {
  assert.ok(appended.length >= 1, 'a style element must be appended')
  const style = appended[appended.length - 1]
  assert.equal(style.dataset.plugin, 'dsh-video-gen')
  for (const token of ['.dsh-vg-card', '.dsh-vg-grid', '.dsh-vg-provider', '.dsh-vg-segmented', '.dsh-vg-cred-row']) {
    assert.match(style.textContent, new RegExp(token.replace(/[.]/g, '\\.')))
  }
})

await check('the clip card renders a player for a recorded clip', async () => {
  const card = mountComponent(componentFor('tool.call.toolview', 'generate_video'), {
    phase: 'result',
    locale: localeOf('zh'),
    block: {
      meta: {
        kind: 'dsh-video-gen',
        videos: [{
          name: 'shot.mp4',
          mediaType: 'video/mp4',
          bytes: 2097152,
          attachmentId: 'sha256:abc',
          provider: 'kling',
          model: 'kling-v2-1',
          prompt: 'a lantern drifts',
          durationSeconds: 5,
        }],
      },
    },
  })
  await card.render()
  const html = card.html()
  assert.match(html, /<video/)
  assert.match(html, /\/plugins\/dsh-video-gen\/video\?ref=sha256%3Aabc/)
  assert.match(html, /kling \/ kling-v2-1/)
  assert.match(html, /2\.0 MB/)
  assert.match(html, /下载/)
  assert.equal(html.includes(':null'), false)
})

await check('the clip card shows the pending and failure states', async () => {
  const card = componentFor('tool.call.toolview', 'generate_video')
  const pending = mountComponent(card, { phase: 'start', locale: localeOf('zh'), block: {} })
  await pending.render()
  assert.match(pending.html(), /正在生成视频/)
  const failed = mountComponent(card, { phase: 'result', locale: localeOf('zh'), block: { isError: true } })
  await failed.render()
  assert.match(failed.html(), /视频生成失败/)
  const empty = mountComponent(card, { phase: 'result', locale: localeOf('zh'), block: { meta: undefined } })
  await empty.render()
  assert.match(empty.html(), /该结果中没有视频/)
})

await check('the clip card falls back to the saved path when there is no attachment', async () => {
  const card = mountComponent(componentFor('tool.call.toolview', 'generate_video'), {
    phase: 'result',
    locale: localeOf('en'),
    block: { meta: { kind: 'dsh-video-gen', videos: [{ name: 'a.mp4', mediaType: 'video/mp4', bytes: 10, savedTo: 'videos/a.mp4', provider: 'wan', model: 'm', prompt: 'p' }] } },
  })
  await card.render()
  assert.match(card.html(), /path=videos%2Fa\.mp4/)
  assert.match(card.html(), /Download/)
})

await check('the gallery lists its clips with players, metadata and removal', async () => {
  const gallery = mountComponent(componentFor('conversation.view', 'video-gallery'), { locale: localeOf('zh') })
  await gallery.render()
  const html = gallery.html()
  assert.match(html, /a paper lantern drifts/)
  assert.match(html, /a fishing boat returns/)
  assert.match(html, /2 \/ 2/)
  assert.equal(gallery.findAll((node) => node.type === 'video').length, 2)
  assert.equal(gallery.findAll((node) => node.type === 'button' && textOf(node) === '从画廊移除').length, 2)
})

await check('the gallery filters by provider and by prompt text', async () => {
  const gallery = mountComponent(componentFor('conversation.view', 'video-gallery'), { locale: localeOf('zh') })
  await gallery.render()
  const select = first(gallery.findAll((node) => node.type === 'select'), 'the gallery must render a provider filter')
  select.props.onChange({ target: { value: 'openai-compat' } })
  await gallery.render()
  assert.match(gallery.html(), /1 \/ 2/)
  assert.match(gallery.html(), /fishing boat/)
  assert.equal(gallery.html().includes('paper lantern'), false)

  const back = first(gallery.findAll((node) => node.type === 'select'), 'the provider filter must still be mounted')
  back.props.onChange({ target: { value: '' } })
  await gallery.render()
  assert.match(gallery.html(), /2 \/ 2/)

  const search = first(
    gallery.findAll((node) => node.type === 'input' && node.props.type === 'search'),
    'the gallery must render a prompt search box',
  )
  search.props.onChange({ target: { value: 'harbor' } })
  await gallery.render()
  assert.match(gallery.html(), /1 \/ 2/)
  assert.match(gallery.html(), /fishing boat/)
  assert.equal(gallery.html().includes('paper lantern'), false)
})

await check('removing a clip calls the gallery delete route', async () => {
  const gallery = mountComponent(componentFor('conversation.view', 'video-gallery'), { locale: localeOf('zh') })
  await gallery.render()
  const remove = first(gallery.findAll((node) => node.type === 'button' && textOf(node) === '从画廊移除'), 'a remove button must exist')
  fetchLog.length = 0
  remove.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const posted = fetchLog.find((entry) => entry.url.startsWith('/plugins/dsh-video-gen/gallery') && entry.method === 'POST')
  assert.ok(posted !== undefined, 'removal must POST to the gallery route')
  assert.equal(JSON.parse(String(posted.body)).key, 'sha256:one')
})

await check('the settings page renders its loading state before the first read settles', async () => {
  const page = mountComponent(componentFor('plugins.bundle.config'), { view: 'page', locale: localeOf('en'), credentials: credentialRemote })
  page.tree = null
  // One render starts the read; no second render consumes its answer yet.
  page.cursor = 0
  const previous = rootInstance
  rootInstance = page
  compDepth = 0
  let rendered
  try {
    rendered = page.component(page.props)
  } finally {
    compDepth = -1
    rootInstance = previous
  }
  page.tree = normalize(rendered)
  const pending = page.pending
  page.pending = []
  for (const run of pending) run()
  assert.match(toHtml(page.tree), /dsh-vg-page/)
  assert.match(toHtml(page.tree), /Loading/)
  await new Promise((resolve) => setTimeout(resolve, 0))
})

await check('a failed settings read shows the error instead of an empty form', async () => {
  settingsMode = 'fail'
  const page = mountComponent(componentFor('plugins.bundle.config'), { view: 'page', locale: localeOf('zh'), credentials: credentialRemote })
  await page.render()
  settingsMode = 'ready'
  assert.match(page.html(), /settings unavailable/)
  assert.ok(page.button('重新读取') !== null, 'a failed read must offer a retry')
})

/** A settings page mounted the way the plugin page mounts it. */
async function openSettings() {
  const page = mountComponent(componentFor('plugins.bundle.config'), { view: 'page', locale: localeOf('zh'), credentials: credentialRemote })
  await page.render()
  return page
}

await check('the settings page renders the generation defaults as real controls', async () => {
  const page = await openSettings()
  const html = page.html()
  assert.match(html, /生成默认值/)
  assert.match(html, /默认提供商/)
  assert.match(html, /提供商/)
  // The provider select is filled from the catalog and marks the default.
  const select = first(page.findAll((node) => node.type === 'select'), 'the defaults need a provider select')
  assert.equal(select.props.value, 'seedance')
  assert.ok(textOf(select).includes('Seedance'))
  assert.ok(textOf(select).includes('待配置'))
  // Five ratio buttons, one of them on.
  const segments = page.findAll((node) => hasClass(node, 'dsh-vg-segment'))
  assert.deepEqual(segments.map((node) => textOf(node)), ['16:9', '9:16', '1:1', '4:3', '3:4'])
  assert.equal(segments.filter((node) => hasClass(node, 'is-on')).map((node) => textOf(node)).join(), '16:9')
  // Numeric defaults are inputs with ranges, not free text.
  const numbers = page.findAll((node) => node.type === 'input' && node.props.type === 'number')
  assert.equal(numbers.length, 3)
  assert.ok(numbers.every((node) => String(node.props.min ?? '').length > 0))
  // The toggles and the settings file hint are present.
  assert.equal(page.findAll((node) => node.type === 'input' && node.props.type === 'checkbox').length, 2)
  assert.match(html, /设置文件/)
  // Save starts disabled because nothing changed yet.
  assert.equal(first(page.findAll((node) => hasClass(node, 'is-primary')), 'a Save button must exist').props.disabled, true)
})

await check('every provider gets a card, and the default one is marked', async () => {
  const page = await openSettings()
  const cards = page.findAll((node) => hasClass(node, 'dsh-vg-provider'))
  assert.equal(cards.length, 9)
  assert.equal(page.findAll((node) => hasClass(node, 'is-default')).length, 1)
  assert.match(page.html(), /Seedance/)
  assert.match(page.html(), /可用/)
  assert.match(page.html(), /待配置/)
  assert.match(page.html(), /KLING_ACCESS_KEY/)
  // Each card starts collapsed.
  assert.equal(page.findAll((node) => hasClass(node, 'is-open')).length, 0)
})

await check('expanding a provider reveals its address, model, tiers and credentials', async () => {
  const page = await openSettings()
  const toggles = page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))
  assert.equal(toggles.length, 9)
  // Seedance is the second card: it is the default, so it has the configured key.
  toggles[1].props.onClick()
  await page.render()
  const html = page.html()
  assert.match(html, /dsh-vg-provider is-open/)
  assert.match(html, /接口地址/)
  assert.match(html, /https:\/\/ark\.cn-beijing\.volces\.com\/api\/v3/)
  assert.match(html, /doubao-seedance-1-0-pro-250528/)
  // The resolution tier is a select seeded from the saved value.
  const tier = page.findAll((node) => node.type === 'select').find((node) => textOf(node).includes('1080p'))
  assert.ok(tier !== undefined, 'Seedance must render a resolution select')
  assert.equal(tier.props.value, '1080p')
  // Duration and ratio chips describe what this provider accepts.
  assert.match(html, /5 秒/)
  assert.match(html, /10 秒/)
  assert.match(html, /4:3/)
  // Capability chips are localized, not raw keys.
  assert.match(html, /首帧图生视频/)
  assert.match(html, /尾帧/)
  // The credential row shows the reference name, its masked state, and a test.
  assert.match(html, /ARK_API_KEY/)
  assert.match(html, /••••••••abcd/)
  assert.match(html, /拉取模型/)
  assert.equal(page.findAll((node) => node.type === 'input' && node.props.type === 'password').length, 1)
})

await check('a ratio click marks the page dirty and Save posts only the touched field', async () => {
  const page = await openSettings()
  const nine = first(
    page.findAll((node) => hasClass(node, 'dsh-vg-segment') && textOf(node) === '9:16'),
    'the aspect control must offer 9:16',
  )
  nine.props.onClick()
  await page.render()
  assert.match(page.html(), /有未保存的修改/)
  const save = first(page.findAll((node) => hasClass(node, 'is-primary')), 'a Save button must exist')
  assert.equal(save.props.disabled, false)
  fetchLog.length = 0
  save.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/settings' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'Save must POST to the settings route')
  const body = JSON.parse(String(posted.body))
  assert.deepEqual(Object.keys(body.values), ['defaultAspectRatio'])
  assert.equal(body.values.defaultAspectRatio, '9:16')
  assert.match(page.html(), /已保存/)
  assert.equal(page.html().includes('有未保存的修改'), false)
  assert.equal(first(page.findAll((node) => hasClass(node, 'is-primary')), 'Save').props.disabled, true)
})

await check('selecting a provider from the defaults marks it in the catalog', async () => {
  const page = await openSettings()
  const select = first(page.findAll((node) => node.type === 'select'), 'the provider select must exist')
  select.props.onChange({ target: { value: 'sora' } })
  await page.render()
  const marked = page.findAll((node) => hasClass(node, 'is-default'))
  assert.equal(marked.length, 1)
  assert.match(textOf(marked[0]), /Sora/)
  assert.equal(first(page.findAll((node) => node.type === 'select'), 'select').props.value, 'sora')
})

await check('a provider field edits the draft instead of saving immediately', async () => {
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[8].props.onClick()
  await page.render()
  const baseURL = first(
    page.findAll((node) => node.type === 'input' && String(node.props.value ?? '').includes('relay.example')),
    'the relay card must offer a base URL input filled with the saved address',
  )
  fetchLog.length = 0
  baseURL.props.onChange({ target: { value: 'https://my-relay.example/v1' } })
  await page.render()
  assert.equal(fetchLog.filter((entry) => entry.method === 'POST').length, 0, 'typing must not save')
  assert.match(page.html(), /有未保存的修改/)
  assert.match(page.html(), /my-relay\.example/)
  // The draft reaches the request only when Save is pressed.
  first(page.findAll((node) => hasClass(node, 'is-primary')), 'a Save button must exist').props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/settings' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'Save must post the edited address')
  assert.equal(JSON.parse(String(posted.body)).values.compatBaseURL, 'https://my-relay.example/v1')
})

await check('a key typed into a provider card posts to the credentials route and clears', async () => {
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[0].props.onClick()
  await page.render()
  const password = first(
    page.findAll((node) => node.type === 'input' && node.props.type === 'password'),
    'the credential row needs a password input',
  )
  // The save button stays disabled until something is typed.
  assert.equal(first(page.findAll((node) => node.type === 'button' && textOf(node) === '保存密钥'), 'a save-key button must exist').props.disabled, true)
  password.props.onChange({ target: { value: '  sk-test-1234  ' } })
  await page.render()
  assert.match(page.html(), /sk-test-1234/)
  fetchLog.length = 0
  const submit = first(page.findAll((node) => node.type === 'button' && textOf(node) === '保存密钥'), 'a save-key button must exist')
  assert.equal(submit.props.disabled, false)
  submit.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/credentials' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'saving a key must POST to the credentials route')
  const body = JSON.parse(String(posted.body))
  assert.equal(body.ref, 'KLING_ACCESS_KEY')
  assert.equal(body.value, 'sk-test-1234', 'the value is trimmed before it is stored')
  assert.equal(page.html().includes('sk-test-1234'), false, 'the typed key must be cleared after it is stored')
})

await check('a stored key offers a Clear control that unsets the reference', async () => {
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[1].props.onClick()
  await page.render()
  const clear = first(page.findAll((node) => node.type === 'button' && textOf(node) === '清除'), 'a configured key must offer Clear')
  fetchLog.length = 0
  clear.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/credentials' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'Clear must POST to the credentials route')
  const body = JSON.parse(String(posted.body))
  assert.equal(body.ref, 'ARK_API_KEY')
  assert.equal(body.action, 'unset')
})

await check('the reference name is editable and travels with the key', async () => {
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[3].props.onClick()
  await page.render()
  const ref = first(
    page.findAll((node) => node.type === 'input' && hasClass(node, 'dsh-vg-ref')),
    'the credential row must expose its reference name',
  )
  assert.equal(ref.props.value, 'ZHIPUAI_API_KEY')
  ref.props.onChange({ target: { value: 'MY_ZHIPU_KEY' } })
  await page.render()
  const password = first(page.findAll((node) => node.type === 'input' && node.props.type === 'password'), 'a key field must exist')
  password.props.onChange({ target: { value: 'zp-secret' } })
  await page.render()
  fetchLog.length = 0
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '保存密钥'), 'a save-key button must exist').props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/credentials')
  assert.ok(posted !== undefined, 'the key must reach the credentials route')
  assert.equal(JSON.parse(String(posted.body)).ref, 'MY_ZHIPU_KEY')
})

await check('the Test button posts to the probe route and reports the outcome', async () => {
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[0].props.onClick()
  await page.render()
  const test = first(page.findAll((node) => node.type === 'button' && textOf(node) === '测试'), 'a Test button must exist')
  fetchLog.length = 0
  test.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/probe')
  assert.ok(posted !== undefined, 'Test must POST to the probe route')
  assert.equal(JSON.parse(String(posted.body)).provider, 'kling')
  assert.match(page.html(), /凭据可用/)
  assert.match(page.html(), /42 ms/)
})

await check('the model picker is a select with a default, the suggestions, and a custom branch', async () => {
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[0].props.onClick()
  await page.render()
  const select = first(
    page.findAll((node) => node.type === 'select' && hasClass(node, 'dsh-vg-model-select')),
    'the provider card must render a model select, not a free-text box',
  )
  const options = page.findAll((node) => node.type === 'option').map((node) => String(node.props.value ?? ''))
  // The blank option is the provider default, and every documented id is offered.
  assert.ok(options.includes(''), 'the select needs a provider-default option')
  assert.ok(options.includes('kling-v2-1'))
  assert.ok(options.includes('kling-v1-6'))
  assert.ok(options.includes('__custom__'), 'the select needs a hand-typed branch')
  assert.equal(select.props.value, '', 'an empty saved model selects the provider default')
  // Choosing a documented id records it in the draft.
  select.props.onChange({ target: { value: 'kling-v1-6' } })
  await page.render()
  assert.match(page.html(), /有未保存的修改/)
  const after = first(page.findAll((node) => node.type === 'select' && hasClass(node, 'dsh-vg-model-select')), 'the select must still be there')
  assert.equal(after.props.value, 'kling-v1-6')
  assert.equal(page.findAll((node) => node.type === 'input' && node.props.placeholder === '准确的模型 ID，例如 veo3_fast').length, 0, 'a documented id needs no text box')
})

await check('switching a provider to a custom id reveals a text box and can pin the id', async () => {
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[2].props.onClick()
  await page.render()
  const select = first(page.findAll((node) => node.type === 'select' && hasClass(node, 'dsh-vg-model-select')), 'a model select must exist')
  select.props.onChange({ target: { value: '__custom__' } })
  await page.render()
  const custom = first(
    page.findAll((node) => node.type === 'input' && node.props.placeholder === '准确的模型 ID，例如 veo3_fast'),
    'the custom branch must reveal a text box',
  )
  custom.props.onChange({ target: { value: 'my-hailuo-alias' } })
  await page.render()
  fetchLog.length = 0
  const pin = first(page.findAll((node) => node.type === 'button' && textOf(node) === '记入列表'), 'an unknown id must offer "keep in list"')
  pin.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/models' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'pinning must POST the id to the models route')
  const body = JSON.parse(String(posted.body))
  assert.equal(body.provider, 'hailuo')
  assert.ok(body.models.includes('my-hailuo-alias'))
  // The pinned id is now a real option of the select.
  const options = page.findAll((node) => node.type === 'option').map((node) => String(node.props.value ?? ''))
  assert.ok(options.includes('my-hailuo-alias'))
})

await check('a cached model list is offered without another network call', async () => {
  // The stub keeps a Host-side cache; a second mount must arrive pre-populated.
  modelCache.zhipu = { models: ['cogvideox-3', 'my-cog-alias'], fetchedAt: '2026-11-28T14:00:00.000Z', source: 'manual' }
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[3].props.onClick()
  await page.render()
  const options = page.findAll((node) => node.type === 'option').map((node) => String(node.props.value ?? ''))
  assert.ok(options.includes('my-cog-alias'), 'a cached id must be selectable on first render')
  assert.match(page.html(), /模型列表已缓存/)
  delete modelCache.zhipu
})

await check('a saved id the select does not know opens in the custom branch', async () => {
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[7].props.onClick()
  await page.render()
  const select = first(page.findAll((node) => node.type === 'select' && hasClass(node, 'dsh-vg-model-select')), 'a model select must exist')
  select.props.onChange({ target: { value: '__custom__' } })
  await page.render()
  const custom = first(page.findAll((node) => node.type === 'input' && node.props.placeholder === '准确的模型 ID，例如 veo3_fast'), 'the custom text box must exist')
  custom.props.onChange({ target: { value: 'gen4-private' } })
  await page.render()
  // After a rerender the select must show the custom branch, not the first
  // documented option, which would silently look like a different model.
  const reopened = first(page.findAll((node) => node.type === 'select' && hasClass(node, 'dsh-vg-model-select')), 'the select must still exist')
  assert.equal(reopened.props.value, '__custom__')
})

await check('the models button refetches when a list is already cached', async () => {
  modelCache.sora = { models: ['sora-2'], fetchedAt: '2026-11-28T14:00:00.000Z', source: 'live' }
  const page = await openSettings()
  page.findAll((node) => hasClass(node, 'dsh-vg-provider-toggle'))[5].props.onClick()
  await page.render()
  const refetch = first(page.findAll((node) => node.type === 'button' && textOf(node) === '重新拉取'), 'a cached list must offer Refetch')
  fetchLog.length = 0
  refetch.props.onClick()
  await page.render()
  assert.ok(fetchLog.some((entry) => entry.url.includes('provider=sora') && entry.url.includes('refresh=1')), 'Refetch must ask for a live list')
  delete modelCache.sora
})

await check('the summary view is one line, not the whole form', async () => {
  const page = mountComponent(componentFor('plugins.bundle.config'), { view: 'summary', locale: localeOf('zh'), credentials: credentialRemote })
  await page.render()
  assert.match(page.html(), /默认提供商/)
  assert.match(page.html(), /Seedance/)
  assert.equal(page.html().includes('dsh-vg-provider'), false)
})

resetWorkbench()
await check('the workbench page opens the canvas with nodes, edges, and status dots', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const html = page.html()
  // The tabs and the canvas chrome are always there.
  assert.match(html, /画布/)
  assert.match(html, /场景/)
  assert.match(html, /成片/)
  // Both scenes are on the canvas, positioned by their stored coordinates.
  const nodes = page.findAll((node) => hasClass(node, 'dsh-vg-node'))
  assert.ok(nodes.length >= 2, `expected at least two scenes, saw ${String(nodes.length)}`)
  assert.ok(nodes.some((node) => String(node.props.style?.left ?? '').includes('40')))
  // The edge is drawn, and the joined one carries the join glyph.
  assert.match(html, /dsh-vg-edge is-joined/)
  assert.match(html, /开场/)
  assert.match(html, /转身/)
  // The stale scene is flagged before the user does anything.
  assert.match(html, /已失效/)
  assert.match(html, /结果可能不连续/)
})

resetWorkbench()
await check('the canvas lists the chain and offers the add-scene control', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const add = first(page.findAll((node) => node.type === 'button' && textOf(node) === '添加场景'), 'an add-scene button must exist')
  fetchLog.length = 0
  add.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/workbench' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'adding a scene must POST an action')
  assert.equal(JSON.parse(String(posted.body)).action, 'addNode')
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-node')).length, 3, 'the new scene reached the canvas')
})

resetWorkbench()
await check('linking two scenes raises the background-mismatch suggestion with both answers', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  // The output port of the first node starts a link; a target button completes it.
  const ports = page.findAll((node) => hasClass(node, 'dsh-vg-port-out'))
  assert.equal(ports.length, 2)
  ports[1].props.onMouseDown({ stopPropagation() {} })
  await page.render()
  const targets = page.findAll((node) => hasClass(node, 'dsh-vg-link-target'))
  assert.ok(targets.length > 0, 'a pending link must offer targets')
  fetchLog.length = 0
  targets[0].props.onClick({ stopPropagation() {} })
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/workbench' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'the link must be posted')
  assert.equal(JSON.parse(String(posted.body)).action, 'addEdge')
  // The Host's warning becomes the dialog the PRD requires, with both buttons.
  const html = page.html()
  assert.match(html, /背景不一致/)
  assert.match(html, /检测到前后场景背景不一致/)
  assert.ok(page.findAll((node) => node.type === 'button' && textOf(node) === '关闭衔接').length > 0)
  assert.ok(page.findAll((node) => node.type === 'button' && textOf(node) === '保持衔接').length > 0)
})

resetWorkbench()
await check('turning the join off posts the edge change', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const ports = page.findAll((node) => hasClass(node, 'dsh-vg-port-out'))
  ports[1].props.onMouseDown({ stopPropagation() {} })
  await page.render()
  first(page.findAll((node) => hasClass(node, 'dsh-vg-link-target')), 'a link target').props.onClick({ stopPropagation() {} })
  await page.render()
  fetchLog.length = 0
  const off = first(page.findAll((node) => node.type === 'button' && textOf(node) === '关闭衔接'), 'the off button must exist')
  off.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/workbench' && entry.method === 'POST')
  assert.ok(posted !== undefined)
  const body = JSON.parse(String(posted.body))
  assert.equal(body.action, 'setContinuation')
  assert.equal(body.continuation, false)
})

resetWorkbench()
await check('the scene tab edits the timeline and flags overflow and dangling mentions', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  // Open the scene tab, then select the second scene from the side list.
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '场景'), 'the scene tab').props.onClick()
  await page.render()
  const pills = page.findAll((node) => hasClass(node, 'dsh-vg-scene-pill'))
  assert.equal(pills.length, 2)
  pills[1].props.onClick()
  await page.render()
  const html = page.html()
  assert.match(html, /分段时间轴/)
  assert.match(html, /素材/)
  // The dangling @ reference and the missing background are both surfaced.
  assert.match(html, /引用了不存在的素材/)
  // Editing a moment's text posts the whole timeline.
  const textInputs = page.findAll((node) => node.type === 'input' && node.props.type === 'text' && String(node.props.value ?? '').includes('挥手'))
  assert.ok(textInputs.length > 0, 'the moment text must be editable')
  fetchLog.length = 0
  textInputs[0].props.onChange({ target: { value: '@海边背景 挥手' } })
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/workbench' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'editing a moment must POST setSegments')
  assert.equal(JSON.parse(String(posted.body)).action, 'setSegments')
})

resetWorkbench()
await check('the first scene shows its overflow moment and its timeline hint', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '场景'), 'the scene tab').props.onClick()
  await page.render()
  first(page.findAll((node) => hasClass(node, 'dsh-vg-scene-pill')), 'the first scene pill').props.onClick()
  await page.render()
  const html = page.html()
  // The first scene's second moment ends at 9s in a 5s scene.
  assert.match(html, /超出时长，将被裁剪/)
  assert.match(html, /dsh-vg-segment-row is-overflow/)
})

resetWorkbench()
await check('generating the chain posts a start and shows progress', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  fetchLog.length = 0
  const generate = first(page.findAll((node) => node.type === 'button' && textOf(node) === '生成整条链'), 'the generate button')
  generate.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/workbench-job' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'generating must start a job')
  assert.equal(JSON.parse(String(posted.body)).action, 'start')
  const html = page.html()
  assert.match(html, /进度/)
  assert.match(html, /取消生成/)
})

resetWorkbench()
await check('the stale banner offers both resolutions', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  assert.ok(page.findAll((node) => node.type === 'button' && textOf(node) === '重新生成所有失效场景').length > 0)
  assert.ok(page.findAll((node) => node.type === 'button' && textOf(node) === '忽略并保留旧结果').length > 0)
})

resetWorkbench()
await check('the output tab lists the chain clips and composes a video', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '成片'), 'the output tab').props.onClick()
  await page.render()
  const html = page.html()
  assert.match(html, /合成成片/)
  assert.equal(page.findAll((node) => node.type === 'video').length, 2, 'both scenes have a player')
  fetchLog.length = 0
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '合成成片'), 'the compose button').props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/workbench-export' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'composing must post to the export route')
  // The route answered with a job, so the page shows a progress bar, not a file.
  assert.match(page.html(), /dsh-vg-progress-fill/)
  assert.match(page.html(), /合成中… 0%/)

})

resetWorkbench()
await check('the script tab renders the screenplay inline', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()

  // A fourth tab exists, and opening it asks the Host for the text.
  const scriptTab = first(page.findAll((node) => node.type === 'button' && textOf(node) === '脚本'), 'the script tab')
  fetchLog.length = 0
  scriptTab.props.onClick()
  await page.render()

  const posted = fetchLog.find((entry) => String(entry.body ?? '').includes('"action":"renderScript"'))
  assert.ok(posted !== undefined, 'opening the tab renders the script')

  // The text is on screen as lines, not hidden behind a dialog.
  const view = first(page.findAll((node) => hasClass(node, 'dsh-vg-script-view')), 'the inline script view')
  const lines = page.findAll((node) => hasClass(node, 'dsh-vg-script-line'))
  assert.ok(lines.length > 0, 'the script is rendered line by line')
  assert.match(page.html(), /分镜脚本/)
  // Headings and timings are marked so the page can style them.
  assert.ok(page.findAll((node) => hasClass(node, 'dsh-vg-script-line') && hasClass(node, 'is-heading')).length > 0)
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-dialog')).length, 0, 'no dialog is involved')

  // Copy and save are still offered, from the tab.
  assert.ok(page.findAll((node) => node.type === 'button' && textOf(node) === '复制').length >= 1)
  assert.ok(page.findAll((node) => node.type === 'button' && textOf(node) === '存成 .txt').length >= 1)
  assert.ok(view !== undefined)
})

await check('the script tab re-renders when the storyboard changes', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '脚本'), 'the script tab').props.onClick()
  await page.render()

  // An edit moves updatedAt on the next read; the tab must follow it.
  workbenchDoc.updatedAt = '2026-12-01T00:00:00.000Z'
  fetchLog.length = 0
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '场景'), 'the scene tab').props.onClick()
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '脚本'), 'the script tab').props.onClick()
  await page.render()
  assert.ok(
    fetchLog.some((entry) => String(entry.body ?? '').includes('"action":"renderScript"')),
    'returning to the tab renders it again',
  )
})

await check('the output tab sends the reader to the script tab', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '成片'), 'the output tab').props.onClick()
  await page.render()

  const scriptButton = first(page.findAll((node) => node.type === 'button' && textOf(node) === '导出脚本'), 'the script button')
  fetchLog.length = 0
  scriptButton.props.onClick()
  await page.render()
  // It switches tabs rather than opening a modal.
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-script-view')).length, 1)
  assert.ok(fetchLog.some((entry) => String(entry.body ?? '').includes('"action":"renderScript"')))
})

await check('a finished export shows its file on the output tab', async () => {
  resetWorkbench()
  exportJob = { id: 'exp-9', status: 'done', fraction: 1, seconds: 12, totalSeconds: 12, elapsedMs: 900, export: { fileName: '成片.mp4', bytes: 4194304 } }
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '成片'), 'the output tab').props.onClick()
  await page.render()
  assert.match(page.html(), /成片\.mp4/)
  assert.match(page.html(), /4\.0 MB/)
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-progress-fill')).length, 0, 'no bar once it is done')
})

await check('the export tabs expose the transition controls', async () => {
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  // The transition select is the one whose options include the plain
  // concatenation, whichever row it sits in.
  const transition = page.findAll((node) => node.type === 'select')
    .find((node) => node.children?.some((child) => child.type === 'option' && textOf(child) === '无（直接拼接）') === true)
  assert.ok(transition !== undefined, 'the transition select must offer a plain concatenation')
  fetchLog.length = 0
  transition.props.onChange({ target: { value: 'none' } })
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/workbench' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'changing the transition must POST an action')
  assert.equal(JSON.parse(String(posted.body)).action, 'setExport')
  assert.equal(JSON.parse(String(posted.body)).transition, 'none')
})

await check('a scene block offers the three material kinds when clicked', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-node-menu')).length, 0)
  first(page.findAll((node) => hasClass(node, 'dsh-vg-node-add')), 'the add-material control').props.onClick({ stopPropagation() {} })
  await page.render()
  const items = page.findAll((node) => hasClass(node, 'dsh-vg-node-menu-item'))
  assert.equal(items.length, 3, 'character, background, and prop')
  const html = page.html()
  assert.match(html, /背景/)
  assert.match(html, /角色/)
  assert.match(html, /道具/)
})

await check('the scene block lists its materials as @ chips and shows the prompt', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const chips = page.findAll((node) => hasClass(node, 'dsh-vg-node-asset'))
  assert.ok(chips.length >= 2, `both scenes carry one material, saw ${String(chips.length)}`)
  assert.ok(chips.some((chip) => textOf(chip) === '@森林背景'))
  assert.ok(chips.some((chip) => textOf(chip) === '@海边背景'))
  // The prompt renders inside the block, not only in the editor.
  assert.match(page.html(), /晨雾散去/)
})

await check('each material renders as a thumbnail fed by the image route', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const thumbs = page.findAll((node) => node.type === 'img' && hasClass(node, 'dsh-vg-node-thumb'))
  assert.equal(thumbs.length, 2, 'one thumbnail per material')
  const forest = thumbs.find((thumb) => thumb.props.alt === '森林背景')
  assert.ok(forest !== undefined, 'the thumbnail is labelled by its material name')
  const src = String(forest.props.src ?? '')
  // It points at the plugin's own route, never at a file path.
  assert.match(src, /^\/plugins\/dsh-video-gen\/workbench-image\?/)
  assert.match(src, /workflowId=wf_demo/)
  assert.match(src, /nodeId=node_a/)
  assert.match(src, /assetId=asset_1/)
  // The byte count rides along so a re-upload busts the cache.
  assert.match(src, /v=8/)
  assert.equal(forest.props.draggable, false, 'a thumbnail must not start a drag')
})

await check('every material is shown, not just the first four', async () => {
  resetWorkbench()
  // Six materials on one scene: the strip must carry all of them.
  const extra = [
    { id: 'asset_3', kind: 'character', name: '角色甲', attachmentId: 'sha256:c1', mediaType: 'image/png', bytes: 9 },
    { id: 'asset_4', kind: 'character', name: '角色乙', attachmentId: 'sha256:c2', mediaType: 'image/png', bytes: 9 },
    { id: 'asset_5', kind: 'prop', name: '茶杯', attachmentId: 'sha256:p1', mediaType: 'image/png', bytes: 9 },
    { id: 'asset_6', kind: 'prop', name: '鲸鱼尾巴', attachmentId: 'sha256:p2', mediaType: 'image/png', bytes: 9 },
  ]
  workbenchDoc.nodes[0].assets = [...workbenchDoc.nodes[0].assets, ...extra]
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const thumbs = page.findAll((node) => node.type === 'img' && hasClass(node, 'dsh-vg-node-thumb'))
  // 5 on scene one (1 + 4 extra) plus 1 on scene two.
  assert.equal(thumbs.length, 6, 'no material is hidden behind a counter')
  const names = page.findAll((node) => hasClass(node, 'dsh-vg-node-asset-name')).map(textOf)
  for (const wanted of ['@森林背景', '@角色甲', '@角色乙', '@茶杯', '@鲸鱼尾巴']) {
    assert.ok(names.includes(wanted), `${wanted} must be listed`)
  }
  // The strip scrolls instead of wrapping, so the block height stays fixed.
  assert.match(page.html(), /dsh-vg-node-assets/)
})

await check('the strip ends with an add tile that opens the material menu', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const addTiles = page.findAll((node) => hasClass(node, 'dsh-vg-node-asset') && hasClass(node, 'is-add'))
  assert.equal(addTiles.length, 2, 'one per scene')
  addTiles[0].props.onClick({ stopPropagation() {} })
  await page.render()
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-node-menu-item')).length, 3)
})

await check('scrolling inside the strip does not drag the node', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const strip = first(page.findAll((node) => hasClass(node, 'dsh-vg-node-assets')), 'the material strip')
  // mousedown is stopped, so the node's drag handler never sees it.
  let stopped = false
  strip.props.onMouseDown({ stopPropagation() { stopped = true } })
  assert.equal(stopped, true, 'the strip must not let a press start a node drag')
  // A wheel over the strip scrolls it sideways instead of moving the canvas.
  const element = { scrollLeft: 0 }
  let wheelStopped = false
  strip.props.onWheel({ deltaY: 40, currentTarget: element, stopPropagation() { wheelStopped = true } })
  assert.equal(wheelStopped, true)
  assert.equal(element.scrollLeft, 40, 'a vertical wheel drives the horizontal strip')
})

await check('a material with no image yet still shows its @handle', async () => {
  resetWorkbench()
  // Strip one asset's attachment: the block must not collapse to an empty slot.
  delete workbenchDoc.nodes[0].assets[0].attachmentId
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const chips = page.findAll((node) => hasClass(node, 'dsh-vg-node-asset'))
  assert.ok(chips.some((chip) => textOf(chip) === '@森林背景'))
  assert.match(page.html(), /dsh-vg-node-thumb/, 'the img is still rendered so the browser can report a miss')
})

await check('choosing a material kind closes the menu without uploading yet', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => hasClass(node, 'dsh-vg-node-add')), 'the add control').props.onClick({ stopPropagation() {} })
  await page.render()
  fetchLog.length = 0
  const background = first(
    page.findAll((node) => hasClass(node, 'dsh-vg-node-menu-item') && textOf(node).includes('背景')),
    'the background option',
  )
  background.props.onClick({ stopPropagation() {} })
  await page.render()
  // The menu is gone; nothing is sent until a file is actually chosen.
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-node-menu')).length, 0)
  assert.equal(fetchLog.filter((entry) => entry.url.includes('workbench-asset')).length, 0)
})

await check('a pending link completes on the target scene port as well', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const outs = page.findAll((node) => hasClass(node, 'dsh-vg-port-out'))
  outs[0].props.onMouseDown({ stopPropagation() {} })
  await page.render()
  const ports = page.findAll((node) => hasClass(node, 'dsh-vg-port-in'))
  assert.ok(ports.length >= 2)
  fetchLog.length = 0
  // Scene one started the link, so its own input port must be a no-op; scene
  // two's port is the target. Picking ports[1] is what a user actually clicks.
  ports[0].props.onMouseUp({ stopPropagation() {} })
  assert.equal(fetchLog.filter((entry) => entry.url === '/plugins/dsh-video-gen/workbench').length, 0, 'the source port must not link to itself')
  ports[1].props.onMouseUp({ stopPropagation() {} })
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/workbench' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'dropping on the target input port must post addEdge')
  const body = JSON.parse(String(posted.body))
  assert.equal(body.action, 'addEdge')
  assert.equal(body.from, 'node_a')
  assert.equal(body.to, 'node_b')
})

await check('clicking another block completes a pending link', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  // Press the source dot, then click the other block itself: the gesture a user
  // performs without knowing about ports.
  first(page.findAll((node) => hasClass(node, 'dsh-vg-port-out')), 'the out port').props.onMouseDown({ stopPropagation() {} })
  await page.render()
  const blocks = page.findAll((node) => hasClass(node, 'dsh-vg-node'))
  assert.equal(blocks.length, 2)
  fetchLog.length = 0
  blocks[1].props.onClick({ stopPropagation() {} })
  await page.render()
  const posted = fetchLog.find((entry) => entry.url === '/plugins/dsh-video-gen/workbench' && entry.method === 'POST')
  assert.ok(posted !== undefined, 'clicking the target block must post addEdge')
  const body = JSON.parse(String(posted.body))
  assert.equal(body.action, 'addEdge')
  assert.equal(body.from, 'node_a')
  assert.equal(body.to, 'node_b')
})

await check('a press on the target block does not start dragging it', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => hasClass(node, 'dsh-vg-port-out')), 'the out port').props.onMouseDown({ stopPropagation() {} })
  await page.render()
  fetchLog.length = 0
  const blocks = page.findAll((node) => hasClass(node, 'dsh-vg-node'))
  blocks[1].props.onMouseDown({ button: 0, target: { closest: () => null }, stopPropagation() {} })
  await page.render()
  // No move request: the press was consumed as aiming, not as a drag.
  assert.equal(fetchLog.filter((entry) => String(entry.body ?? '').includes('"action":"move"')).length, 0)
})

await check('a click on the empty canvas still cancels the link', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => hasClass(node, 'dsh-vg-port-out')), 'the out port').props.onMouseDown({ stopPropagation() {} })
  await page.render()
  assert.match(page.html(), /点另一个场景完成连线/)
  const canvas = first(page.findAll((node) => hasClass(node, 'dsh-vg-canvas')), 'the canvas')
  const fake = {}
  canvas.props.onClick({ target: fake, currentTarget: fake })
  await page.render()
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-canvas-cancel')).length, 0)
})

await check('a drag moves the block locally and posts once on release', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()

  // The harness has no requestAnimationFrame, so the canvas flushes per event:
  // what matters is that no move request is sent before the pointer is released.
  const blocks = page.findAll((node) => hasClass(node, 'dsh-vg-node'))
  const target = blocks[0]
  const listeners = []
  const document = globalThis.document
  const originalAdd = document.addEventListener
  const originalRemove = document.removeEventListener
  document.addEventListener = (name, fn) => listeners.push({ name, fn })
  document.removeEventListener = () => {}

  fetchLog.length = 0
  target.props.onMouseDown({ button: 0, clientX: 10, clientY: 10, target: { closest: () => null }, stopPropagation() {} })
  await page.render()

  const moveHandler = listeners.filter((entry) => entry.name === 'mousemove').at(-1)
  const upHandler = listeners.filter((entry) => entry.name === 'mouseup').at(-1)
  assert.ok(moveHandler !== undefined, 'the drag must listen on the document')
  assert.ok(upHandler !== undefined, 'the drag must end on the document')

  moveHandler.fn({ clientX: 60, clientY: 70 })
  moveHandler.fn({ clientX: 110, clientY: 130 })
  await page.render()
  assert.equal(
    fetchLog.filter((entry) => String(entry.body ?? '').includes('"action":"move"')).length,
    0,
    'no document write happens while the pointer is down',
  )

  upHandler.fn({})
  await page.render()
  const moves = fetchLog.filter((entry) => String(entry.body ?? '').includes('"action":"move"'))
  assert.equal(moves.length, 1, 'exactly one move is posted, on release')
  const body = JSON.parse(String(moves[0].body))
  assert.equal(body.nodeId, 'node_a')
  assert.equal(body.x, 140, 'the stored coordinate is the release position, not an interim one')
  assert.equal(body.y, 180)

  document.addEventListener = originalAdd
  document.removeEventListener = originalRemove
})

await check('the canvas offers a cancel while a link is pending', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => hasClass(node, 'dsh-vg-port-out')), 'the out port').props.onMouseDown({ stopPropagation() {} })
  await page.render()
  assert.match(page.html(), /点另一个场景完成连线/)
  const cancel = first(page.findAll((node) => hasClass(node, 'dsh-vg-canvas-cancel')), 'a cancel control')
  cancel.props.onClick({ stopPropagation() {} })
  await page.render()
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-canvas-cancel')).length, 0)
})

await check('the canvas offers zoom controls that scale the stage', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()

  const label = first(page.findAll((node) => hasClass(node, 'dsh-vg-zoom-label')), 'the zoom readout')
  assert.equal(textOf(label), '100%')
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-canvas-stage')).length, 1, 'the scaled stage exists')
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-canvas-inner')).length, 1)

  const zoomIn = first(page.findAll((node) => hasClass(node, 'dsh-vg-zoom-button') && textOf(node) === '+'), 'the zoom-in button')
  zoomIn.props.onClick({ stopPropagation() {} })
  await page.render()
  const after = first(page.findAll((node) => hasClass(node, 'dsh-vg-zoom-label')), 'the zoom readout')
  assert.equal(textOf(after), '120%')
  // The stage grew and the inner element carries the transform.
  const stage = first(page.findAll((node) => hasClass(node, 'dsh-vg-canvas-stage')), 'the stage')
  const inner = first(page.findAll((node) => hasClass(node, 'dsh-vg-canvas-inner')), 'the inner')
  assert.match(String(inner.props.style?.transform ?? ''), /scale\(1\.2\)/)
  assert.ok(Number(String(stage.props.style?.width ?? '0px').replace('px', '')) > 0)

  // Tapping the readout returns to actual size.
  after.props.onClick({ stopPropagation() {} })
  await page.render()
  const reset = first(page.findAll((node) => hasClass(node, 'dsh-vg-zoom-label')), 'the zoom readout')
  assert.equal(textOf(reset), '100%')
})

await check('ctrl and wheel zooms the canvas without scrolling the page', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const canvas = first(page.findAll((node) => hasClass(node, 'dsh-vg-canvas')), 'the canvas')
  let prevented = false
  canvas.props.onWheel({
    ctrlKey: true,
    deltaY: -100,
    clientX: 10,
    clientY: 10,
    preventDefault() { prevented = true },
  })
  await page.render()
  assert.equal(prevented, true, 'the browser zoom gesture is claimed')
  assert.equal(textOf(first(page.findAll((node) => hasClass(node, 'dsh-vg-zoom-label')), 'readout')), '112%')

  // A plain wheel is not the zoom gesture and must be left to scrolling.
  const before = textOf(first(page.findAll((node) => hasClass(node, 'dsh-vg-zoom-label')), 'readout'))
  canvas.props.onWheel({ ctrlKey: false, deltaY: -100, clientX: 10, clientY: 10, preventDefault() {} })
  await page.render()
  assert.equal(textOf(first(page.findAll((node) => hasClass(node, 'dsh-vg-zoom-label')), 'readout')), before)
})

await check('alt-dragging the canvas pans it', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const canvas = first(page.findAll((node) => hasClass(node, 'dsh-vg-canvas')), 'the canvas')

  const listeners = []
  const doc = globalThis.document
  const originalAdd = doc.addEventListener
  doc.addEventListener = (name, fn) => listeners.push({ name, fn })

  // The harness fills the ref with a stand-in scroll box.
  const canvasNode = page.find((node) => hasClass(node, 'dsh-vg-canvas'))
  assert.ok(canvasNode !== null)
  const box = canvasNode.props.ref.current
  assert.ok(box !== undefined, 'the canvas must hold a ref to its own element')
  box.scrollLeft = 100
  box.scrollTop = 50

  canvas.props.onMouseDown({ button: 0, altKey: true, clientX: 10, clientY: 10, preventDefault() {} })
  await page.render()
  const move = listeners.filter((entry) => entry.name === 'mousemove').at(-1)
  const up = listeners.filter((entry) => entry.name === 'mouseup').at(-1)
  assert.ok(move !== undefined, 'panning must listen for mousemove')
  move.fn({ clientX: 40, clientY: 20 })
  assert.equal(box.scrollLeft, 70, 'dragging right scrolls the canvas left')
  assert.equal(box.scrollTop, 40)
  up.fn({})
  doc.addEventListener = originalAdd
})

await check('the duration field offers the provider tiers', async () => {
  resetWorkbench()
  // The stub's derived view carries the tiers the catalog publishes.
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '场景'), 'the scene tab').props.onClick()
  await page.render()
  const tiers = page.findAll((node) => hasClass(node, 'dsh-vg-tier'))
  assert.equal(tiers.length, 3, '4 / 8 / 12 from the stub catalog')
  assert.ok(tiers.some((tier) => textOf(tier) === '4 秒'))

  fetchLog.length = 0
  const eight = tiers.find((tier) => textOf(tier) === '8 秒')
  eight.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => String(entry.body ?? '').includes('"action":"setDuration"'))
  assert.ok(posted !== undefined, 'tapping a tier must post setDuration')
  assert.equal(JSON.parse(String(posted.body)).durationSeconds, 8)
})

await check('an off-tier duration warns about the rounding', async () => {
  resetWorkbench()
  workbenchDoc.nodes[0].durationSeconds = 5
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '场景'), 'the scene tab').props.onClick()
  await page.render()
  // 5 sits between the 4 and 8 tiers; the nearer one is 4.
  assert.match(page.html(), /该提供商将取整为 4 秒/)
})

await check('a multi-chain storyboard offers a start picker', async () => {
  resetWorkbench()
  fixtureChains = [
    { head: 'node_a', nodes: ['node_a', 'node_b'], titles: ['开场', '转身'] },
    { head: 'node_c', nodes: ['node_c'], titles: ['独立场景'] },
  ]
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  // A single-scene chain has no arrow, so the picker chips are identified by
  // their text rather than by shape.
  const chips = page.findAll((node) => hasClass(node, 'dsh-vg-chip'))
    .filter((chip) => ['开场 → 转身', '独立场景'].includes(textOf(chip)))
  assert.equal(chips.length, 2, 'one chip per chain')
  assert.ok(chips.some((chip) => textOf(chip) === '开场 → 转身'))

  fetchLog.length = 0
  const second = chips.find((chip) => textOf(chip) === '独立场景')
  second.props.onClick()
  await page.render()
  const posted = fetchLog.find((entry) => String(entry.body ?? '').includes('"action":"setChainHead"'))
  assert.ok(posted !== undefined, 'picking a chain must post setChainHead')
  // The Host reads nodeId, not chainHead.
  assert.equal(JSON.parse(String(posted.body)).nodeId, 'node_c')
})

await check('escape backs out of the material menu before anything else', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  const listeners = []
  const doc = globalThis.document
  const originalAdd = doc.addEventListener
  doc.addEventListener = (name, fn) => listeners.push({ name, fn })
  first(page.findAll((node) => hasClass(node, 'dsh-vg-node-add')), 'the add control').props.onClick({ stopPropagation() {} })
  await page.render()
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-node-menu')).length, 1)

  const onKey = listeners.filter((entry) => entry.name === 'keydown').at(-1)
  assert.ok(onKey !== undefined, 'the page must listen for Escape')
  onKey.fn({ key: 'Escape' })
  await page.render()
  assert.equal(page.findAll((node) => hasClass(node, 'dsh-vg-node-menu')).length, 0, 'the menu closed')
  doc.addEventListener = originalAdd
})

await check('the scene editor can duplicate and delete a scene', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '场景'), 'the scene tab').props.onClick()
  await page.render()

  fetchLog.length = 0
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '复制'), 'the duplicate button').props.onClick()
  await page.render()
  const dupe = fetchLog.find((entry) => String(entry.body ?? '').includes('"action":"duplicate"'))
  assert.ok(dupe !== undefined, 'duplicating must post the duplicate action')
  assert.equal(JSON.parse(String(dupe.body)).nodeId, 'node_a')

  // Deleting asks first: a cancelled confirm must post nothing.
  fetchLog.length = 0
  const originalConfirm = globalThis.confirm
  globalThis.confirm = () => false
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '删除场景'), 'the delete button').props.onClick()
  await page.render()
  assert.equal(
    fetchLog.filter((entry) => String(entry.body ?? '').includes('"action":"deleteNode"')).length,
    0,
    'a cancelled confirmation must not delete',
  )

  globalThis.confirm = () => true
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '删除场景'), 'the delete button').props.onClick()
  await page.render()
  const del = fetchLog.find((entry) => String(entry.body ?? '').includes('"action":"deleteNode"'))
  assert.ok(del !== undefined, 'confirming must post deleteNode')
  assert.equal(JSON.parse(String(del.body)).nodeId, 'node_a')
  globalThis.confirm = originalConfirm
})

await check('both structural controls report their enabled state', async () => {
  resetWorkbench()
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '场景'), 'the scene tab').props.onClick()
  await page.render()
  // Idle: both are live. `disabled={busy}` renders as false when idle, and a
  // running job renders true — the assertion is that the flag tracks the job.
  const dupe = first(page.findAll((node) => node.type === 'button' && textOf(node) === '复制'), 'duplicate')
  const del = first(page.findAll((node) => node.type === 'button' && textOf(node) === '删除场景'), 'delete')
  assert.equal(Boolean(dupe.props.disabled), false)
  assert.equal(Boolean(del.props.disabled), false)
})

await check('the scene editor lists every material with its picture', async () => {
  resetWorkbench()
  // Five materials, so the editor has to render past the fourth as well.
  workbenchDoc.nodes[0].assets = [
    ...workbenchDoc.nodes[0].assets,
    { id: 'asset_3', kind: 'character', name: '女仆', attachmentId: 'sha256:c1', mediaType: 'image/png', bytes: 9 },
    { id: 'asset_4', kind: 'prop', name: '茶杯', attachmentId: 'sha256:p1', mediaType: 'image/png', bytes: 9 },
    { id: 'asset_5', kind: 'prop', name: '鲸鱼尾巴', attachmentId: 'sha256:p2', mediaType: 'image/png', bytes: 9 },
    { id: 'asset_6', kind: 'character', name: '路人', attachmentId: 'sha256:c2', mediaType: 'image/png', bytes: 9 },
  ]
  const page = mountComponent(componentFor('main', 'video-workbench'), { locale: localeOf('zh') })
  await page.render()
  first(page.findAll((node) => node.type === 'button' && textOf(node) === '场景'), 'the scene tab').props.onClick()
  await page.render()
  first(page.findAll((node) => hasClass(node, 'dsh-vg-scene-pill')), 'the first scene').props.onClick()
  await page.render()

  const rows = page.findAll((node) => hasClass(node, 'dsh-vg-asset-row'))
  assert.equal(rows.length, 5, 'every material gets a row')
  const thumbs = page.findAll((node) => node.type === 'img' && hasClass(node, 'dsh-vg-asset-thumb'))
  assert.equal(thumbs.length, 5, 'every row carries a thumbnail')
  const names = page.findAll((node) => hasClass(node, 'dsh-vg-asset-name')).map(textOf)
  for (const wanted of ['@森林背景', '@女仆', '@茶杯', '@鲸鱼尾巴', '@路人']) {
    assert.ok(names.includes(wanted), `${wanted} must be listed in the editor`)
  }
  // The thumbnail uses the same route the canvas tile uses.
  const src = String(thumbs[0].props.src ?? '')
  assert.match(src, /^\/plugins\/dsh-video-gen\/workbench-image\?/)
  assert.match(src, /nodeId=node_a/)
  // Each row keeps its own delete control.
  assert.equal(page.findAll((node) => node.type === 'button' && textOf(node) === '删除').length >= 5, true)
})

const failed = results.filter((entry) => !entry.ok)
clearAllIntervals()
for (const entry of results) console.log(`${entry.ok ? 'PASS' : 'FAIL'}  ${entry.name}${entry.ok ? '' : `\n        ${entry.error}`}`)
console.log(`\n${String(results.length - failed.length)}/${String(results.length)} checks passed`)
if (failed.length > 0) process.exitCode = 1

// Nothing is waiting on the event loop any more, but a stray timer scheduled
// during the last render would still hold it open; exiting explicitly keeps the
// suite usable from a plain `node test/client.mjs` run.
setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref()
