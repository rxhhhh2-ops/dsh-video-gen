/**
 * Provider catalog for dsh-video-gen's graphical settings page.
 *
 * Pure data only: what each vendor is called, which config fields carry its
 * base URL / model / credential references, which model names it documents,
 * which durations and ratios it accepts, which capabilities it exposes, and
 * where a user gets an API key. The Host turns this into JSON for the settings
 * page; nothing here performs network work.
 *
 * Keeping it separate from `lib/providers.js` means the browser never needs the
 * request adapters, and adding a provider is a data edit plus one adapter.
 *
 * @module dsh-video-gen/lib/catalog
 */

/**
 * Per-provider settings metadata.
 *
 * - `keyFields` lists one row per credential reference: the config field that
 *   stores the reference name, that name's default, and the label to show.
 * - `resolutionField` is present only when the provider keeps a configured
 *   resolution tier; other providers take `resolution` per call.
 * - `probe` says whether an authenticated read-only endpoint exists to verify a
 *   key without submitting (and paying for) a generation.
 */
export const PROVIDER_CATALOG = {
  kling: {
    label: 'Kling',
    vendor: { zh: '可灵 AI', en: 'Kling AI' },
    monogram: 'KL',
    brand: '#1FB6FF',
    docsUrl: 'https://app.klingai.com/global/dev/document-api',
    consoleUrl: 'https://app.klingai.com/global/dev/api-key',
    baseURLField: 'klingBaseURL',
    defaultBaseURL: 'https://api.klingai.com',
    modelField: 'klingModel',
    defaultModel: 'kling-v2-1',
    modelSuggestions: ['kling-v2-1', 'kling-v2-1-master', 'kling-v1-6', 'kling-v1-5', 'kling-v1'],
    keyFields: [
      { field: 'klingAccessKeyRef', ref: 'KLING_ACCESS_KEY', label: { zh: 'Access Key 引用名', en: 'Access key reference' } },
      { field: 'klingSecretKeyRef', ref: 'KLING_SECRET_KEY', label: { zh: 'Secret Key 引用名', en: 'Secret key reference' } },
    ],
    durations: [5, 10],
    aspectRatios: ['16:9', '9:16', '1:1'],
    features: ['firstFrame', 'lastFrame', 'negativePrompt', 'quality', 'aspectRatio'],
    probe: 'none',
    notes: {
      zh: 'AK/SK 在本地签 30 分钟 JWT，Secret Key 不出进程。支持首帧 + 尾帧；std/pro 两档质量。',
      en: 'AK/SK sign a 30-minute JWT locally; the secret never leaves the process. First and tail frames, std/pro quality.',
    },
  },
  seedance: {
    label: 'Seedance',
    vendor: { zh: '火山方舟 Seedance', en: 'Volcengine Ark Seedance' },
    monogram: 'SD',
    brand: '#1664FF',
    docsUrl: 'https://www.volcengine.com/docs/82379/1520757',
    consoleUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    baseURLField: 'seedanceBaseURL',
    defaultBaseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    modelField: 'seedanceModel',
    defaultModel: 'doubao-seedance-1-0-pro-250528',
    modelSuggestions: [
      'doubao-seedance-1-0-pro-250528',
      'doubao-seedance-1-0-pro-fast-251015',
      'doubao-seedance-1-0-lite-t2v-250428',
      'doubao-seedance-1-0-lite-i2v-250428',
    ],
    keyFields: [{ field: 'seedanceKeyRef', ref: 'ARK_API_KEY', label: { zh: '方舟 API Key 引用名', en: 'Ark API key reference' } }],
    resolutionField: 'seedanceResolution',
    resolutionOptions: ['480p', '720p', '1080p'],
    defaultResolution: '1080p',
    durations: [5, 10],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    features: ['firstFrame', 'lastFrame', 'seed', 'watermark', 'resolution', 'aspectRatio'],
    probe: 'none',
    notes: {
      zh: '默认提供商。首帧/尾帧走 content 里的 role 字段，支持种子与水印开关。',
      en: 'The default provider. Frames travel as content roles; seed and watermark are supported.',
    },
  },
  hailuo: {
    label: 'Hailuo',
    vendor: { zh: 'MiniMax 海螺', en: 'MiniMax Hailuo' },
    monogram: 'HL',
    brand: '#FF5A3C',
    docsUrl: 'https://platform.minimaxi.com/document/video_generation',
    consoleUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    baseURLField: 'hailuoBaseURL',
    defaultBaseURL: 'https://api.minimaxi.com',
    modelField: 'hailuoModel',
    defaultModel: 'MiniMax-Hailuo-2.3',
    modelSuggestions: ['MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-02', 'T2V-01-Director', 'I2V-01-Director', 'T2V-01', 'I2V-01'],
    keyFields: [{ field: 'hailuoKeyRef', ref: 'MINIMAX_API_KEY', label: { zh: 'MiniMax API Key 引用名', en: 'MiniMax API key reference' } }],
    resolutionField: 'hailuoResolution',
    resolutionOptions: ['768P', '1080P'],
    defaultResolution: '1080P',
    durations: [6, 10],
    aspectRatios: ['16:9', '9:16', '1:1'],
    features: ['firstFrame', 'resolution', 'aspectRatio'],
    probe: 'none',
    notes: {
      zh: '提交后先拿 file_id，再换取带时效的下载链接；只认首帧。',
      en: 'Submission returns a file id, which is exchanged for a time-limited download URL. First frame only.',
    },
  },
  zhipu: {
    label: 'CogVideoX',
    vendor: { zh: '智谱 CogVideoX', en: 'Zhipu CogVideoX' },
    monogram: 'ZP',
    brand: '#3859FF',
    docsUrl: 'https://docs.bigmodel.cn/cn/guide/models/video-generation/cogvideox-3',
    consoleUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
    baseURLField: 'zhipuBaseURL',
    defaultBaseURL: 'https://open.bigmodel.cn/api/paas/v4',
    modelField: 'zhipuModel',
    defaultModel: 'cogvideox-3',
    modelSuggestions: ['cogvideox-3', 'cogvideox-2', 'cogvideox-flash'],
    keyFields: [{ field: 'zhipuKeyRef', ref: 'ZHIPUAI_API_KEY', label: { zh: '智谱 API Key 引用名', en: 'Zhipu API key reference' } }],
    durations: [5, 10],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    features: ['firstFrame', 'audio', 'aspectRatio'],
    probe: 'endpoint',
    notes: {
      zh: '目前唯一能出音轨的提供商（CogVideoX 3 的 with_audio）。画幅按像素尺寸发布。',
      en: 'The only provider here that can render an audio track (CogVideoX 3 with_audio). Ratios are published as pixel sizes.',
    },
  },
  veo: {
    label: 'Veo',
    vendor: { zh: 'Google Veo', en: 'Google Veo' },
    monogram: 'VO',
    brand: '#34A853',
    docsUrl: 'https://ai.google.dev/gemini-api/docs/video',
    consoleUrl: 'https://aistudio.google.com/apikey',
    baseURLField: 'veoBaseURL',
    defaultBaseURL: 'https://generativelanguage.googleapis.com',
    modelField: 'veoModel',
    defaultModel: 'veo-3.1-generate-preview',
    modelSuggestions: [
      'veo-3.1-generate-preview',
      'veo-3.1-fast-generate-preview',
      'veo-3.0-generate-001',
      'veo-3.0-fast-generate-001',
      'veo-2.0-generate-001',
    ],
    keyFields: [{ field: 'veoKeyRef', ref: 'GOOGLE_API_KEY', label: { zh: 'Gemini API Key 引用名', en: 'Gemini API key reference' } }],
    durations: [4, 6, 8],
    aspectRatios: ['16:9', '9:16'],
    features: ['firstFrame', 'resolution', 'aspectRatio'],
    probe: 'endpoint',
    notes: {
      zh: '时长只有 4/6/8 秒三档；下载链接要带 key 才能取。',
      en: 'Only 4/6/8-second clips; the download URI needs the key appended.',
    },
  },
  sora: {
    label: 'Sora',
    vendor: { zh: 'OpenAI Sora', en: 'OpenAI Sora' },
    monogram: 'SO',
    brand: '#10A37F',
    docsUrl: 'https://platform.openai.com/docs/guides/video-generation',
    consoleUrl: 'https://platform.openai.com/api-keys',
    baseURLField: 'soraBaseURL',
    defaultBaseURL: 'https://api.openai.com/v1',
    modelField: 'soraModel',
    defaultModel: 'sora-2',
    modelSuggestions: ['sora-2', 'sora-2-pro'],
    keyFields: [{ field: 'soraKeyRef', ref: 'OPENAI_API_KEY', label: { zh: 'OpenAI API Key 引用名', en: 'OpenAI API key reference' } }],
    durations: [4, 8, 12],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    features: ['firstFrame', 'aspectRatio'],
    probe: 'endpoint',
    notes: {
      zh: 'multipart 提交，成片要用同一把 key 从 /content 取。',
      en: 'Submitted as multipart; the finished clip is fetched from /content with the same key.',
    },
  },
  wan: {
    label: 'Wan',
    vendor: { zh: '阿里通义万相', en: 'Alibaba Wan' },
    monogram: 'WA',
    brand: '#7B3FF2',
    docsUrl: 'https://help.aliyun.com/zh/model-studio/text-to-video-api-reference',
    consoleUrl: 'https://bailian.console.aliyun.com/',
    baseURLField: 'wanBaseURL',
    defaultBaseURL: 'https://dashscope.aliyuncs.com',
    modelField: 'wanModel',
    defaultModel: 'wan2.2-t2v-plus',
    modelSuggestions: ['wan2.2-t2v-plus', 'wan2.2-i2v-plus', 'wan2.2-i2v-flash', 'wanx2.1-t2v-turbo', 'wanx2.1-i2v-turbo'],
    keyFields: [{ field: 'wanKeyRef', ref: 'DASHSCOPE_API_KEY', label: { zh: 'DashScope API Key 引用名', en: 'DashScope API key reference' } }],
    durations: [5, 10],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    features: ['firstFrame', 'negativePrompt', 'watermark', 'aspectRatio'],
    probe: 'endpoint',
    notes: {
      zh: 'DashScope 异步任务：X-DashScope-Async 开任务，再轮询 /api/v1/tasks。',
      en: 'DashScope async tasks: submit with X-DashScope-Async, then poll /api/v1/tasks.',
    },
  },
  runway: {
    label: 'Runway',
    vendor: { zh: 'Runway Gen-4', en: 'Runway Gen-4' },
    monogram: 'RW',
    brand: '#0F0F0F',
    docsUrl: 'https://docs.dev.runwayml.com/',
    consoleUrl: 'https://dev.runwayml.com/',
    baseURLField: 'runwayBaseURL',
    defaultBaseURL: 'https://api.dev.runwayml.com/v1',
    modelField: 'runwayModel',
    defaultModel: 'gen4_turbo',
    modelSuggestions: ['gen4_turbo', 'gen4.5', 'gen3a_turbo', 'veo3', 'veo3_fast'],
    keyFields: [{ field: 'runwayKeyRef', ref: 'RUNWAY_API_KEY', label: { zh: 'Runway API Key 引用名', en: 'Runway API key reference' } }],
    versionField: 'runwayVersion',
    defaultVersion: '2024-11-06',
    durations: [5, 10],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    features: ['firstFrame', 'aspectRatio'],
    probe: 'none',
    notes: {
      zh: '每个请求都要带 X-Runway-Version 头，版本号可在上面单独改。',
      en: 'Every request carries X-Runway-Version; the version is editable above.',
    },
  },
  'openai-compat': {
    label: 'OpenAI 兼容',
    vendor: { zh: '自建网关 / 中转', en: 'Relay or self-hosted gateway' },
    monogram: 'OA',
    brand: '#6B7280',
    docsUrl: '',
    consoleUrl: '',
    baseURLField: 'compatBaseURL',
    defaultBaseURL: '',
    modelField: 'compatModel',
    defaultModel: '',
    modelSuggestions: ['sora-2', 'sora-2-pro', 'veo3', 'veo3_fast', 'kling-v2-1', 'wan2.2-t2v-plus', 'MiniMax-Hailuo-2.3'],
    keyFields: [{ field: 'compatKeyRef', ref: 'DSH_VIDEO_GEN_COMPAT_KEY', label: { zh: '中转 API Key 引用名', en: 'Relay API key reference' } }],
    durations: [4, 8, 12],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    features: ['firstFrame', 'aspectRatio'],
    probe: 'endpoint',
    requiresBaseURL: true,
    notes: {
      zh: '按 Sora 的线路形状调用自建服务：POST /videos 提交，GET /videos/{id} 轮询，直出 URL 也认。必须填接口地址。',
      en: 'Speaks the Sora wire shape against your own service: POST /videos, poll GET /videos/{id}, and a direct URL reply is accepted. A base URL is required.',
    },
  },
}

