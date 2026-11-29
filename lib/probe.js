/**
 * Cheap, side-effect-free provider probes for the settings page.
 *
 * A key is worth testing without paying for a render, so every provider is
 * asked one deliberate read-only (or guaranteed-invalid) question: an
 * authorized key earns a normal answer, a rejected key earns 401/403 or the
 * vendor's own authentication sentence. Nothing here submits a generation.
 *
 * @module dsh-video-gen/lib/probe
 */

import { klingJwt } from './providers.js'

const PROBE_TIMEOUT_MS = 20000

/** Vendor error text that means "the credential was rejected", not "the request was wrong". */
const AUTH_HINTS = /invalid[_\s-]*(api[_\s-]*)?key|incorrect[_\s-]*api[_\s-]*key|unauthori[sz]ed|authentication|not[_\s-]*authori[sz]ed|permission[_\s-]*denied|令牌|鉴权|认证失败|无效的?\s*api|密钥/i

/** Vendor numeric codes that mean the credential was rejected. */
const AUTH_CODES = new Set([1000, 1001, 1002, 1003, 1004, 2049, 1004])

function trimBase(url) {
  return String(url ?? '').replace(/\/+$/, '')
}

function api(base, path) {
  return `${trimBase(base)}${path}`
}

function record(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined
}

/** Pull any vendor error sentence out of a probe body. */
function messageOf(body) {
  const held = record(body)
  for (const candidate of [
    held?.error?.message,
    held?.error_description,
    held?.error,
    held?.message,
    held?.base_resp?.status_msg,
    held?.output?.message,
    held?.msg,
    held?.detail,
  ]) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate.trim()
  }
  return ''
}

/** Numeric vendor error codes reported at the top level or under `base_resp`/`error`. */
function codesOf(body) {
  const held = record(body)
  const found = []
  for (const candidate of [held?.code, held?.error?.code, held?.base_resp?.status_code, held?.status_code]) {
    const number = Number(candidate)
    if (Number.isFinite(number)) found.push(number)
  }
  return found
}

