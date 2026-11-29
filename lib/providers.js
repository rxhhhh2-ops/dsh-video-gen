/**
 * Video-provider adapters for dsh-video-gen.
 *
 * Every adapter owns the same three steps a vendor API documents: submit a
 * task, poll it to a terminal state, and return a downloadable URL plus the
 * headers that URL needs. Bytes are downloaded by the caller so one code path
 * owns byte limits, media-type checks and cancellation.
 *
 * @module dsh-video-gen/lib/providers
 */

import { createHmac } from 'node:crypto'

/** Provider ids accepted by the plugin config and the `provider` tool argument. */
export const PROVIDERS = [
  'kling',
  'seedance',
  'hailuo',
  'zhipu',
  'veo',
  'sora',
  'wan',
  'runway',
  'openai-compat',
]

/** Credential references each provider resolves, used for readiness reporting. */
export const PROVIDER_KEY_REFS = {
  kling: ['KLING_ACCESS_KEY', 'KLING_SECRET_KEY'],
  seedance: ['ARK_API_KEY'],
  hailuo: ['MINIMAX_API_KEY'],
  zhipu: ['ZHIPUAI_API_KEY'],
  veo: ['GOOGLE_API_KEY'],
  sora: ['OPENAI_API_KEY'],
  wan: ['DASHSCOPE_API_KEY'],
  runway: ['RUNWAY_API_KEY'],
  'openai-compat': ['DSH_VIDEO_GEN_COMPAT_KEY'],
}

/** Names used in model-facing text and settings. */
export const PROVIDER_LABELS = {
  kling: 'Kling',
  seedance: 'Seedance (Volcengine Ark)',
  hailuo: 'MiniMax Hailuo',
  zhipu: 'Zhipu CogVideoX',
  veo: 'Google Veo',
  sora: 'OpenAI Sora',
  wan: 'Alibaba Wan (DashScope)',
  runway: 'Runway',
  'openai-compat': 'OpenAI-compatible relay',
}

const DEFAULT_BASE_URLS = {
  kling: 'https://api.klingai.com',
  seedance: 'https://ark.cn-beijing.volces.com/api/v3',
  hailuo: 'https://api.minimaxi.com',
  zhipu: 'https://open.bigmodel.cn/api/paas/v4',
  veo: 'https://generativelanguage.googleapis.com',
  sora: 'https://api.openai.com/v1',
  wan: 'https://dashscope.aliyuncs.com',
  runway: 'https://api.dev.runwayml.com/v1',
  'openai-compat': '',
}

const DEFAULT_MODELS = {
  kling: 'kling-v2-1',
  seedance: 'doubao-seedance-1-0-pro-250528',
  hailuo: 'MiniMax-Hailuo-2.3',
  zhipu: 'cogvideox-3',
  veo: 'veo-3.1-generate-preview',
  sora: 'sora-2',
  wan: 'wan2.2-t2v-plus',
  runway: 'gen4_turbo',
  'openai-compat': 'sora-2',
}

/** Terminal status vocabularies differ per vendor; these sets hide the difference. */
const OK_STATUS = new Set(['succeed', 'succeeded', 'success', 'completed', 'done', 'SUCCESS', 'SUCCEEDED', 'Success'])
const BAD_STATUS = new Set(['failed', 'fail', 'error', 'cancelled', 'canceled', 'FAILED', 'FAIL', 'Fail'])

/** True when a vendor status string means "task finished successfully". */
export function isOkay(status) {
  return typeof status === 'string' && OK_STATUS.has(status)
}

/** True when a vendor status string means "task failed". */
export function isFailed(status) {
  return typeof status === 'string' && BAD_STATUS.has(status)
}

function trimBase(url) {
  return String(url).replace(/\/+$/, '')
}

function api(base, path) {
  return `${trimBase(base)}${path}`
}

function b64(bytes) {
  return Buffer.from(bytes).toString('base64')
}

function dataUri(frame) {
  return `data:${frame.mediaType};base64,${b64(frame.data)}`
}

function record(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined
}

