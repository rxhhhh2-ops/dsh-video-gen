/**
 * dsh-video-gen — text-to-video / image-to-video tools for DeepSeek Harness.
 *
 * Each generating tool submits a provider task, polls it with the call's
 * cooperative cancellation signal, downloads the clip, stores it as a durable
 * DSH attachment, and optionally copies it into the session workspace so a
 * shot list can be concatenated with ffmpeg. A same-origin web route serves
 * stored bytes back to the browser card, so a generated clip previews inside
 * the conversation.
 *
 * @module dsh-video-gen
 */

import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, open, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { CATALOG_ORDER, catalogConfigFields, catalogOf, catalogPayload, modelOptionsOf } from './lib/catalog.js'
import * as ffmpeg from './lib/ffmpeg.js'
import { PROVIDERS, PROVIDER_KEY_REFS, PROVIDER_LABELS, runProvider } from './lib/providers.js'
import { listModels, probeProvider } from './lib/probe.js'
import { clipKeyOf, clearModelList, mergeSettings, readModelCache, readModelList, readState, recordClip, removeClip, saveModelList, saveSettings, statePath } from './lib/state.js'
import * as workbenchModel from './lib/workbench.js'
import { createWorkbenchHandlers } from './lib/workbench-http.js'
import { createWorkbenchRunner } from './lib/workbench-runner.js'
import {
  ensureExportsDir,
  ensureTailsDir,
  exportPathOf,
  pruneTails,
  readWorkflow,
  saveWorkflow,
  tailPathOf,
} from './lib/workbench-store.js'

/**
 * Compile one author-facing schema node into the enforced JSON Schema subset.
 *
 * Parameters and outputs are written with per-property `required: true` because
 * that is the shape the tool layer's own compiler accepts; the registry wants
 * the raw wire form (`required` as a name array on the object), so this walks
 * the tree once and moves each flag to its parent object. `required` therefore
 * never reaches a child node, which the enforced subset rejects.
 */
function compileSchema(node) {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    throw new Error('a schema node must be an object')
  }
  const annotations = {}
  for (const key of ['description', 'title']) {
    if (typeof node[key] === 'string') annotations[key] = node[key]
  }
  if (node.default !== undefined) annotations.default = node.default

  if (Array.isArray(node.oneOf)) {
    return { oneOf: node.oneOf.map((branch) => compileSchema(branch)), ...annotations }
  }
  if (node.type === 'object') {
    if (typeof node.additionalProperties !== 'boolean') {
      throw new Error('an object schema must state additionalProperties true or false')
    }
    const properties = {}
    const required = []
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      if (child !== null && typeof child === 'object' && child.required === true) required.push(key)
      properties[key] = compileSchema(child)
    }
    return {
      type: 'object',
      additionalProperties: node.additionalProperties,
      properties,
      ...required.length > 0 ? { required } : {},
      ...annotations,
    }
  }
  if (node.type === 'array') {
    return {
      type: 'array',
      ...node.items === undefined ? {} : { items: compileSchema(node.items) },
      ...annotations,
    }
  }
  if (typeof node.type !== 'string') throw new Error('a schema node needs a type or oneOf')
  return {
    type: node.type,
    ...Array.isArray(node.enum) ? { enum: [...node.enum] } : {},
    ...node.const === undefined ? {} : { const: node.const },
    ...annotations,
  }
}

/** Compile one implicit parameter property map into an object-rooted wire schema. */
function compileParameters(spec) {
  const properties = {}
  const required = []
  for (const [key, child] of Object.entries(spec ?? {})) {
    if (child !== null && typeof child === 'object' && child.required === true) required.push(key)
    properties[key] = compileSchema(child)
  }
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    ...required.length > 0 ? { required } : {},
  }
}

/**
 * Build one tool definition from an author-facing declaration.
 *
 * The registry requires `output { schema, render, presentationMeta? }` and takes
 * `parameters` as a wire-ready JSON Schema object; both are compiled here so the
 * declarations below stay readable and this package needs no helper dependency.
 */
function makeTool(options) {
  const { name, description, parameters, output, execute } = options
  if (typeof name !== 'string' || name.length === 0) throw new Error('a tool needs a name')
  if (typeof description !== 'string' || description.length === 0) throw new Error(`tool ${name} needs a description`)
  if (typeof output !== 'object' || output === null || typeof output.schema !== 'object' || typeof output.render !== 'function') {
    throw new Error(`tool ${name} must declare output { schema, render }`)
  }
  if (typeof execute !== 'function') throw new Error(`tool ${name} must declare execute`)
  return {
    name,
    description,
    parameters: compileParameters(parameters),
    output: {
      schema: compileSchema(output.schema, false),
      render: (args, value) => output.render(args, value),
      ...typeof output.presentationMeta === 'function' ? { presentationMeta: (args, value) => output.presentationMeta(args, value) } : {},
    },
    async execute(args, exec) {
      return execute(args, exec)
    },
  }
}

/** Cordis plugin name. */
export const name = 'dsh-video-gen'

/** Services required before tools can register: tools, attachment storage, credentials. */
export const inject = ['tools', 'attachments', 'credentials']

/** Same-origin route that streams a generated clip back to the browser card. */
export const VIDEO_ROUTE = '/plugins/dsh-video-gen/video'

/** Same-origin route serving the clip gallery index. */
export const GALLERY_ROUTE = '/plugins/dsh-video-gen/gallery'

/** Same-origin route serving the provider settings page's reads and writes. */
export const SETTINGS_ROUTE = '/plugins/dsh-video-gen/settings'

/** Same-origin route serving the graphical provider catalog for the settings page. */
export const CATALOG_ROUTE = '/plugins/dsh-video-gen/catalog'

/** Same-origin route that tests one provider's stored credential without rendering. */
export const PROBE_ROUTE = '/plugins/dsh-video-gen/probe'

/** Same-origin route that lists the model ids one provider publishes. */
export const MODELS_ROUTE = '/plugins/dsh-video-gen/models'

/** Same-origin route that reads, writes and clears credential references. */
export const CREDENTIALS_ROUTE = '/plugins/dsh-video-gen/credentials'

/** Workbench document route: list, read, create, save, delete, and node edit actions. */
export const WORKBENCH_ROUTE = '/plugins/dsh-video-gen/workbench'

/** Workbench material upload route. */
export const WORKBENCH_ASSET_ROUTE = '/plugins/dsh-video-gen/workbench-asset'

/** Workbench material image route, so a scene block can show a thumbnail. */
export const WORKBENCH_IMAGE_ROUTE = '/plugins/dsh-video-gen/workbench-image'

/** Workbench generation job route: start, poll, cancel, regenerate. */
export const WORKBENCH_JOB_ROUTE = '/plugins/dsh-video-gen/workbench-job'

/** Workbench join-frame preview route. */
export const WORKBENCH_TAIL_ROUTE = '/plugins/dsh-video-gen/workbench-tail'

/** Workbench composition route that joins a finished chain into one file. */
export const WORKBENCH_EXPORT_ROUTE = '/plugins/dsh-video-gen/workbench-export'

const DEFAULT_WORKSPACE_FOLDER = 'videos'
const DEFAULT_POLL_INTERVAL_MS = 5000
const DEFAULT_TASK_TIMEOUT_MS = 900000
const DEFAULT_MAX_VIDEO_BYTES = 134217728
const MAX_BATCH = 6
const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4']

/** Default values for every config field, applied when the patch leaves one out. */
const CONFIG_DEFAULTS = {
  provider: 'seedance',
  defaultAspectRatio: '16:9',
  saveToWorkspace: true,
  workspaceFolder: DEFAULT_WORKSPACE_FOLDER,
  pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
  taskTimeoutMs: DEFAULT_TASK_TIMEOUT_MS,
  maxVideoBytes: DEFAULT_MAX_VIDEO_BYTES,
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
  compatBaseURL: '',
  compatModel: '',
  compatKeyRef: 'DSH_VIDEO_GEN_COMPAT_KEY',
  // The workbench extracts join frames and composes the final video with
  // ffmpeg. Both binaries are caller-supplied; a blank value means "look on
  // PATH", and the workbench reports a missing binary instead of guessing.
  ffmpegPath: '',
  ffprobePath: '',
}

/**
 * Merge one patch config over the defaults.
 *
 * This plugin declares no schemastery `Config`, so it stays installable without
 * adding a dependency to a linked package: every field is optional in the patch
 * and every field the code reads has a default here.
 */