/** Provider ids in catalog order, for a stable settings page. */
export const CATALOG_ORDER = Object.keys(PROVIDER_CATALOG)

/** One provider's catalog entry, or a minimal fallback for an unknown id. */
export function catalogOf(provider) {
  return PROVIDER_CATALOG[provider] ?? {
    label: provider,
    vendor: { zh: provider, en: provider },
    monogram: String(provider).slice(0, 2).toUpperCase(),
    brand: '#6B7280',
    docsUrl: '',
    consoleUrl: '',
    baseURLField: `${provider}BaseURL`,
    defaultBaseURL: '',
    modelField: `${provider}Model`,
    defaultModel: '',
    modelSuggestions: [],
    keyFields: [],
    durations: [5, 10],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    features: [],
    probe: 'none',
    notes: { zh: '', en: '' },
  }
}

/**
 * Every config field the catalog can write.
 *
 * The settings route accepts a field only when it is both declared in the
 * plugin's CONFIG_DEFAULTS and listed here, so a catalog edit can never widen
 * the write surface by accident.
 */
export function catalogConfigFields() {
  const fields = new Set()
  for (const entry of Object.values(PROVIDER_CATALOG)) {
    for (const key of ['baseURLField', 'modelField', 'resolutionField', 'versionField']) {
      if (typeof entry[key] === 'string') fields.add(entry[key])
    }
    for (const keyField of entry.keyFields ?? []) fields.add(keyField.field)
  }
  return fields
}