/** Build the cancellation error carried by an aborted signal. */
function abortError(signal) {
  const reason = signal?.reason
  return reason instanceof Error ? reason : new Error('video generation cancelled')
}

/** Abortable sleep: polling must stop the moment the call is cancelled. */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError(signal))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Extract the vendor's own error sentence from an error body. */
function messageOf(body, status) {
  const held = record(body)
  for (const candidate of [
    held?.error?.message,
    held?.error_description,
    held?.error,
    held?.message,
    held?.base_resp?.status_msg,
    held?.data?.task_status_msg,
    held?.output?.message,
    held?.failure,
    held?.failure_reason,
  ]) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate.trim()
  }
  return `HTTP ${String(status)}`
}

/**
 * One JSON or multipart request/response, with vendor error text preserved for
 * the model. A `FormData` body is passed through untouched so `fetch` writes
 * its own multipart boundary; only plain objects are JSON-encoded.
 */
async function httpJson(url, { method = 'GET', headers = {}, body, signal, timeoutMs = 180000 } = {}) {
  const controller = new AbortController()
  const onAbort = () => controller.abort(abortError(signal))
  if (signal?.aborted) onAbort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(
    () => controller.abort(new Error(`provider request timed out after ${String(timeoutMs)}ms: ${method} ${url}`)),
    timeoutMs,
  )
  let payload
  if (body === undefined) payload = undefined
  else if (typeof body === 'string' || body instanceof FormData || body instanceof URLSearchParams || body instanceof Uint8Array) payload = body
  else payload = JSON.stringify(body)
  try {
    const response = await fetch(url, {
      method,
      headers,
      ...payload === undefined ? {} : { body: payload },
      signal: controller.signal,
      redirect: 'follow',
    })
    const text = await response.text()
    let parsed
    try {
      parsed = text.length === 0 ? undefined : JSON.parse(text)
    } catch {
      parsed = undefined
    }
    if (!response.ok) {
      throw new Error(`${hostOf(url)} request failed: ${messageOf(parsed, response.status)} —${text.slice(0, 600)}`)
    }
    if (parsed === undefined) throw new Error(`${hostOf(url)} returned a non-JSON response: ${text.slice(0, 300)}`)
    return parsed
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** The host a request targets, for error text that names the right vendor. */
function hostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return 'provider'
  }
}

/**
 * Poll one task until it reports a terminal status or the budget expires.
 * `read` maps each response to { status, payload?, reason? }; a payload on an
 * okay status is the finished value.
 */
async function poll({ url, headers = {}, read, label, intervalMs, timeoutMs, signal }) {
  const started = Date.now()
  let lastStatus = 'unknown'
  let attempts = 0
  while (true) {
    if (signal?.aborted) throw abortError(signal)
    const body = await httpJson(url, { headers, signal })
    const observed = read(body)
    attempts += 1
    if (typeof observed.status === 'string') lastStatus = observed.status
    if (isOkay(observed.status) && observed.payload !== undefined) {
      return { value: observed.payload, status: lastStatus, attempts, elapsedMs: Date.now() - started }
    }
    if (isFailed(observed.status)) {
      throw new Error(`${label} task failed (${lastStatus}): ${String(observed.reason ?? 'no reason given')}`)
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`${label} task did not finish within ${String(Math.round(timeoutMs / 1000))}s (last status: ${lastStatus})`)
    }
    await sleep(intervalMs, signal)
  }
}

/** Snap a requested duration onto the lengths one provider offers. */
function clampDuration(value, allowed, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return { value: fallback, notice: undefined }
  if (allowed.includes(number)) return { value: number, notice: undefined }
  const nearest = allowed.reduce((best, candidate) => (Math.abs(candidate - number) < Math.abs(best - number) ? candidate : best), allowed[0])
  return {
    value: nearest,
    notice: `the requested ${String(number)}s duration is not offered by this provider; ${String(nearest)}s was used (supported: ${allowed.map(String).join('/') + 's'})`,
  }
}

function ratioOrDefault(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.length > 0 ? text : fallback
}

function sizedOf(table, ratio, fallback) {
  return table[ratio] ?? table[fallback]
}