function normalizeConfig(raw) {
  const merged = { ...CONFIG_DEFAULTS }
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (!(key in CONFIG_DEFAULTS)) continue
    if (value === undefined || value === null) continue
    merged[key] = value
  }
  const provider = String(merged.provider)
  merged.provider = PROVIDERS.includes(provider) ? provider : CONFIG_DEFAULTS.provider
  const ratio = String(merged.defaultAspectRatio)
  merged.defaultAspectRatio = ASPECT_RATIOS.includes(ratio) ? ratio : CONFIG_DEFAULTS.defaultAspectRatio
  merged.saveToWorkspace = merged.saveToWorkspace !== false
  merged.requireHostAdmission = merged.requireHostAdmission === true
  merged.pollIntervalMs = clampNumber(merged.pollIntervalMs, 2000, 60000, DEFAULT_POLL_INTERVAL_MS)
  merged.taskTimeoutMs = clampNumber(merged.taskTimeoutMs, 60000, 3600000, DEFAULT_TASK_TIMEOUT_MS)
  merged.maxVideoBytes = clampNumber(merged.maxVideoBytes, 1048576, 4 * 1024 * 1024 * 1024, DEFAULT_MAX_VIDEO_BYTES)
  return merged
}

/** Clamp one numeric config value into its accepted range. */
function clampNumber(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

/** Unwrap volatile config boxes into one plain snapshot. */
function plainConfig(config) {
  const out = {}
  for (const [key, value] of Object.entries(config ?? {})) {
    out[key] = value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
  }
  return out
}

/** Media type of a downloaded clip, from the declared type or by extension. */
function videoMediaType(declared, fileName) {
  const text = String(declared ?? '').toLowerCase().split(';')[0].trim()
  if (text.startsWith('video/')) return text
  const ext = extname(String(fileName ?? '')).toLowerCase()
  if (ext === '.webm') return 'video/webm'
  if (ext === '.mov') return 'video/quicktime'
  return 'video/mp4'
}

/** Extension this plugin gives a clip of one media type. */
function extensionOf(mediaType) {
  if (mediaType === 'video/webm') return '.webm'
  if (mediaType === 'video/quicktime') return '.mov'
  return '.mp4'
}

/** Detect an image media type from magic bytes, refusing anything else. */
function sniffImageType(data, pathName) {
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png'
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length >= 12 && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50) return 'image/webp'
  throw new Error(`frame ${basename(pathName)} is not a PNG, JPEG, or WebP image`)
}

/** Read one frame image from an absolute or workspace-relative path. */
async function readFrame(pathArg, { workspaceRoot, maxImageBytes }) {
  const candidate = isAbsolute(String(pathArg)) ? String(pathArg) : resolve(workspaceRoot ?? process.cwd(), String(pathArg))
  const info = await stat(candidate).catch((error) => {
    throw new Error(`first/last frame is not readable: ${candidate} (${error?.code ?? 'unknown error'})`)
  })
  if (!info.isFile()) throw new Error(`first/last frame must be a file: ${candidate}`)
  if (info.size > maxImageBytes) {
    throw new Error(`frame ${basename(candidate)} is ${String(info.size)} bytes, over the ${String(maxImageBytes)}-byte image limit`)
  }
  const data = new Uint8Array(await readFile(candidate))
  return { data, mediaType: sniffImageType(data, candidate), path: candidate, bytes: data.byteLength }
}

/** Slug one prompt into a safe file stem. */
function stemOf(prompt, explicit) {
  const asked = typeof explicit === 'string' ? explicit.trim() : ''
  if (asked.length > 0) {
    return asked.replace(/[^\w.\-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'video'
  }
  const words = String(prompt).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-')
  return `${words.length > 0 ? words : 'video'}-${stamp}`
}

/** Pick a not-yet-existing destination inside the workspace folder. */
async function uniqueDestination(dir, stem, mediaType) {
  await mkdir(dir, { recursive: true })
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const candidate = join(dir, attempt === 0 ? `${stem}${extensionOf(mediaType)}` : `${stem}-${String(attempt)}${extensionOf(mediaType)}`)
    try {
      const info = await stat(candidate)
      if (info.isFile() && info.size > 0) continue
      return candidate
    } catch {
      return candidate
    }
  }
  throw new Error(`could not find a free file name in ${dir}`)
}

/** Stream one provider URL into a temporary file, enforcing a byte budget and hashing the bytes. */
async function streamDownload({ url, headers, signal, maxBytes, declaredName }) {
  const response = await fetch(url, { headers, signal, redirect: 'follow' })
  if (!response.ok || response.body === null) {
    const detail = await response.text().catch(() => '')
    throw new Error(`video download failed: HTTP ${String(response.status)} ${detail.slice(0, 300)}`)
  }
  const declared = Number(response.headers.get('content-length') ?? NaN)
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body.cancel().catch(() => {})
    throw new Error(`the provider returned ${String(declared)} bytes, over the configured ${String(maxBytes)}-byte limit`)
  }
  const mediaType = videoMediaType(response.headers.get('content-type'), declaredName)
  const dir = await mkdtemp(join(tmpdir(), 'dsh-video-gen-'))
  const path = join(dir, 'clip.part')
  const digest = createHash('sha256')
  const handle = await open(path, 'w')
  let bytes = 0
  try {
    for await (const chunk of Readable.fromWeb(response.body)) {
      bytes += chunk.length
      if (bytes > maxBytes) throw new Error(`the provider streamed more than the configured ${String(maxBytes)}-byte limit`)
      digest.update(chunk)
      await handle.write(chunk)
    }
  } finally {
    await handle.close().catch(() => {})
  }
  return { bytes, sha256: digest.digest('hex'), mediaType, path, dir }
}

/** Stream a file as an async iterable for the attachment store. */
async function* fileChunks(path, chunkSize = 1 << 20) {
  const handle = await open(path, 'r')
  try {
    while (true) {
      const buffer = Buffer.allocUnsafe(chunkSize)
      const { bytesRead } = await handle.read(buffer, 0, chunkSize, null)
      if (bytesRead === 0) break
      yield buffer.subarray(0, bytesRead)
    }
  } finally {
    await handle.close().catch(() => {})
  }
}

/** Copy a temp clip into the workspace folder and drop the temp directory. */
async function moveIntoWorkspace({ tempPath, tempDir, workspaceRoot, folder, stem, mediaType, signal }) {
  const target = await uniqueDestination(join(workspaceRoot, folder), stem, mediaType)
  try {
    await copyFile(tempPath, target)
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error
    await pipeline(createReadStream(tempPath), createWriteStream(target), { signal })
  }
  await rm(tempDir, { recursive: true, force: true }).catch(() => {})
  return target
}

/** Resolve one credential reference; blank or absent reads as "not configured". */
async function resolveSecret(ctx, refName) {
  const ref = typeof refName === 'string' ? refName.trim() : ''
  if (ref.length === 0) return undefined
  const resolved = await ctx.credentials.resolve(ref).catch(() => undefined)
  const value = resolved?.value?.trim() ?? ''
  return value.length > 0 ? value : undefined
}

/** The config key prefix for one provider's fields. */
function configFieldOf(provider) {
  return provider === 'openai-compat' ? 'compat' : provider
}

/** Describe whether one provider has the credentials it needs. */
async function providerStatus(ctx, provider, config) {
  const refs = PROVIDER_KEY_REFS[provider] ?? []
  const keyRefs = refs.map((fallback) => {
    const configured = config[`${configFieldOf(provider)}KeyRef`]
    return typeof configured === 'string' && configured.trim().length > 0 ? configured.trim() : fallback
  })
  const missing = []
  for (const ref of keyRefs) {
    if (await resolveSecret(ctx, ref) === undefined) missing.push(ref)
  }
  return {
    provider,
    label: PROVIDER_LABELS[provider] ?? provider,
    configured: missing.length === 0,
    // The reference names themselves, so a settings page can describe each
    // key's stored state through the credential remote.
    refs: keyRefs,
    ...missing.length === 0 ? {} : { missing },
  }
}

/** Absolute containment test used by the preview route. */
function isInside(root, candidate) {
  const rel = relative(root, candidate)
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..')
}

/**
 * Whether a request path is written as absolute on `any` supported platform.
 *
 * `path.isAbsolute` answers only for the platform it runs on: `C:\\x` is
 * absolute on Windows and a plain relative name on Linux, and `/x` is the
 * reverse. A request should not be reinterpreted just because the server moved,
 * so a Windows drive path, a UNC path, and a POSIX path all count.
 */
function looksAbsolute(requested) {
  const value = String(requested ?? '')
  if (isAbsolute(value)) return true
  if (/^[A-Za-z]:[\\/]/.test(value)) return true
  if (/^\\\\/.test(value)) return true
  return false
}