/**
 * The catalog as JSON for the settings page, with each provider's fields
 * resolved against the current values.
 *
 * `values` is the merged config snapshot, so a customized base URL or model
 * shows up already filled in and the page never has to guess a default.
 * `modelCache` is the on-disk model list per provider, so the picker opens with
 * the last known ids instead of an empty list.
 */
export function catalogPayload(values, modelCache = {}) {
  return CATALOG_ORDER.map((provider) => {
    const entry = catalogOf(provider)
    const refs = (entry.keyFields ?? []).map((keyField) => ({
      field: keyField.field,
      ref: typeof values?.[keyField.field] === 'string' && String(values[keyField.field]).trim().length > 0
        ? String(values[keyField.field]).trim()
        : keyField.ref,
      defaultRef: keyField.ref,
      label: keyField.label,
    }))
    const resolutionField = entry.resolutionField
    const cached = typeof modelCache?.[provider] === 'object' && modelCache?.[provider] !== null ? modelCache[provider] : undefined
    const cachedModels = Array.isArray(cached?.models) ? cached.models : []
    return {
      provider,
      label: entry.label,
      vendor: entry.vendor,
      monogram: entry.monogram,
      brand: entry.brand,
      docsUrl: entry.docsUrl,
      consoleUrl: entry.consoleUrl,
      baseURLField: entry.baseURLField,
      baseURL: String(values?.[entry.baseURLField] ?? ''),
      defaultBaseURL: entry.defaultBaseURL,
      modelField: entry.modelField,
      model: String(values?.[entry.modelField] ?? ''),
      defaultModel: entry.defaultModel,
      modelSuggestions: entry.modelSuggestions,
      // A cached list is the provider's own answer, so it outranks the built-in
      // suggestions; the picker merges both and never loses a saved id.
      cachedModels,
      ...cachedModels.length === 0 ? {} : {
        modelsFetchedAt: cached?.fetchedAt,
        modelsSource: cached?.source ?? 'live',
      },
      refs,
      ...resolutionField === undefined ? {} : {
        resolutionField,
        resolutionOptions: entry.resolutionOptions ?? [],
        resolution: String(values?.[resolutionField] ?? entry.defaultResolution ?? ''),
        defaultResolution: entry.defaultResolution ?? '',
      },
      ...entry.versionField === undefined ? {} : {
        versionField: entry.versionField,
        version: String(values?.[entry.versionField] ?? ''),
        defaultVersion: entry.defaultVersion ?? '',
      },
      durations: entry.durations,
      aspectRatios: entry.aspectRatios,
      features: entry.features,
      probe: entry.probe,
      requiresBaseURL: entry.requiresBaseURL === true,
      notes: entry.notes,
    }
  })
}

/**
 * The model picker's option list for one provider: the configured model, the
 * cached list, the provider's documented suggestions, and anything the user
 * pinned, de-duplicated in that order.
 *
 * The first entry is always the effective model, so a select can show it even
 * when it came from a list that has since changed.
 */
export function modelOptionsOf(provider, { values, cache } = {}) {
  const entry = catalogOf(provider)
  const configured = typeof values?.[entry.modelField] === 'string' ? String(values[entry.modelField]).trim() : ''
  const cached = Array.isArray(cache?.[provider]?.models) ? cache[provider].models : []
  const suggested = Array.isArray(entry.modelSuggestions) ? entry.modelSuggestions : []
  const ordered = []
  for (const candidate of [configured, ...cached, ...suggested]) {
    const text = typeof candidate === 'string' ? candidate.trim() : ''
    if (text.length > 0 && !ordered.includes(text)) ordered.push(text)
  }
  return ordered
}