/** One request with a hard timeout; never throws for a non-2xx answer. */
async function ask(url, { method = 'GET', headers = {}, body } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`probe timed out after ${String(PROBE_TIMEOUT_MS)}ms`)), PROBE_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      method,
      headers,
      ...body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) },
      signal: controller.signal,
      redirect: 'follow',
    })
    const text = await response.text().catch(() => '')
    let parsed
    try {
      parsed = text.length === 0 ? undefined : JSON.parse(text)
    } catch {
      parsed = undefined
    }
    return { status: response.status, ok: response.ok, body: parsed, text }
  } catch (error) {
    return { status: 0, ok: false, body: undefined, text: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Decide whether one probe answer means the credential works.
 *
 * A 2xx is always a pass. A 4xx is a pass unless it is 401/403 or the body
 * carries the vendor's authentication sentence or code, because a key that
 * authenticated still gets a complaint about the request we deliberately
 * malformed.
 */
function verdict(answer) {
  if (answer.status === 0) {
    return { ok: false, kind: 'network', detail: answer.text.slice(0, 300) }
  }
  const message = messageOf(answer.body)
  if (answer.ok) {
    return { ok: true, kind: 'ok', status: answer.status, detail: message }
  }
  if (answer.status === 401 || answer.status === 403) {
    return { ok: false, kind: 'auth', status: answer.status, detail: message || `HTTP ${String(answer.status)}` }
  }
  if (AUTH_HINTS.test(message)) {
    return { ok: false, kind: 'auth', status: answer.status, detail: message }
  }
  if (codesOf(answer.body).some((code) => AUTH_CODES.has(code)) && message.length > 0) {
    return { ok: false, kind: 'auth', status: answer.status, detail: message }
  }
  if (answer.status >= 500) {
    return { ok: false, kind: 'upstream', status: answer.status, detail: message || `HTTP ${String(answer.status)}` }
  }
  return { ok: true, kind: 'accepted', status: answer.status, detail: message }
}

/**
 * Ask one provider whether its credential is usable.
 *
 * `resolve(ref)` returns the stored secret for a reference name, or undefined.
 * The result never contains the secret.
 */
export async function probeProvider(provider, { config, catalog, resolve }) {
  const entry = catalog ?? {}
  const baseOf = (field, fallback) => {
    const configured = typeof config?.[field] === 'string' ? String(config[field]).trim() : ''
    return configured.length > 0 ? trimBase(configured) : trimBase(fallback)
  }
  const refOf = (field, fallback) => {
    const configured = typeof config?.[field] === 'string' ? String(config[field]).trim() : ''
    return configured.length > 0 ? configured : fallback
  }
  const keyOf = async (field, fallback, label) => {
    const ref = refOf(field, fallback)
    const value = await resolve(ref)
    if (value === undefined || value.length === 0) throw new Error(`${label ?? 'credential'} ${ref} is not configured`)
    return value
  }

  switch (provider) {
    case 'kling': {
      const base = baseOf('klingBaseURL', entry.defaultBaseURL ?? 'https://api.klingai.com')
      const accessKey = await keyOf('klingAccessKeyRef', 'KLING_ACCESS_KEY', 'Kling access key')
      const secretKey = await keyOf('klingSecretKeyRef', 'KLING_SECRET_KEY', 'Kling secret key')
      const answer = await ask(api(base, '/v1/videos/text2video?pageNum=1&pageSize=1'), {
        headers: { authorization: `Bearer ${klingJwt(accessKey, secretKey)}` },
      })
      return { provider, ...verdict(answer), endpoint: api(base, '/v1/videos/text2video') }
    }
    case 'seedance': {
      const base = baseOf('seedanceBaseURL', entry.defaultBaseURL ?? 'https://ark.cn-beijing.volces.com/api/v3')
      const key = await keyOf('seedanceKeyRef', 'ARK_API_KEY', 'Ark API key')
      // An authorized key reaches parameter validation, which rejects this body;
      // a rejected key never gets that far.
      const answer = await ask(api(base, '/contents/generations/tasks'), {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: { model: String(config?.seedanceModel ?? '').trim() || entry.defaultModel || 'doubao-seedance-1-0-pro-250528', content: [] },
      })
      return { provider, ...verdict(answer), endpoint: api(base, '/contents/generations/tasks') }
    }
    case 'hailuo': {
      const base = baseOf('hailuoBaseURL', entry.defaultBaseURL ?? 'https://api.minimaxi.com')
      const key = await keyOf('hailuoKeyRef', 'MINIMAX_API_KEY', 'MiniMax API key')
      const answer = await ask(api(base, '/v1/query/video_generation?task_id=probe'), {
        headers: { authorization: `Bearer ${key}` },
      })
      return { provider, ...verdict(answer), endpoint: api(base, '/v1/query/video_generation') }
    }
    case 'zhipu': {
      const base = baseOf('zhipuBaseURL', entry.defaultBaseURL ?? 'https://open.bigmodel.cn/api/paas/v4')
      const key = await keyOf('zhipuKeyRef', 'ZHIPUAI_API_KEY', 'Zhipu API key')
      const answer = await ask(api(base, '/videos/generations'), {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: { model: String(config?.zhipuModel ?? '').trim() || entry.defaultModel || 'cogvideox-3' },
      })
      return { provider, ...verdict(answer), endpoint: api(base, '/videos/generations') }
    }
    case 'veo': {
      const base = baseOf('veoBaseURL', entry.defaultBaseURL ?? 'https://generativelanguage.googleapis.com')
      const key = await keyOf('veoKeyRef', 'GOOGLE_API_KEY', 'Gemini API key')
      const answer = await ask(api(base, `/v1beta/models?pageSize=1&key=${encodeURIComponent(key)}`), {
        headers: { 'x-goog-api-key': key },
      })
      return { provider, ...verdict(answer), endpoint: api(base, '/v1beta/models') }
    }
    case 'sora': {
      const base = baseOf('soraBaseURL', entry.defaultBaseURL ?? 'https://api.openai.com/v1')
      const key = await keyOf('soraKeyRef', 'OPENAI_API_KEY', 'OpenAI API key')
      const answer = await ask(api(base, '/models'), { headers: { authorization: `Bearer ${key}` } })
      return { provider, ...verdict(answer), endpoint: api(base, '/models') }
    }
    case 'wan': {
      const base = baseOf('wanBaseURL', entry.defaultBaseURL ?? 'https://dashscope.aliyuncs.com')
      const key = await keyOf('wanKeyRef', 'DASHSCOPE_API_KEY', 'DashScope API key')
      const answer = await ask(api(base, '/api/v1/tasks/probe'), { headers: { authorization: `Bearer ${key}` } })
      return { provider, ...verdict(answer), endpoint: api(base, '/api/v1/tasks') }
    }
    case 'runway': {
      const base = baseOf('runwayBaseURL', entry.defaultBaseURL ?? 'https://api.dev.runwayml.com/v1')
      const key = await keyOf('runwayKeyRef', 'RUNWAY_API_KEY', 'Runway API key')
      const version = typeof config?.runwayVersion === 'string' && String(config.runwayVersion).trim().length > 0
        ? String(config.runwayVersion).trim()
        : entry.defaultVersion || '2024-11-06'
      const answer = await ask(api(base, '/tasks/probe'), {
        headers: { authorization: `Bearer ${key}`, 'X-Runway-Version': version },
      })
      return { provider, ...verdict(answer), endpoint: api(base, '/tasks') }
    }
    case 'openai-compat': {
      const base = baseOf('compatBaseURL', '')
      if (base.length === 0) throw new Error('the OpenAI-compatible relay needs a base URL first')
      const key = await keyOf('compatKeyRef', 'DSH_VIDEO_GEN_COMPAT_KEY', 'relay API key')
      const answer = await ask(api(base, '/models'), { headers: { authorization: `Bearer ${key}` } })
      return { provider, ...verdict(answer), endpoint: api(base, '/models') }
    }
    default:
      throw new Error(`no probe is available for provider "${String(provider)}"`)
  }
}

/**
 * List the model ids one provider can actually serve, when it publishes an
 * OpenAI-shaped or Google-shaped model catalog.
 *
 * Providers without such an endpoint return `{ supported: false }` so the page
 * keeps its built-in suggestion list instead of inventing names.
 */
export async function listModels(provider, { config, catalog, resolve }) {
  const entry = catalog ?? {}
  const baseOf = (field, fallback) => {
    const configured = typeof config?.[field] === 'string' ? String(config[field]).trim() : ''
    return configured.length > 0 ? trimBase(configured) : trimBase(fallback)
  }
  const refOf = (field, fallback) => {
    const configured = typeof config?.[field] === 'string' ? String(config[field]).trim() : ''
    return configured.length > 0 ? configured : fallback
  }
  const keyOf = async (field, fallback) => {
    const value = await resolve(refOf(field, fallback))
    return value !== undefined && value.length > 0 ? value : undefined
  }
  const idsOf = (body) => {
    const held = record(body)
    const list = Array.isArray(held?.data) ? held.data : Array.isArray(held?.models) ? held.models : []
    return list
      .map((item) => {
        const row = record(item)
        const name = row?.id ?? row?.name ?? row?.model
        return typeof name === 'string' ? name.replace(/^models\//, '').trim() : ''
      })
      .filter((name) => name.length > 0)
  }

  if (provider === 'openai-compat' || provider === 'sora') {
    const field = provider === 'openai-compat' ? 'compatBaseURL' : 'soraBaseURL'
    const fallback = provider === 'openai-compat' ? '' : 'https://api.openai.com/v1'
    const base = baseOf(field, entry.defaultBaseURL ?? fallback)
    if (base.length === 0) return { supported: false, models: [] }
    const key = await keyOf(provider === 'openai-compat' ? 'compatKeyRef' : 'soraKeyRef', '')
    const answer = await ask(api(base, '/models'), { headers: key === undefined ? {} : { authorization: `Bearer ${key}` } })
    if (!answer.ok) return { supported: true, models: [], error: messageOf(answer.body) || `HTTP ${String(answer.status)}` }
    return { supported: true, models: idsOf(answer.body) }
  }
  if (provider === 'veo') {
    const base = baseOf('veoBaseURL', entry.defaultBaseURL ?? 'https://generativelanguage.googleapis.com')
    const key = await keyOf('veoKeyRef', 'GOOGLE_API_KEY')
    if (key === undefined) return { supported: true, models: [], error: 'the Gemini API key is not configured' }
    const answer = await ask(api(base, `/v1beta/models?pageSize=200&key=${encodeURIComponent(key)}`), {
      headers: { 'x-goog-api-key': key },
    })
    if (!answer.ok) return { supported: true, models: [], error: messageOf(answer.body) || `HTTP ${String(answer.status)}` }
    const names = idsOf(answer.body).filter((name) => /veo/i.test(name))
    return { supported: true, models: names }
  }
  if (provider === 'runway') {
    // Runway documents no model-list endpoint; the version header is the only
    // per-deployment fact, so the page keeps the built-in suggestions.
    return { supported: false, models: [] }
  }
  return { supported: false, models: [] }
}