/** Resolve a request path against the roots this plugin has served, refusing escapes. */
function resolveWithinRoots(roots, requested) {
  // Before the first generation in a session there is no recorded workspace, so
  // the host's own launch directory is the only honest root to compare against.
  const candidates = roots.size > 0 ? [...roots] : [process.cwd()]
  // An absolute path this platform cannot represent is still an attempt to leave
  // the workspace, so it is refused rather than resolved against the root.
  if (looksAbsolute(requested) && !isAbsolute(requested)) return undefined
  const target = isAbsolute(requested) ? resolve(requested) : resolve(candidates[0], requested)
  for (const root of candidates) if (isInside(root, target)) return target
  return undefined
}

/** Parse one `Range: bytes=` header into an inclusive interval. */
function parseRange(header, total) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? '').trim())
  if (match === null) return undefined
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return undefined
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return undefined
    return { start: Math.max(0, total - suffix), end: total - 1 }
  }
  const start = Number(rawStart)
  const end = rawEnd === '' ? total - 1 : Math.min(Number(rawEnd), total - 1)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return undefined
  return { start, end }
}

/** Refuse a blank prompt before any network work starts. */
function assertPrompt(value, field = 'prompt') {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} must be a non-empty string describing the shot`)
  }
  return value
}

/**
 * Output schema for one generated clip, written in the author-facing schema
 * DSL: `defineTool` compiles an output root with requiredness declared per
 * property (`required: true`), not with an object-level `required` array.
 */
const CLIP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    attachment: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        attachmentId: { type: 'string', required: true },
        name: { type: 'string', required: true },
        bytes: { type: 'integer', required: true },
      },
    },
    name: { type: 'string', required: true },
    mediaType: { type: 'string', required: true },
    bytes: { type: 'integer', required: true },
    provider: { type: 'string', required: true },
    model: { type: 'string', required: true },
    status: { type: 'string', required: true },
    requestId: { type: 'string', required: true },
    prompt: { type: 'string', required: true },
    savedTo: { type: 'string' },
    saveError: { type: 'string' },
    notice: { type: 'string' },
    durationSeconds: { type: 'number' },
    aspectRatio: { type: 'string' },
    sha256: { type: 'string' },
  },
}

/** Parameter definitions shared by both generating tools. */
const SHARED_PARAMETERS = {
  provider: {
    type: 'string',
    enum: PROVIDERS,
    description: 'OMIT unless the user asks for a specific video provider. Omission uses the configured default; never guess one to work around a failure.',
  },
  model: {
    type: 'string',
    description: 'OMIT unless the user asks for a specific model; omission uses the configured model for that provider.',
  },
  duration: {
    type: 'integer',
    description: 'Desired clip length in seconds. Providers offer fixed lengths (Kling/MiniMax/Zhipu/Wan/Runway/Seedance 5 and 10 for most, MiniMax 6/10, Veo 4/6/8, Sora 4/8/12); an unsupported value snaps to the nearest offered length and the result reports it.',
  },
  aspect_ratio: {
    type: 'string',
    enum: ASPECT_RATIOS,
    description: 'Optional frame ratio. 9:16 for vertical short video, 16:9 for landscape.',
  },
  resolution: {
    type: 'string',
    description: 'Optional provider-specific resolution tier: 1080p/720p for Seedance, 1080P/768P for MiniMax, 1080p for Veo, or WIDTHxHEIGHT for Zhipu. Omit for the provider default.',
  },
  negative_prompt: {
    type: 'string',
    description: 'Optional text describing what to avoid. Only Kling and Wan accept it.',
  },
  seed: {
    type: 'integer',
    description: 'Optional reproducibility seed; only Seedance uses it.',
  },
  watermark: {
    type: 'boolean',
    description: 'Optional provider watermark flag; only Seedance and Wan read it.',
  },
  quality: {
    type: 'string',
    description: 'Optional Kling mode: std or pro. Omit for pro.',
  },
  with_audio: {
    type: 'boolean',
    description: 'Optional: request an audio track; only Zhipu CogVideoX 3 honours it.',
  },
  name: {
    type: 'string',
    description: 'Optional output file stem (no extension). Omit to derive one from the prompt and the current time.',
  },
  first_frame_path: {
    type: 'string',
    description: 'Optional absolute or workspace-relative path of a PNG/JPEG/WebP image used as the clip\'s first frame (image-to-video). Read the file before calling when its content is unknown; never invent a path.',
  },
  last_frame_path: {
    type: 'string',
    description: 'Optional path of an image used as the final frame. Only Kling and Seedance accept a tail frame.',
  },
}

/** Presentation payload the browser card narrows; one entry per clip, with no undefined members. */
function presentationEntry(clip) {
  const entry = {
    name: clip.name,
    mediaType: clip.mediaType,
    bytes: clip.bytes,
    provider: clip.provider,
    model: clip.model,
    prompt: clip.prompt,
  }
  const attachmentId = clip.attachment?.attachmentId
  if (attachmentId !== undefined) entry.attachmentId = attachmentId
  if (clip.savedTo !== undefined) entry.savedTo = clip.savedTo
  if (clip.durationSeconds !== undefined) entry.durationSeconds = clip.durationSeconds
  return entry
}

/** Text render for one generated clip. */
function renderVideo(value) {
  return [
    `Generated one clip with ${value.provider}/${value.model} (${value.mediaType}, ${String(value.bytes)} bytes).`,
    ...value.savedTo === undefined ? [] : [`Saved to ${value.savedTo}.`],
    ...value.saveError === undefined ? [] : [`Workspace copy failed: ${value.saveError}`],
    ...value.notice === undefined ? [] : [value.notice],
  ].join(' ')
}

/** Batch render: one line per clip plus the failure list. */
function renderBatch(value) {
  const lines = value.videos.map((clip, index) => `${String(index + 1)}. ${clip.savedTo ?? String(clip.attachment.attachmentId)} — ${clip.provider}/${clip.model}, ${String(clip.bytes)} bytes${clip.notice === undefined ? '' : ` (${clip.notice})`}`)
  const failures = value.failures.map((failure) => `${failure.prompt.slice(0, 80)} — failed: ${failure.error}`)
  return [`Generated ${String(value.videos.length)} of ${String(value.videos.length + value.failures.length)} clips.`, ...lines, ...failures].join('\n')
}

/** Register the tools and the preview route. */
export function apply(ctx, config = {}) {
  // The patch config is merged over the field defaults once here; a settings
  // edit replaces the source and the next call reads the merged snapshot.
  const patchConfig = normalizeConfig(plainConfig(config))
  let saved = {}
  let current = () => normalizeConfig(mergeSettings(patchConfig, saved))
  const knownWorkspaceRoots = new Set()

  // The gallery index and the settings page's last saved values share one
  // document, so a restart keeps both; a missing or unreadable file is empty.
  const loadSaved = async () => {
    try {
      const state = await readState()
      // A value the page saved while this read was in flight outranks the file
      // it read from, so the later assignment never reverts a fresh edit.
      saved = { ...state.settings, ...saved }
    } catch (error) {
      ctx.logger?.warn?.(`dsh-video-gen: could not read the saved settings: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  loadSaved()

  // Hosts that expose a schema-driven settings section can host these fields;
  // the plugin stays usable when the service is absent or older. The patch row
  // remains the base layer, and values saved from the plugin page sit above it.
  ctx.inject(['settings'], (settingsCtx) => {
    const settings = settingsCtx.get('settings')
    if (typeof settings?.installSection !== 'function') return
    if (typeof settings.describe !== 'function') return
    try {
      settings.installSection(settingsCtx, 'video-generation', undefined, config, {
        setSource: (source) => {
          const live = normalizeConfig(plainConfig(source()))
          current = () => normalizeConfig(mergeSettings(live, saved))
        },
      })
    } catch {
      // A host that cannot host this section keeps the merged config in force.
    }
  })

  /**
   * The directory a workbench clip is saved under.
   *
   * A storyboard records its own root the first time it generates, because a
   * job has no request from which to read a session. Until then the last
   * workspace the tools touched answers, and only a plugin that has seen none
   * falls back to `process.cwd()` — which is the harness launch directory and
   * therefore a last resort, not a default.
   */
  const workbenchRoot = (workflow) => {
    const stored = workbenchModel.workspaceOf(workflow)
    if (stored !== undefined) return stored
    for (const root of knownWorkspaceRoots) return root
    return process.cwd()
  }

  /**
   * Materialize one image asset as a readable file.
   *
   * An asset may point at a workspace file or at a durable attachment; either
   * way the generator needs a path on disk, and the attachment backend already
   * exposes one for image references.
   */
  const resolveAssetPath = async (asset, attachments = ctx.attachments, root) => {
    if (typeof asset?.workspacePath === 'string' && asset.workspacePath.length > 0) {
      const candidate = isAbsolute(asset.workspacePath)
        ? asset.workspacePath
        : resolve(root ?? process.cwd(), asset.workspacePath)
      const info = await stat(candidate).catch(() => undefined)
      if (info?.isFile() === true) return { ok: true, path: candidate }
      return { ok: false, error: `素材文件不存在：${asset.workspacePath}` }
    }
    if (typeof asset?.attachmentId === 'string' && asset.attachmentId.length > 0) {
      // The attachment backend only exposes a path for images it can hand out;
      // when it does not, the asset cannot serve as a first frame at all.
      const hostPath = attachments.imageHostPath?.({
        attachmentId: asset.attachmentId,
        mediaType: asset.mediaType ?? 'image/jpeg',
        bytes: Number(asset.bytes) || 0,
        name: asset.name,
      })
      if (typeof hostPath === 'string' && hostPath.length > 0) return { ok: true, path: hostPath }
      return { ok: false, error: '附件后端没有暴露本地路径，无法作为首帧' }
    }
    return { ok: false, error: '素材还没有图片' }
  }

  /**
   * Resolve one stored run to a readable video path.
   *
   * `savedTo` is workspace-relative; the attachment is the durable copy. The
   * workspace file wins because it is the one ffmpeg can seek in directly.
   */
  const resolveRunPath = async (run, attachments = ctx.attachments, root) => {
    if (typeof run?.savedTo === 'string' && run.savedTo.length > 0) {
      const absolute = isAbsolute(run.savedTo) ? run.savedTo : resolve(root ?? process.cwd(), run.savedTo)
      const info = await stat(absolute).catch(() => undefined)
      if (info?.isFile() === true) return absolute
    }
    if (typeof run?.attachmentId === 'string' && run.attachmentId.length > 0) {
      const hostPath = attachments.fileHostPath?.({
        attachmentId: run.attachmentId,
        name: run.fileName ?? 'clip.mp4',
        bytes: Number(run.bytes) || 0,
      })
      if (typeof hostPath === 'string' && hostPath.length > 0) return hostPath
    }
    return undefined
  }

  /**
   * One workbench generation: submit, poll, download, store, and copy into the
   * workspace, exactly like the tool path but driven by a node's own prompt and
   * first frame.
   */
  const workbenchGenerate = async ({ workflow, node, run, prompt, params, firstFrame, signal }, { attachments = ctx.attachments, credentials = (ref) => resolveSecret(ctx, ref) } = {}) => {
    const cfg = current()
    const provider = typeof params?.provider === 'string' && params.provider.length > 0
      ? params.provider
      : String(cfg.provider ?? 'seedance')
    if (!PROVIDERS.includes(provider)) {
      throw new Error(`尚未支持的视频提供商 "${provider}"`)
    }
    const maxImageBytes = attachments.imageLimits.maxImageBytes
    const frame = typeof firstFrame?.path === 'string' && firstFrame.path.length > 0
      ? await readFrame(firstFrame.path, { workspaceRoot: workbenchRoot(workflow), maxImageBytes })
      : undefined

    const result = await runProvider(provider, {
      config: cfg,
      request: {
        prompt,
        model: params?.model ?? undefined,
        duration: node.durationSeconds,
        aspectRatio: cfg.defaultAspectRatio,
        resolution: params?.resolution ?? undefined,
        seed: Number.isFinite(Number(params?.seed)) ? Number(params.seed) : undefined,
        firstFrame: frame,
      },
      credentials,
      signal,
      intervalMs: cfg.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
      timeoutMs: cfg.taskTimeoutMs ?? DEFAULT_TASK_TIMEOUT_MS,
    })

    const stem = stemOf(prompt, `wb-${node.title}`)
    const downloaded = await streamDownload({
      url: result.videoUrl,
      headers: result.downloadHeaders,
      signal,
      maxBytes: cfg.maxVideoBytes ?? DEFAULT_MAX_VIDEO_BYTES,
      declaredName: `${stem}.mp4`,
    })
    const clipName = `${stem}${extensionOf(downloaded.mediaType)}`
    const attachment = await attachments.saveFileStream({
      data: fileChunks(downloaded.path),
      signal,
      name: clipName,
    })

    const value = {
      attachmentId: attachment.attachmentId,
      fileName: clipName,
      mediaType: downloaded.mediaType,
      bytes: downloaded.bytes,
      provider: result.provider,
      model: result.model,
      requestId: result.requestId,
      status: result.status,
      sha256: downloaded.sha256,
      warnings: [],
    }
    if (result.notice !== undefined) value.warnings.push(result.notice)

    const folder = String(cfg.workspaceFolder ?? DEFAULT_WORKSPACE_FOLDER).replace(/^[/\\]+/, '')
    // A workbench job may run with no request context, where `process.cwd()` is
    // the harness's own launch directory rather than the user's project. The
    // session's working directory is the honest root when one is known; the
    // attachment already holds the durable copy either way.
    const workspaceRoot = workbenchRoot(workflow)
    try {
      const saved = await moveIntoWorkspace({
        tempPath: downloaded.path,
        tempDir: downloaded.dir,
        workspaceRoot,
        folder: folder.length > 0 ? folder : DEFAULT_WORKSPACE_FOLDER,
        stem,
        mediaType: downloaded.mediaType,
        signal,
      })
      const rel = relative(workspaceRoot, saved)
      value.savedTo = rel.length > 0 && !rel.startsWith('..') ? rel.split(sep).join('/') : saved
    } catch (error) {
      await rm(downloaded.dir, { recursive: true, force: true }).catch(() => {})
      value.warnings.push(`工作区存盘失败：${error instanceof Error ? error.message : String(error)}`)
    }
    // The gallery is the clip history the conversation tab lists; a workbench
    // scene belongs there too, so a finished shot list stays browsable.
    await rememberClip({
      attachment,
      name: clipName,
      mediaType: downloaded.mediaType,
      bytes: downloaded.bytes,
      provider: result.provider,
      model: result.model,
      status: result.status,
      requestId: result.requestId,
      prompt,
      sha256: downloaded.sha256,
      ...value.savedTo === undefined ? {} : { savedTo: value.savedTo },
      durationSeconds: node.durationSeconds,
    }, { workspaceRoot: workbenchRoot(workflow) }).catch(() => {})
    return value
  }

  /** Extract and cache one join frame for a finished run. */
  const workbenchTail = async ({ workflow, nodeId, run, skipFrames, signal }, { attachments = ctx.attachments } = {}) => {
    signal?.throwIfAborted?.()
    const source = await resolveRunPath(run, attachments, workbenchRoot(workflow))
    if (source === undefined) return { ok: false, error: '上游视频文件不可用' }
    await ensureTailsDir()
    const target = tailPathOf(nodeId, run.id)
    const extracted = await ffmpeg.extractTailFrame(source, target, {
      skipFrames,
      config: current(),
    })
    await pruneTails().catch(() => {})
    return extracted
  }

  // The workbench job runner owns sequencing; this module owns the outside
  // world it talks to.
  //
  // A job outlives the HTTP request that started it, and `ctx.<service>` is a
  // per-fiber proxy: touching it from a detached promise throws "cannot get
  // required service in inactive context". So the service objects are captured
  // here, once, while apply is still active, and only their own methods are
  // called later.
  const jobAttachments = ctx.attachments
  const jobCredentialService = ctx.credentials
  const jobCredentials = async (refName) => {
    const ref = typeof refName === 'string' ? refName.trim() : ''
    if (ref.length === 0) return undefined
    const resolved = await jobCredentialService.resolve(ref).catch(() => undefined)
    const value = resolved?.value?.trim() ?? ''
    return value.length > 0 ? value : undefined
  }
  const workbenchRunner = createWorkbenchRunner({
    load: (id) => readWorkflow(id),
    save: (workflow) => saveWorkflow(workflow),
    generate: (request) => workbenchGenerate(request, { attachments: jobAttachments, credentials: jobCredentials }),
    tail: (request) => workbenchTail(request, { attachments: jobAttachments }),
    resolveAsset: (asset) => resolveAssetPath(asset, jobAttachments, workbenchRoot(undefined)),
    workspaceRoot: (workflow) => workbenchRoot(workflow),
    config: current,
    logger: ctx.logger,
  })

  const invalidate = (workflow, nodeId, reason) => workbenchModel.invalidateDownstream(workflow, nodeId, reason)

  /** One generation, shared by both generating tools. */
  const generateOne = async (args, exec) => {
    const cfg = current()
    const provider = typeof args.provider === 'string' && args.provider.trim().length > 0
      ? args.provider.trim()
      : String(cfg.provider ?? 'seedance')
    if (!PROVIDERS.includes(provider)) {
      throw new Error(`unsupported video provider "${provider}"; supported: ${PROVIDERS.join(', ')}`)
    }
    const workspaceRoot = exec.agent?.session.header.cwd
    if (workspaceRoot !== undefined) knownWorkspaceRoots.add(workspaceRoot)

    const maxImageBytes = ctx.attachments.imageLimits.maxImageBytes
    const firstFrame = args.first_frame_path === undefined ? undefined : await readFrame(args.first_frame_path, { workspaceRoot, maxImageBytes })
    const lastFrame = args.last_frame_path === undefined ? undefined : await readFrame(args.last_frame_path, { workspaceRoot, maxImageBytes })

    const result = await runProvider(provider, {
      config: cfg,
      request: {
        prompt: args.prompt,
        model: args.model,
        duration: args.duration,
        aspectRatio: args.aspect_ratio,
        resolution: args.resolution,
        negativePrompt: args.negative_prompt,
        seed: args.seed,
        watermark: args.watermark,
        quality: args.quality,
        withAudio: args.with_audio,
        firstFrame,
        lastFrame,
      },
      credentials: (refName) => resolveSecret(ctx, refName),
      signal: exec.signal,
      intervalMs: cfg.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
      timeoutMs: cfg.taskTimeoutMs ?? DEFAULT_TASK_TIMEOUT_MS,
    })

    const stem = stemOf(args.prompt, args.name)
    const downloaded = await streamDownload({
      url: result.videoUrl,
      headers: result.downloadHeaders,
      signal: exec.signal,
      maxBytes: cfg.maxVideoBytes ?? DEFAULT_MAX_VIDEO_BYTES,
      declaredName: `${stem}.mp4`,
    })

    const clipName = `${stem}${extensionOf(downloaded.mediaType)}`
    const attachment = await ctx.attachments.saveFileStream({
      data: fileChunks(downloaded.path),
      signal: exec.signal,
      name: clipName,
    })

    const value = {
      attachment,
      name: clipName,
      mediaType: downloaded.mediaType,
      bytes: downloaded.bytes,
      provider: result.provider,
      model: result.model,
      status: result.status,
      requestId: result.requestId,
      prompt: args.prompt,
      sha256: downloaded.sha256,
    }
    if (args.duration !== undefined) value.durationSeconds = Number(args.duration)
    if (args.aspect_ratio !== undefined) value.aspectRatio = String(args.aspect_ratio)
    if (result.notice !== undefined) value.notice = result.notice

    if (cfg.saveToWorkspace === false || workspaceRoot === undefined) {
      await rm(downloaded.dir, { recursive: true, force: true }).catch(() => {})
      await rememberClip(value, { workspaceRoot })
      return value
    }

    const folder = String(cfg.workspaceFolder ?? DEFAULT_WORKSPACE_FOLDER).replace(/^[/\\]+/, '')
    try {
      const saved = await moveIntoWorkspace({
        tempPath: downloaded.path,
        tempDir: downloaded.dir,
        workspaceRoot,
        folder: folder.length > 0 ? folder : DEFAULT_WORKSPACE_FOLDER,
        stem,
        mediaType: downloaded.mediaType,
        signal: exec.signal,
      })
      const rel = relative(workspaceRoot, saved)
      value.savedTo = rel.length > 0 && !rel.startsWith('..') ? rel.split(sep).join('/') : saved
    } catch (error) {
      exec.signal.throwIfAborted()
      await rm(downloaded.dir, { recursive: true, force: true }).catch(() => {})
      value.saveError = error instanceof Error ? error.message : String(error)
    }
    await rememberClip(value, { workspaceRoot })
    return value
  }

  /**
   * Add one finished clip to the gallery index.
   *
   * The index is best effort: a gallery write never fails a generation that
   * already produced bytes, so a read-only harness home still returns the clip.
   */
  const rememberClip = async (value, { workspaceRoot }) => {
    try {
      await recordClip({
        attachmentId: value.attachment?.attachmentId,
        name: value.name,
        mediaType: value.mediaType,
        bytes: value.bytes,
        provider: value.provider,
        model: value.model,
        status: value.status,
        requestId: value.requestId,
        prompt: value.prompt,
        sha256: value.sha256,
        ...value.savedTo === undefined ? {} : { savedTo: value.savedTo },
        ...value.durationSeconds === undefined ? {} : { durationSeconds: value.durationSeconds },
        ...value.aspectRatio === undefined ? {} : { aspectRatio: value.aspectRatio },
        ...workspaceRoot === undefined ? {} : { workspaceRoot },
        createdAt: new Date().toISOString(),
      })
    } catch (error) {
      ctx.logger?.warn?.(`dsh-video-gen: could not index the clip for the gallery: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  ctx.effect(() => ctx.tools.register(makeTool({
    name: 'generate_video',
    description: 'Generate one video clip with a configured video provider (Kling, Seedance, MiniMax Hailuo, Zhipu CogVideoX, Google Veo, OpenAI Sora, Alibaba Wan, Runway, or an OpenAI-compatible relay). Write a complete shot prompt: subject, action, camera movement, and lighting, with one action per clip. Supply first_frame_path for image-to-video so a character stays consistent across a shot list. The clip becomes a durable attachment and is also saved under the session workspace so ffmpeg can concatenate the shot list. Generation polls the provider for minutes; let the call finish instead of re-submitting.',
    parameters: {
      prompt: {
        type: 'string',
        required: true,
        description: 'Complete shot description: subject, action, camera movement, and lighting. One action per clip; a scene change belongs in the next call.',
      },
      ...SHARED_PARAMETERS,
    },
    output: {
      schema: CLIP_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: renderVideo(value) }],
      presentationMeta: (_args, value) => ({ kind: 'dsh-video-gen', videos: [presentationEntry(value)] }),
    },
    async execute(args, exec) {
      return generateOne(args, exec)
    },
  }), {}), 'dsh-video-gen: generate_video tool')

  ctx.effect(() => ctx.tools.register(makeTool({
    name: 'generate_videos',
    description: `Generate several video clips in one call, one per prompt, in order (1-${String(MAX_BATCH)}). Use it for a shot list; prefer generate_video for a single clip. Clips generate sequentially and a failed item is reported in the failures list without aborting the rest. Provider, model, ratio, and resolution apply to every item, and \`name\` becomes a per-clip prefix.`,
    parameters: {
      prompts: {
        type: 'array',
        required: true,
        items: { type: 'string' },
        description: `Ordered complete shot prompts; one clip per entry (1-${String(MAX_BATCH)}).`,
      },
      ...SHARED_PARAMETERS,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          videos: { type: 'array', required: true, items: CLIP_SCHEMA },
          failures: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                index: { type: 'integer', required: true },
                prompt: { type: 'string', required: true },
                error: { type: 'string', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderBatch(value) }],
      presentationMeta: (_args, value) => ({
        kind: 'dsh-video-gen-batch',
        videos: value.videos.map((clip) => presentationEntry(clip)),
      }),
    },
    async execute(args, exec) {
      if (args.prompts.length === 0) throw new Error('generate_videos requires at least one prompt')
      if (args.prompts.length > MAX_BATCH) {
        throw new Error(`generate_videos accepts at most ${String(MAX_BATCH)} prompts per call (got ${String(args.prompts.length)}); split the shot list into several calls`)
      }
      const videos = []
      const failures = []
      for (const [index, prompt] of args.prompts.entries()) {
        if (exec.signal.aborted) {
          failures.push({ index, prompt, error: 'cancelled before this clip started' })
          continue
        }
        try {
          // A bad item is one failed clip: it is reported and the rest still run.
          assertPrompt(prompt, `prompts[${String(index)}]`)
        } catch (error) {
          failures.push({ index, prompt, error: error instanceof Error ? error.message : String(error) })
          continue
        }
        try {
          const value = await generateOne({
            prompt,
            ...args.provider === undefined ? {} : { provider: args.provider },
            ...args.model === undefined ? {} : { model: args.model },
            ...args.duration === undefined ? {} : { duration: args.duration },
            ...args.aspect_ratio === undefined ? {} : { aspect_ratio: args.aspect_ratio },
            ...args.resolution === undefined ? {} : { resolution: args.resolution },
            ...args.negative_prompt === undefined ? {} : { negative_prompt: args.negative_prompt },
            ...args.seed === undefined ? {} : { seed: args.seed },
            ...args.watermark === undefined ? {} : { watermark: args.watermark },
            ...args.quality === undefined ? {} : { quality: args.quality },
            ...args.with_audio === undefined ? {} : { with_audio: args.with_audio },
            ...args.first_frame_path === undefined ? {} : { first_frame_path: args.first_frame_path },
            ...args.last_frame_path === undefined ? {} : { last_frame_path: args.last_frame_path },
            ...args.name === undefined ? {} : { name: `${args.name}-${String(index + 1)}` },
          }, exec)
          videos.push({ ...value, prompt })
        } catch (error) {
          if (exec.signal.aborted) throw error
          failures.push({ index, prompt, error: error instanceof Error ? error.message : String(error) })
        }
      }
      return { videos, failures }
    },
  }), {}), 'dsh-video-gen: generate_videos tool')

  ctx.effect(() => ctx.tools.register(makeTool({
    name: 'video_providers',
    description: 'Report which video providers this deployment can call right now and which credential reference each one is missing. Use it before choosing a provider, or after a generation failed with a missing-key message.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          defaultProvider: { type: 'string', required: true },
          providers: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                provider: { type: 'string', required: true },
                label: { type: 'string', required: true },
                configured: { type: 'boolean', required: true },
                missing: { type: 'array', items: { type: 'string' } },
              },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `Default video provider: ${value.defaultProvider}.`,
          ...value.providers.map((entry) => `${entry.provider} (${entry.label}): ${entry.configured ? 'ready' : `missing ${(entry.missing ?? []).join(', ')}`}`),
        ].join('\n'),
      }],
    },
    async execute() {
      const cfg = current()
      const providers = []
      for (const provider of PROVIDERS) {
        const entry = await providerStatus(ctx, provider, cfg)
        // The tool's declared output has no `refs` field, so it stays out of the
        // canonical value and the settings route is the one that reports them.
        const { refs, ...rest } = entry
        providers.push(rest)
      }
      return { defaultProvider: String(cfg.provider ?? 'seedance'), providers }
    },
  }), {}), 'dsh-video-gen: video_providers tool')

  ctx.effect(() => ctx.tools.register(makeTool({
    name: 'video_models',
    description: 'List the model ids a video provider can be asked for: the configured default first, then the cached list, then the ids that provider documents. Use it before passing `model` to generate_video, instead of guessing a model name. Pass `refresh: true` to ask the provider for its live catalog when it publishes one.',
    parameters: {
      provider: {
        type: 'string',
        enum: PROVIDERS,
        description: 'Provider whose models to list. Omit to list every provider at once.',
      },
      refresh: {
        type: 'boolean',
        description: 'Ask the provider for its live model catalog instead of reading the cache. Only OpenAI-shaped providers and Veo publish one.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          providers: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                provider: { type: 'string', required: true },
                label: { type: 'string', required: true },
                effective: { type: 'string', required: true },
                models: { type: 'array', required: true, items: { type: 'string' } },
                source: { type: 'string' },
                cached: { type: 'boolean' },
                error: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.providers.map((entry) => {
          const head = `${entry.provider} (${entry.label}): ${entry.effective}`
          const list = entry.models.length === 0 ? 'no model list available' : entry.models.join(', ')
          return `${head}\n  ${list}${entry.error === undefined ? '' : `\n  (${entry.error})`}`
        }).join('\n'),
      }],
    },
    async execute(args) {
      const cfg = current()
      const wanted = typeof args.provider === 'string' && args.provider.trim().length > 0
        ? [args.provider.trim()]
        : CATALOG_ORDER
      const cache = await readModelCache().catch(() => ({}))
      const providers = []
      for (const provider of wanted) {
        if (!PROVIDERS.includes(provider)) {
          throw new Error(`unsupported video provider "${provider}"; supported: ${PROVIDERS.join(', ')}`)
        }
        const entry = catalogOf(provider)
        let list = modelOptionsOf(provider, { values: cfg, cache })
        let source = cache[provider]?.source
        let cached = cache[provider] !== undefined
        let error
        if (args.refresh === true) {
          try {
            const listed = await listModels(provider, {
              config: cfg,
              catalog: entry,
              resolve: (ref) => resolveSecret(ctx, ref),
            })
            if (Array.isArray(listed.models) && listed.models.length > 0) {
              const stored = await saveModelList(provider, listed.models, { source: 'live' }).catch(() => undefined)
              list = modelOptionsOf(provider, { values: cfg, cache: { [provider]: stored } })
              source = 'live'
              cached = stored !== undefined
            }
            if (listed.error !== undefined) error = listed.error
          } catch (caught) {
            error = caught instanceof Error ? caught.message : String(caught)
          }
        }
        const configured = typeof cfg[entry.modelField] === 'string' ? String(cfg[entry.modelField]).trim() : ''
        providers.push({
          provider,
          label: entry.label,
          effective: configured.length > 0 ? configured : String(entry.defaultModel ?? ''),
          models: list,
          ...source === undefined ? {} : { source },
          cached,
          ...error === undefined ? {} : { error },
        })
      }
      return { providers }
    },
  }), {}), 'dsh-video-gen: video_models tool')

  // Serve stored bytes back to the browser card; no provider credential reaches the page.
  ctx.inject(['webServer'], (webCtx) => {
    const admissionOf = () => {
      if (current().requireHostAdmission !== true) return undefined
      const connection = ctx.get('connection') ?? ctx.connection
      return typeof connection?.requestRejection === 'function' ? (request) => connection.requestRejection(request) : () => 503
    }
    /** Register one same-origin route behind the optional host admission check. */
    const register = (path, handler, label) => webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path,
      handler: async (req, res) => {
        const admission = admissionOf()
        const rejection = admission === undefined ? undefined : admission(req)
        if (rejection !== undefined) {
          res.writeHead(rejection, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: rejection === 401 ? 'unauthorized' : 'forbidden' }))
          return
        }
        try {
          await handler(req, res)
        } catch (error) {
          if (res.headersSent || res.writableEnded || res.destroyed) return
          res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
        }
      },
    }), label)
    register(VIDEO_ROUTE, (req, res) => serveVideo({ req, res, ctx, roots: knownWorkspaceRoots }), 'dsh-video-gen: clip route')
    register(GALLERY_ROUTE, (req, res) => serveGallery({ req, res, ctx }), 'dsh-video-gen: gallery route')
    register(SETTINGS_ROUTE, (req, res) => serveSettings({
      req,
      res,
      ctx,
      current,
      /** Persist the accepted fields and make them live for the next call. */
      commit: async (accepted) => {
        saved = { ...saved, ...accepted }
        await saveSettings(saved)
        return { values: current() }
      },
    }), 'dsh-video-gen: settings route')
    register(CATALOG_ROUTE, (req, res) => serveCatalog({ req, res, current }), 'dsh-video-gen: catalog route')
    register(PROBE_ROUTE, (req, res) => serveProbe({ req, res, ctx, current }), 'dsh-video-gen: probe route')
    register(MODELS_ROUTE, (req, res) => serveModels({ req, res, ctx, current }), 'dsh-video-gen: models route')
    register(CREDENTIALS_ROUTE, (req, res) => serveCredentials({ req, res, ctx, current }), 'dsh-video-gen: credentials route')

    // The workbench: documents, materials, jobs, join frames, and composition.
    // Its handlers live in their own module so the offline suite can mount them
    // against stubs instead of a live web server.
    const workbench = createWorkbenchHandlers({
      ctx,
      runner: workbenchRunner,
      ffmpeg,
      workbenchModel,
      invalidate,
      current,
      ffmpegStatus: undefined,
      routes: {
        workbench: WORKBENCH_ROUTE,
        asset: WORKBENCH_ASSET_ROUTE,
        image: WORKBENCH_IMAGE_ROUTE,
        job: WORKBENCH_JOB_ROUTE,
        tail: WORKBENCH_TAIL_ROUTE,
        export: WORKBENCH_EXPORT_ROUTE,
      },
      resolveAsset: (asset) => resolveAssetPath(asset, jobAttachments),
      resolveRunPath: (run) => resolveRunPath(run),
      saveExport: async (path, name) => {
        const handle = await open(path, 'r')
        try {
          return await ctx.attachments.saveFileStream({
            data: fileChunks(path),
            name,
          })
        } finally {
          await handle.close().catch(() => {})
        }
      },
    })
    for (const route of workbench.routes) {
      register(route.path, route.handler, `dsh-video-gen: ${route.path}`)
    }
  })
}