const ZHIPU_SIZES = { '16:9': '1920x1080', '9:16': '1080x1920', '1:1': '1024x1024', '4:3': '1440x1080', '3:4': '1080x1440' }
const SORA_SIZES = { '16:9': '1280x720', '9:16': '720x1280', '1:1': '720x720', '4:3': '1024x768', '3:4': '768x1024' }
const WAN_SIZES = { '16:9': '1920*1080', '9:16': '1080*1920', '1:1': '1440*1440', '4:3': '1632*1248', '3:4': '1248*1632' }
const RUNWAY_RATIOS = { '16:9': '1280:720', '9:16': '720:1280', '1:1': '960:960', '4:3': '1104:832', '3:4': '832:1104' }

/** Config key prefix for one provider's fields. */
function configKeyOf(kind) {
  return kind === 'openai-compat' ? 'compat' : kind
}

/** Resolve the base URL: configured value first, then the vendor default. */
function baseOf(kind, config) {
  const configured = typeof config?.[`${configKeyOf(kind)}BaseURL`] === 'string' ? String(config[`${configKeyOf(kind)}BaseURL`]).trim() : ''
  return configured.length > 0 ? trimBase(configured) : DEFAULT_BASE_URLS[kind]
}

/** Resolve the model: per-call request, then configured value, then vendor default. */
function modelOf(kind, config, request) {
  const requested = typeof request.model === 'string' ? request.model.trim() : ''
  if (requested.length > 0) return requested
  const configured = typeof config?.[`${configKeyOf(kind)}Model`] === 'string' ? String(config[`${configKeyOf(kind)}Model`]).trim() : ''
  return configured.length > 0 ? configured : DEFAULT_MODELS[kind]
}

/** Refuse a missing credential with the settings path the user needs. */
function requireKey(label, value, what) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length === 0) {
    throw new Error(`${label} requires ${what}; store it under Settings > Plugins > dsh-video-gen (or as the credential reference name shown there).`)
  }
  return text
}

/** Kling's HS256 token: the AK signs a short-lived JWT and the SK never leaves this process. */
export function klingJwt(accessKey, secretKey, ttlSeconds = 1800) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const payload = Buffer.from(JSON.stringify({ iss: accessKey, exp: now + ttlSeconds, nbf: now - 5 })).toString('base64url')
  const signature = createHmac('sha256', secretKey).update(`${header}.${payload}`).digest('base64url')
  return `${header}.${payload}.${signature}`
}

// ---------------------------------------------------------------------------
// Kling —AK/SK signed JWT, text2video or image2video, task poll.
// ---------------------------------------------------------------------------

async function runKling({ config, request, credentials, signal, intervalMs, timeoutMs }) {
  const base = baseOf('kling', config)
  const accessKey = requireKey(PROVIDER_LABELS.kling, await credentials(config.klingAccessKeyRef || 'KLING_ACCESS_KEY'), 'a Kling access key')
  const secretKey = requireKey(PROVIDER_LABELS.kling, await credentials(config.klingSecretKeyRef || 'KLING_SECRET_KEY'), 'a Kling secret key')
  const headers = { authorization: `Bearer ${klingJwt(accessKey, secretKey)}`, 'content-type': 'application/json' }
  const model = modelOf('kling', config, request)
  const duration = clampDuration(request.duration, [5, 10], 5)
  const body = {
    model_name: model,
    prompt: request.prompt,
    mode: request.quality === 'std' ? 'std' : 'pro',
    duration: String(duration.value),
    cfg_scale: 0.5,
  }
  if (typeof request.negativePrompt === 'string' && request.negativePrompt.trim().length > 0) body.negative_prompt = request.negativePrompt.trim()
  if (request.firstFrame !== undefined) {
    body.image = b64(request.firstFrame.data)
    if (request.lastFrame !== undefined) body.image_tail = b64(request.lastFrame.data)
  } else {
    body.aspect_ratio = ratioOrDefault(request.aspectRatio, config.defaultAspectRatio)
  }
  const path = request.firstFrame === undefined ? '/v1/videos/text2video' : '/v1/videos/image2video'
  const submitted = await httpJson(api(base, path), { method: 'POST', headers, body, signal })
  const taskId = record(record(submitted)?.data)?.task_id
  if (typeof taskId !== 'string' || taskId.length === 0) {
    throw new Error(`Kling did not return a task id: ${JSON.stringify(submitted).slice(0, 400)}`)
  }
  const polled = await poll({
    url: api(base, `${path}/${taskId}`),
    headers,
    label: 'Kling',
    intervalMs,
    timeoutMs,
    signal,
    read: (response) => {
      const data = record(record(response)?.data)
      const url = data?.task_result?.videos?.[0]?.url
      return {
        status: data?.task_status,
        payload: typeof url === 'string' && url.length > 0 ? url : undefined,
        reason: data?.task_status_msg,
      }
    },
  })
  return {
    provider: 'kling',
    model,
    requestId: taskId,
    videoUrl: polled.value,
    downloadHeaders: {},
    notice: duration.notice,
    status: polled.status,
  }
}

// ---------------------------------------------------------------------------
// Seedance —Volcengine Ark content-generation task.
// ---------------------------------------------------------------------------

async function runSeedance({ config, request, credentials, signal, intervalMs, timeoutMs }) {
  const base = baseOf('seedance', config)
  const apiKey = requireKey(PROVIDER_LABELS.seedance, await credentials(config.seedanceKeyRef || 'ARK_API_KEY'), 'an Ark API key')
  const headers = { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' }
  const model = modelOf('seedance', config, request)
  const duration = clampDuration(request.duration, [5, 10], 5)
  const content = [{ type: 'text', text: request.prompt }]
  if (request.firstFrame !== undefined) content.push({ type: 'image_url', image_url: { url: dataUri(request.firstFrame) }, role: 'first_frame' })
  if (request.lastFrame !== undefined) content.push({ type: 'image_url', image_url: { url: dataUri(request.lastFrame) }, role: 'last_frame' })
  const body = {
    model,
    content,
    ratio: ratioOrDefault(request.aspectRatio, config.defaultAspectRatio),
    duration: duration.value,
    resolution: request.resolution || config.seedanceResolution || '1080p',
  }
  if (typeof request.watermark === 'boolean') body.watermark = request.watermark
  if (Number.isInteger(request.seed)) body.seed = request.seed
  const submitted = await httpJson(api(base, '/contents/generations/tasks'), { method: 'POST', headers, body, signal })
  const taskId = record(submitted)?.id
  if (typeof taskId !== 'string' || taskId.length === 0) {
    throw new Error(`Seedance did not return a task id: ${JSON.stringify(submitted).slice(0, 400)}`)
  }
  const polled = await poll({
    url: api(base, `/contents/generations/tasks/${taskId}`),
    headers,
    label: 'Seedance',
    intervalMs,
    timeoutMs,
    signal,
    read: (response) => {
      const held = record(response)
      const url = record(held?.content)?.video_url
      return {
        status: held?.status,
        payload: typeof url === 'string' && url.length > 0 ? url : undefined,
        reason: record(held?.error)?.message ?? held?.failure_reason,
      }
    },
  })
  return {
    provider: 'seedance',
    model,
    requestId: taskId,
    videoUrl: polled.value,
    downloadHeaders: {},
    notice: duration.notice,
    status: polled.status,
  }
}

// ---------------------------------------------------------------------------
// MiniMax Hailuo —create task, query for a file id, retrieve a download URL.
// ---------------------------------------------------------------------------

async function runHailuo({ config, request, credentials, signal, intervalMs, timeoutMs }) {
  const base = baseOf('hailuo', config)
  const apiKey = requireKey(PROVIDER_LABELS.hailuo, await credentials(config.hailuoKeyRef || 'MINIMAX_API_KEY'), 'a MiniMax API key')
  const headers = { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' }
  const model = modelOf('hailuo', config, request)
  const duration = clampDuration(request.duration, [6, 10], 6)
  const body = {
    model,
    prompt: request.prompt,
    duration: duration.value,
    resolution: request.resolution || config.hailuoResolution || '1080P',
    prompt_optimizer: true,
  }
  if (request.firstFrame !== undefined) body.first_frame_image = dataUri(request.firstFrame)
  const submitted = await httpJson(api(base, '/v1/video_generation'), { method: 'POST', headers, body, signal })
  const baseResp = record(record(submitted)?.base_resp)
  if (Number(baseResp?.status_code ?? 0) !== 0) {
    throw new Error(`MiniMax rejected the task: ${String(baseResp?.status_msg ?? 'unknown error')}`)
  }
  const taskId = record(submitted)?.task_id
  if (typeof taskId !== 'string' || taskId.length === 0) {
    throw new Error(`MiniMax did not return a task id: ${JSON.stringify(submitted).slice(0, 400)}`)
  }
  const queried = await poll({
    url: api(base, `/v1/query/video_generation?task_id=${encodeURIComponent(taskId)}`),
    headers,
    label: 'MiniMax',
    intervalMs,
    timeoutMs,
    signal,
    read: (response) => {
      const inner = record(response)
      const fileId = inner?.file_id
      return {
        status: inner?.status,
        payload: typeof fileId === 'string' && fileId.length > 0 ? fileId : undefined,
        reason: record(inner?.base_resp)?.status_msg,
      }
    },
  })
  const retrieved = await httpJson(api(base, `/v1/files/retrieve?file_id=${encodeURIComponent(String(queried.value))}`), { headers, signal })
  const downloadUrl = record(record(retrieved)?.file)?.download_url
  if (typeof downloadUrl !== 'string' || downloadUrl.length === 0) {
    throw new Error(`MiniMax returned no download URL: ${JSON.stringify(retrieved).slice(0, 400)}`)
  }
  return {
    provider: 'hailuo',
    model,
    requestId: taskId,
    videoUrl: downloadUrl,
    downloadHeaders: {},
    notice: duration.notice,
    status: queried.status,
  }
}

// ---------------------------------------------------------------------------
// Zhipu CogVideoX —async result polling.
// ---------------------------------------------------------------------------

async function runZhipu({ config, request, credentials, signal, intervalMs, timeoutMs }) {
  const base = baseOf('zhipu', config)
  const apiKey = requireKey(PROVIDER_LABELS.zhipu, await credentials(config.zhipuKeyRef || 'ZHIPUAI_API_KEY'), 'a Zhipu API key')
  const headers = { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' }
  const model = modelOf('zhipu', config, request)
  const duration = clampDuration(request.duration, [5, 10], 5)
  const requested = typeof request.resolution === 'string' && /^\d+x\d+$/.test(request.resolution.trim()) ? request.resolution.trim() : undefined
  const body = {
    model,
    prompt: request.prompt,
    with_audio: request.withAudio === true,
    size: requested ?? sizedOf(ZHIPU_SIZES, ratioOrDefault(request.aspectRatio, config.defaultAspectRatio), '16:9'),
    fps: 30,
    quality: 'quality',
    duration: duration.value,
  }
  if (request.firstFrame !== undefined) body.image_url = { url: b64(request.firstFrame.data) }
  const submitted = await httpJson(api(base, '/videos/generations'), { method: 'POST', headers, body, signal })
  const taskId = record(submitted)?.id
  if (typeof taskId !== 'string' || taskId.length === 0) {
    throw new Error(`Zhipu did not return a task id: ${JSON.stringify(submitted).slice(0, 400)}`)
  }
  const polled = await poll({
    url: api(base, `/async-result/${taskId}`),
    headers,
    label: 'Zhipu',
    intervalMs,
    timeoutMs,
    signal,
    read: (response) => {
      const inner = record(response)
      const url = inner?.video_result?.[0]?.url
      return {
        status: inner?.task_status,
        payload: typeof url === 'string' && url.length > 0 ? url : undefined,
        reason: record(inner?.error)?.message ?? record(inner?.video_result?.[0])?.error,
      }
    },
  })
  return {
    provider: 'zhipu',
    model,
    requestId: taskId,
    videoUrl: polled.value,
    downloadHeaders: {},
    notice: duration.notice,
    status: polled.status,
  }
}

// ---------------------------------------------------------------------------
// Google Veo —predictLongRunning operation polling.
// ---------------------------------------------------------------------------

async function runVeo({ config, request, credentials, signal, intervalMs, timeoutMs }) {
  const base = baseOf('veo', config)
  const apiKey = requireKey(PROVIDER_LABELS.veo, await credentials(config.veoKeyRef || 'GOOGLE_API_KEY'), 'a Google API key')
  const headers = { 'x-goog-api-key': apiKey, 'content-type': 'application/json' }
  const model = modelOf('veo', config, request)
  const duration = clampDuration(request.duration, [4, 6, 8], 8)
  const instance = { prompt: request.prompt }
  if (request.firstFrame !== undefined) {
    instance.image = { bytesBase64Encoded: b64(request.firstFrame.data), mimeType: request.firstFrame.mediaType }
  }
  const body = {
    instances: [instance],
    parameters: {
      aspectRatio: ratioOrDefault(request.aspectRatio, config.defaultAspectRatio),
      durationSeconds: duration.value,
      resolution: request.resolution || '1080p',
      personGeneration: 'allow_adult',
    },
  }
  const submitted = await httpJson(api(base, `/v1beta/models/${encodeURIComponent(model)}:predictLongRunning`), { method: 'POST', headers, body, signal })
  const operation = record(submitted)?.name
  if (typeof operation !== 'string' || operation.length === 0) {
    throw new Error(`Veo did not return an operation name: ${JSON.stringify(submitted).slice(0, 400)}`)
  }
  const polled = await poll({
    url: api(base, `/v1beta/${operation}`),
    headers,
    label: 'Veo',
    intervalMs,
    timeoutMs,
    signal,
    read: (response) => {
      const inner = record(response)
      const uri = record(inner?.response)?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri
      return {
        status: inner?.done === true ? 'done' : 'running',
        payload: typeof uri === 'string' && uri.length > 0 ? uri : undefined,
        reason: record(inner?.error)?.message,
      }
    },
  })
  const separator = polled.value.includes('?') ? '&' : '?'
  return {
    provider: 'veo',
    model,
    requestId: operation,
    videoUrl: `${polled.value}${separator}key=${encodeURIComponent(apiKey)}`,
    downloadHeaders: {},
    notice: duration.notice,
    status: polled.status,
  }
}

// ---------------------------------------------------------------------------
// OpenAI Sora —multipart create, status poll, authenticated content download.
// ---------------------------------------------------------------------------

async function runSora({ config, request, credentials, signal, intervalMs, timeoutMs }) {
  const base = baseOf('sora', config)
  const apiKey = requireKey(PROVIDER_LABELS.sora, await credentials(config.soraKeyRef || 'OPENAI_API_KEY'), 'an OpenAI API key')
  const model = modelOf('sora', config, request)
  const duration = clampDuration(request.duration, [4, 8, 12], 8)
  const form = new FormData()
  form.set('model', model)
  form.set('prompt', request.prompt)
  form.set('seconds', String(duration.value))
  form.set('size', sizedOf(SORA_SIZES, ratioOrDefault(request.aspectRatio, config.defaultAspectRatio), '16:9'))
  if (request.firstFrame !== undefined) {
    form.set('input_reference', new Blob([request.firstFrame.data], { type: request.firstFrame.mediaType }), 'first-frame.png')
  }
  const submitted = await httpJson(api(base, '/videos'), { method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: form, signal })
  const videoId = record(submitted)?.id
  if (typeof videoId !== 'string' || videoId.length === 0) {
    throw new Error(`Sora did not return a video id: ${JSON.stringify(submitted).slice(0, 400)}`)
  }
  const polled = await poll({
    url: api(base, `/videos/${videoId}`),
    headers: { authorization: `Bearer ${apiKey}` },
    label: 'Sora',
    intervalMs,
    timeoutMs,
    signal,
    read: (response) => {
      const inner = record(response)
      return {
        status: inner?.status,
        payload: inner?.status === 'completed' ? videoId : undefined,
        reason: record(inner?.error)?.message,
      }
    },
  })
  return {
    provider: 'sora',
    model,
    requestId: String(polled.value),
    videoUrl: api(base, `/videos/${String(polled.value)}/content`),
    downloadHeaders: { authorization: `Bearer ${apiKey}` },
    notice: duration.notice,
    status: polled.status,
  }
}

// ---------------------------------------------------------------------------
// Alibaba Wan —DashScope async task API.
// ---------------------------------------------------------------------------

async function runWan({ config, request, credentials, signal, intervalMs, timeoutMs }) {
  const base = baseOf('wan', config)
  const apiKey = requireKey(PROVIDER_LABELS.wan, await credentials(config.wanKeyRef || 'DASHSCOPE_API_KEY'), 'a DashScope API key')
  const headers = {
    authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json',
    'X-DashScope-Async': 'enable',
  }
  const model = modelOf('wan', config, request)
  const duration = clampDuration(request.duration, [5, 10], 5)
  const input = { prompt: request.prompt }
  if (typeof request.negativePrompt === 'string' && request.negativePrompt.trim().length > 0) input.negative_prompt = request.negativePrompt.trim()
  if (request.firstFrame !== undefined) input.img_url = dataUri(request.firstFrame)
  const body = {
    model,
    input,
    parameters: {
      size: sizedOf(WAN_SIZES, ratioOrDefault(request.aspectRatio, config.defaultAspectRatio), '16:9'),
      duration: duration.value,
      prompt_extend: true,
      watermark: request.watermark === true,
    },
  }
  const submitted = await httpJson(api(base, '/api/v1/services/aigc/video-generation/video-synthesis'), { method: 'POST', headers, body, signal })
  const taskId = record(record(submitted)?.output)?.task_id
  if (typeof taskId !== 'string' || taskId.length === 0) {
    throw new Error(`DashScope did not return a task id: ${JSON.stringify(submitted).slice(0, 400)}`)
  }
  const polled = await poll({
    url: api(base, `/api/v1/tasks/${taskId}`),
    headers: { authorization: `Bearer ${apiKey}` },
    label: 'DashScope',
    intervalMs,
    timeoutMs,
    signal,
    read: (response) => {
      const output = record(record(response)?.output)
      return {
        status: output?.task_status,
        payload: typeof output?.video_url === 'string' && output.video_url.length > 0 ? output.video_url : undefined,
        reason: output?.message,
      }
    },
  })
  return {
    provider: 'wan',
    model,
    requestId: taskId,
    videoUrl: polled.value,
    downloadHeaders: {},
    notice: duration.notice,
    status: polled.status,
  }
}

// ---------------------------------------------------------------------------
// Runway —gen4 image_to_video / text_to_video, task poll.
// ---------------------------------------------------------------------------

async function runRunway({ config, request, credentials, signal, intervalMs, timeoutMs }) {
  const base = baseOf('runway', config)
  const apiKey = requireKey(PROVIDER_LABELS.runway, await credentials(config.runwayKeyRef || 'RUNWAY_API_KEY'), 'a Runway API key')
  const headers = {
    authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json',
    'X-Runway-Version': config.runwayVersion || '2024-11-06',
  }
  const model = modelOf('runway', config, request)
  const duration = clampDuration(request.duration, [5, 10], 5)
  const body = {
    model,
    promptText: request.prompt,
    ratio: sizedOf(RUNWAY_RATIOS, ratioOrDefault(request.aspectRatio, config.defaultAspectRatio), '16:9'),
    duration: duration.value,
  }
  const path = request.firstFrame === undefined ? '/text_to_video' : '/image_to_video'
  if (request.firstFrame !== undefined) body.promptImage = dataUri(request.firstFrame)
  const submitted = await httpJson(api(base, path), { method: 'POST', headers, body, signal })
  const taskId = record(submitted)?.id
  if (typeof taskId !== 'string' || taskId.length === 0) {
    throw new Error(`Runway did not return a task id: ${JSON.stringify(submitted).slice(0, 400)}`)
  }
  const polled = await poll({
    url: api(base, `/tasks/${taskId}`),
    headers,
    label: 'Runway',
    intervalMs,
    timeoutMs,
    signal,
    read: (response) => {
      const inner = record(response)
      const url = inner?.output?.[0]
      return {
        status: inner?.status,
        payload: typeof url === 'string' && url.length > 0 ? url : undefined,
        reason: record(inner?.failure)?.message ?? inner?.failure,
      }
    },
  })
  return {
    provider: 'runway',
    model,
    requestId: taskId,
    videoUrl: polled.value,
    downloadHeaders: {},
    notice: duration.notice,
    status: polled.status,
  }
}

// ---------------------------------------------------------------------------
// OpenAI-compatible relay —the Sora wire shape against a user-supplied endpoint.
// ---------------------------------------------------------------------------

async function runCompat({ config, request, credentials, signal, intervalMs, timeoutMs }) {
  const base = baseOf('openai-compat', config)
  if (base.length === 0) {
    throw new Error('the openai-compat provider requires a base URL; set it under Settings > Plugins > dsh-video-gen (for example https://your-relay.example/v1).')
  }
  const apiKey = requireKey(PROVIDER_LABELS['openai-compat'], await credentials(config.compatKeyRef || 'DSH_VIDEO_GEN_COMPAT_KEY'), 'an API key')
  const model = modelOf('openai-compat', config, request)
  const duration = clampDuration(request.duration, [4, 8, 12], 8)
  const form = new FormData()
  form.set('model', model)
  form.set('prompt', request.prompt)
  form.set('seconds', String(duration.value))
  form.set('size', sizedOf(SORA_SIZES, ratioOrDefault(request.aspectRatio, config.defaultAspectRatio), '16:9'))
  if (request.firstFrame !== undefined) {
    form.set('input_reference', new Blob([request.firstFrame.data], { type: request.firstFrame.mediaType }), 'first-frame.png')
  }
  const submitted = await httpJson(api(base, '/videos'), { method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: form, signal })
  const held = record(submitted)
  if (typeof held?.url === 'string' && held.url.length > 0) {
    return {
      provider: 'openai-compat',
      model,
      requestId: String(held.id ?? 'inline'),
      videoUrl: held.url,
      downloadHeaders: {},
      notice: duration.notice,
      status: 'completed',
    }
  }
  const videoId = held?.id
  if (typeof videoId !== 'string' || videoId.length === 0) {
    throw new Error(`the relay returned neither a video id nor a direct URL: ${JSON.stringify(submitted).slice(0, 400)}`)
  }
  const polled = await poll({
    url: api(base, `/videos/${videoId}`),
    headers: { authorization: `Bearer ${apiKey}` },
    label: 'relay',
    intervalMs,
    timeoutMs,
    signal,
    read: (response) => {
      const inner = record(response)
      const direct = typeof inner?.video_url === 'string' ? inner.video_url : typeof inner?.url === 'string' ? inner.url : undefined
      return {
        status: inner?.status,
        payload: inner?.status === 'completed' ? videoId : direct,
        reason: record(inner?.error)?.message,
      }
    },
  })
  const isDirect = String(polled.value) !== videoId
  return {
    provider: 'openai-compat',
    model,
    requestId: videoId,
    videoUrl: isDirect ? String(polled.value) : api(base, `/videos/${videoId}/content`),
    downloadHeaders: isDirect ? {} : { authorization: `Bearer ${apiKey}` },
    notice: duration.notice,
    status: polled.status,
  }
}

/** Run one provider end to end; returns the download target, not the bytes. */
export async function runProvider(kind, options) {
  switch (kind) {
    case 'kling': return runKling(options)
    case 'seedance': return runSeedance(options)
    case 'hailuo': return runHailuo(options)
    case 'zhipu': return runZhipu(options)
    case 'veo': return runVeo(options)
    case 'sora': return runSora(options)
    case 'wan': return runWan(options)
    case 'runway': return runRunway(options)
    case 'openai-compat': return runCompat(options)
    default:
      throw new Error(`unsupported video provider "${String(kind)}"; supported providers: ${PROVIDERS.join(', ')}`)
  }
}