/** Answer one GET/HEAD for a stored clip, preferring the durable attachment over a workspace path. */
async function serveVideo({ req, res, ctx, roots }) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' })
    res.end()
    return
  }
  const url = new URL(req.url ?? '', 'http://localhost')
  const refId = url.searchParams.get('ref')
  if (refId !== null && refId.length > 0) {
    await serveAttachment({ req, res, ctx, refId, clipName: url.searchParams.get('name') ?? 'clip.mp4' })
    return
  }
  const requested = url.searchParams.get('path')
  if (requested === null || requested.length === 0) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('missing ref or path')
    return
  }
  const target = resolveWithinRoots(roots, requested)
  if (target === undefined) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('path outside the session workspace')
    return
  }
  const info = await stat(target).catch(() => undefined)
  if (info === undefined || !info.isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not a file')
    return
  }
  const mediaType = videoMediaType(undefined, target)
  const range = parseRange(req.headers.range, info.size)
  if (range === undefined) {
    res.writeHead(200, {
      'content-type': mediaType,
      'content-length': String(info.size),
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=3600',
    })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    await pipeline(createReadStream(target), res)
    return
  }
  const length = range.end - range.start + 1
  res.writeHead(206, {
    'content-type': mediaType,
    'content-length': String(length),
    'content-range': `bytes ${String(range.start)}-${String(range.end)}/${String(info.size)}`,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  await pipeline(createReadStream(target, { start: range.start, end: range.end }), res)
}

/** Stream one durable attachment back to the browser, letting the backend verify its bytes. */
async function serveAttachment({ req, res, ctx, refId, clipName }) {
  res.writeHead(200, {
    'content-type': videoMediaType(undefined, clipName),
    'accept-ranges': 'none',
    'cache-control': 'private, max-age=3600',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  try {
    // The store verifies stored bytes against the reference, so a zero byte count
    // here is a probe it rejects instead of a way to serve unverified data.
    for await (const chunk of ctx.attachments.readFileStream({ attachmentId: refId, name: clipName, bytes: 0 })) {
      if (res.destroyed) return
      res.write(chunk)
    }
    res.end()
  } catch (error) {
    res.destroy(error instanceof Error ? error : new Error(String(error)))
  }
}

/** Read a JSON request body with a byte budget. */
async function readJsonBody(req, maxBytes = 262144) {
  const chunks = []
  let bytes = 0
  // A caller that already consumed the stream, or a bare test double, may have
  // no body to iterate; an empty object is then the honest answer.
  if (req !== null && typeof req === 'object' && typeof req[Symbol.asyncIterator] === 'function') {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.byteLength
      if (bytes > maxBytes) throw new Error('request body too large')
      chunks.push(buffer)
    }
  }
  if (bytes === 0) return {}
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : {}
}

/** Write one JSON response. */
function sendJson(res, status, value) {
  if (res.headersSent || res.writableEnded || res.destroyed) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

/** Answer the gallery index, and the record-delete request the page sends. */
async function serveGallery({ req, res, ctx }) {
  if (req.method === 'GET') {
    const state = await readState()
    const providers = []
    for (const clip of state.clips) {
      if (typeof clip.provider === 'string' && !providers.includes(clip.provider)) providers.push(clip.provider)
    }
    sendJson(res, 200, {
      clips: state.clips.map((clip) => ({
        key: clipKeyOf(clip),
        attachmentId: clip.attachmentId,
        name: clip.name,
        mediaType: clip.mediaType,
        bytes: clip.bytes,
        provider: clip.provider,
        model: clip.model,
        prompt: clip.prompt,
        savedTo: clip.savedTo,
        durationSeconds: clip.durationSeconds,
        aspectRatio: clip.aspectRatio,
        status: clip.status,
        createdAt: clip.createdAt,
      })),
      providers,
    })
    return
  }
  if (req.method === 'DELETE' || (req.method === 'POST' && new URL(req.url ?? '', 'http://localhost').searchParams.get('action') === 'delete')) {
    const url = new URL(req.url ?? '', 'http://localhost')
    // The key may arrive in the query (DELETE) or in the body (POST); only read
    // a body when the query did not already name the entry.
    const fromQuery = url.searchParams.get('key')
    const body = fromQuery === null && req.method === 'POST' ? await readJsonBody(req) : {}
    const key = fromQuery !== null && fromQuery.length > 0
      ? fromQuery
      : typeof body.key === 'string' && body.key.length > 0 ? body.key : undefined
    if (key === undefined) {
      sendJson(res, 400, { error: 'missing clip key' })
      return
    }
    const removed = await removeClip(key)
    if (removed === undefined) {
      sendJson(res, 404, { error: 'no such clip in the gallery' })
      return
    }
    // Removing the index entry keeps the attachment and the workspace file:
    // the gallery is a view, not the storage of record.
    sendJson(res, 200, { removed: clipKeyOf(removed), keptFile: removed.savedTo ?? null })
    return
  }
  res.writeHead(405, { allow: 'GET, POST, DELETE' })
  res.end()
}

/**
 * Answer the provider settings page: one read of the merged values plus the
 * readiness of every provider, and one write that persists the fields it owns.
 *
 * A write goes through `commit`, which the plugin passes so the saved values
 * replace the in-memory snapshot the tools read on their next call.
 */
async function serveSettings({ req, res, ctx, current, commit }) {
  if (req.method === 'GET') {
    const values = current()
    const providers = []
    for (const provider of PROVIDERS) providers.push(await providerStatus(ctx, provider, values))
    const credentials = await credentialState(ctx, values)
    const modelCache = await readModelCache().catch(() => ({}))
    sendJson(res, 200, {
      values,
      providers,
      catalog: catalogPayload(values, modelCache),
      catalogOrder: CATALOG_ORDER,
      credentials,
      modelCache,
      // The page shows which file it writes, so an edit is never a mystery.
      statePath: statePath(),
    })
    return
  }
  if (req.method === 'POST' || req.method === 'PUT') {
    const body = await readJsonBody(req)
    const patch = typeof body.values === 'object' && body.values !== null && !Array.isArray(body.values) ? body.values : {}
    const accepted = {}
    for (const [key, value] of Object.entries(patch)) {
      // Only fields this plugin declares are accepted; an unknown key is a
      // client bug, not something to persist into the state document.
      if (!Object.hasOwn(CONFIG_DEFAULTS, key)) {
        sendJson(res, 400, { error: `unknown setting "${key}"`, accepted: Object.keys(CONFIG_DEFAULTS) })
        return
      }
      accepted[key] = value
    }
    const written = await commit(accepted)
    const values = written.values
    const providers = []
    for (const provider of PROVIDERS) providers.push(await providerStatus(ctx, provider, values))
    const credentials = await credentialState(ctx, values)
    const modelCache = await readModelCache().catch(() => ({}))
    sendJson(res, 200, {
      values,
      providers,
      catalog: catalogPayload(values, modelCache),
      modelCache,
      credentials,
      saved: Object.keys(accepted),
      statePath: statePath(),
    })
    return
  }
  res.writeHead(405, { allow: 'GET, POST, PUT' })
  res.end()
}

/**
 * The graphical catalog: every provider with its fields already filled in from
 * the merged config, plus the per-provider credential state.
 *
 * The page renders selects and inputs from this payload, so a provider added to
 * `lib/catalog.js` appears without a client change.
 */
async function serveCatalog({ req, res, current }) {
  if (req.method !== 'GET') {
    res.writeHead(405, { allow: 'GET' })
    res.end()
    return
  }
  const values = current()
  const modelCache = await readModelCache().catch(() => ({}))
  sendJson(res, 200, {
    providers: catalogPayload(values, modelCache),
    order: CATALOG_ORDER,
    values: {
      provider: values.provider,
      defaultAspectRatio: values.defaultAspectRatio,
      workspaceFolder: values.workspaceFolder,
      saveToWorkspace: values.saveToWorkspace,
      pollIntervalMs: values.pollIntervalMs,
      taskTimeoutMs: values.taskTimeoutMs,
      maxVideoBytes: values.maxVideoBytes,
      requireHostAdmission: values.requireHostAdmission,
    },
    fields: Object.keys(CONFIG_DEFAULTS),
    providerFields: [...catalogConfigFields()],
    modelCache,
    // One picker-ready option list per provider, so the client never has to
    // re-derive the merge order or guess what a blank model means.
    modelOptions: Object.fromEntries(CATALOG_ORDER.map((provider) => [
      provider,
      modelOptionsOf(provider, { values, cache: modelCache }),
    ])),
  })
}

/** Read the credential reference named by one provider field, honouring a blank override. */
function refFieldOf(config, field, fallback) {
  const configured = typeof config?.[field] === 'string' ? String(config[field]).trim() : ''
  return configured.length > 0 ? configured : fallback
}

/** Describe one reference, tolerating hosts whose credential service is read-only. */
async function describeRef(ctx, ref) {
  if (typeof ctx.credentials?.describe === 'function') {
    try {
      const info = await ctx.credentials.describe(ref)
      return {
        configured: info?.configured === true,
        masked: typeof info?.masked === 'string' ? info.masked : undefined,
        source: typeof info?.source === 'string' ? info.source : undefined,
        writable: info?.writable !== false,
      }
    } catch {
      // Fall through to the resolve-based answer below.
    }
  }
  const resolved = await resolveSecret(ctx, ref).catch(() => undefined)
  return {
    configured: resolved !== undefined,
    masked: resolved === undefined ? undefined : maskSecret(resolved),
    source: undefined,
    writable: typeof ctx.credentials?.set === 'function',
  }
}

/** A masked preview of a secret: its length and last four characters, never the value. */
function maskSecret(value) {
  const text = String(value)
  if (text.length <= 4) return '••••'
  return `${'•'.repeat(Math.min(12, text.length - 4))}${text.slice(-4)}`
}

/**
 * Describe every credential reference this plugin can write, so the page can
 * show "configured / missing" without ever seeing a secret.
 */
async function credentialState(ctx, values) {
  const out = {}
  for (const provider of CATALOG_ORDER) {
    const entry = catalogOf(provider)
    const refs = []
    for (const keyField of entry.keyFields ?? []) {
      const ref = refFieldOf(values, keyField.field, keyField.ref)
      refs.push({
        field: keyField.field,
        ref,
        defaultRef: keyField.ref,
        label: keyField.label,
        ...await describeRef(ctx, ref),
      })
    }
    out[provider] = refs
  }
  return out
}

/**
 * Test one provider's credential, or its whole configuration, without spending
 * a render. `POST {provider, kind}` where kind is `credential` or `config`.
 */
async function serveProbe({ req, res, ctx, current }) {
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' })
    res.end()
    return
  }
  const body = await readJsonBody(req)
  const provider = typeof body.provider === 'string' ? body.provider.trim() : ''
  if (!PROVIDERS.includes(provider)) {
    sendJson(res, 400, { error: `unknown provider "${provider}"`, providers: PROVIDERS })
    return
  }
  const values = current()
  const entry = catalogOf(provider)
  const startedAt = Date.now()
  try {
    const result = await probeProvider(provider, {
      config: values,
      catalog: entry,
      resolve: (ref) => resolveSecret(ctx, ref),
    })
    sendJson(res, 200, {
      provider,
      kind: body.kind === 'config' ? 'config' : 'credential',
      ok: result.ok === true,
      detail: result.kind ?? '',
      status: result.status ?? null,
      message: typeof result.detail === 'string' ? result.detail : '',
      endpoint: result.endpoint ?? '',
      elapsedMs: Date.now() - startedAt,
    })
  } catch (error) {
    sendJson(res, 200, {
      provider,
      kind: 'credential',
      ok: false,
      detail: 'config',
      status: null,
      message: error instanceof Error ? error.message : String(error),
      endpoint: '',
      elapsedMs: Date.now() - startedAt,
    })
  }
}

/**
 * The model list for one provider, cached on disk.
 *
 * `GET` answers from the cache when one exists and fetches only on `refresh=1`;
 * a live answer is written back so the picker survives a reload. `POST` pins a
 * list by hand (`{provider, models: [...]}`) or forgets one
 * (`{provider, action: 'clear'}`), which is how a user keeps a private alias the
 * vendor never publishes.
 */
async function serveModels({ req, res, ctx, current }) {
  const url = new URL(req.url ?? '', 'http://localhost')
  const fromQuery = String(url.searchParams.get('provider') ?? '').trim()

  if (req.method === 'POST') {
    const body = await readJsonBody(req)
    const provider = typeof body.provider === 'string' && body.provider.trim().length > 0 ? body.provider.trim() : fromQuery
    if (!PROVIDERS.includes(provider)) {
      sendJson(res, 400, { error: `unknown provider "${provider}"`, providers: PROVIDERS })
      return
    }
    const action = typeof body.action === 'string' ? body.action.trim() : ''
    if (action === 'clear') {
      const removed = await clearModelList(provider).catch(() => false)
      sendJson(res, 200, { provider, cleared: removed, models: [] })
      return
    }
    if (!Array.isArray(body.models)) {
      sendJson(res, 400, { error: 'models must be an array of model ids', provider })
      return
    }
    const stored = await saveModelList(provider, body.models, { source: 'manual' }).catch(() => undefined)
    sendJson(res, 200, {
      provider,
      supported: true,
      models: stored?.models ?? [],
      cached: true,
      fetchedAt: stored?.fetchedAt,
      source: stored?.source ?? 'manual',
    })
    return
  }
  if (req.method !== 'GET') {
    res.writeHead(405, { allow: 'GET, POST' })
    res.end()
    return
  }
  const provider = fromQuery
  if (!PROVIDERS.includes(provider)) {
    sendJson(res, 400, { error: `unknown provider "${provider}"`, providers: PROVIDERS })
    return
  }
  const refresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true'
  const values = current()

  if (!refresh) {
    const cached = await readModelList(provider).catch(() => undefined)
    if (cached !== undefined) {
      sendJson(res, 200, {
        provider,
        supported: true,
        models: cached.models,
        cached: true,
        fetchedAt: cached.fetchedAt,
        source: cached.source ?? 'live',
      })
      return
    }
  }

  let listed
  try {
    listed = await listModels(provider, {
      config: values,
      catalog: catalogOf(provider),
      resolve: (ref) => resolveSecret(ctx, ref),
    })
  } catch (error) {
    sendJson(res, 200, {
      provider,
      supported: false,
      models: [],
      cached: false,
      error: error instanceof Error ? error.message : String(error),
    })
    return
  }

  const models = Array.isArray(listed.models) ? listed.models : []
  // Only a real answer is worth remembering: an empty list with an error is a
  // transient refusal, not "this provider has no models".
  const stored = listed.supported === true && models.length > 0 && listed.error === undefined
    ? await saveModelList(provider, models, { source: 'live' }).catch(() => undefined)
    : undefined
  sendJson(res, 200, {
    provider,
    supported: listed.supported === true,
    models: stored?.models ?? models,
    cached: stored !== undefined,
    ...stored === undefined ? {} : { fetchedAt: stored.fetchedAt, source: stored.source },
    ...listed.error === undefined ? {} : { error: listed.error },
  })
}

/**
 * Read and write credential references from the settings page.
 *
 * `GET` describes every reference; `POST {ref, value}` stores one value and
 * `POST {ref, action: 'unset'}` removes it. A secret travels in one direction
 * only: no read path returns it, and the response carries just the new state.
 */
async function serveCredentials({ req, res, ctx, current }) {
  if (req.method === 'GET') {
    sendJson(res, 200, { credentials: await credentialState(ctx, current()) })
    return
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'GET, POST' })
    res.end()
    return
  }
  const body = await readJsonBody(req)
  const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
  if (ref.length === 0) {
    sendJson(res, 400, { error: 'a credential reference name is required' })
    return
  }
  if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(ref)) {
    sendJson(res, 400, { error: `"${ref}" is not a usable credential reference name` })
    return
  }
  const action = typeof body.action === 'string' ? body.action.trim() : 'set'
  try {
    if (action === 'unset' || action === 'clear') {
      await ctx.credentials.unset(ref)
      sendJson(res, 200, { ref, cleared: true, credentials: await credentialState(ctx, current()) })
      return
    }
    const value = typeof body.value === 'string' ? body.value.trim() : ''
    if (value.length === 0) {
      sendJson(res, 400, { error: 'a non-empty credential value is required' })
      return
    }
    await ctx.credentials.set(ref, value)
    sendJson(res, 200, { ref, stored: true, credentials: await credentialState(ctx, current()) })
  } catch (error) {
    sendJson(res, 400, {
      ref,
      error: error instanceof Error ? error.message : String(error),
      credentials: await credentialState(ctx, current()),
    })
  }
}

export { PROVIDERS, PROVIDER_LABELS, PROVIDER_KEY_REFS, catalogConfigFields }

