/**
 * dsh-video-gen client bundle.
 *
 * Three surfaces, each registered into a host slot:
 *
 * - `tool.call.toolview` — the clip card inside a conversation turn.
 * - `conversation.view` — a Gallery tab listing every generated clip.
 * - `plugins.bundle.config` — this plugin's own settings page: a graphical
 *   provider picker, per-provider editors (base URL, model, resolution,
 *   aspect ratio, credentials), and the generation defaults.
 *
 * Everything the settings page renders comes from this plugin's same-origin
 * routes: `/catalog` describes each provider's fields, `/credentials` stores a
 * key through the Host credential service without ever reading it back, `/probe`
 * tests a key without spending a render, and `/models` lists the model ids a
 * provider publishes. Provider credentials therefore never reach this bundle —
 * the page only ever sees "configured" and a masked preview.
 */
window.__ModuleLoader__.load({
  id: 'dsh-video-gen',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const PLUGIN_ID = 'dsh-video-gen'
    const ROUTE_BASE = '/plugins/dsh-video-gen'
    const VIDEO_ROUTE = `${ROUTE_BASE}/video`
    const GALLERY_ROUTE = `${ROUTE_BASE}/gallery`
    const SETTINGS_ROUTE = `${ROUTE_BASE}/settings`
    const CATALOG_ROUTE = `${ROUTE_BASE}/catalog`
    const PROBE_ROUTE = `${ROUTE_BASE}/probe`
    const MODELS_ROUTE = `${ROUTE_BASE}/models`
    const CREDENTIALS_ROUTE = `${ROUTE_BASE}/credentials`

    /** Text in the two languages this bundle ships. */
    const TEXT = {
      galleryTab: { en: 'Clips', zh: '视频' },
      generating: { en: 'Generating video…', zh: '正在生成视频…' },
      failed: { en: 'Video generation failed.', zh: '视频生成失败。' },
      noClip: { en: 'No clip in this result.', zh: '该结果中没有视频。' },
      download: { en: 'Download', zh: '下载' },
      galleryEmpty: { en: 'No clips yet. Generated videos appear here.', zh: '还没有视频。生成的片段会出现在这里。' },
      galleryAll: { en: 'All providers', zh: '全部提供商' },
      deleteClip: { en: 'Remove from gallery', zh: '从画廊移除' },
      deleteHint: { en: 'Removes the gallery entry only; the file stays on disk.', zh: '只移除画廊条目，磁盘上的文件保留。' },
      refresh: { en: 'Reload', zh: '重新读取' },
      loading: { en: 'Loading…', zh: '加载中…' },
      save: { en: 'Save', zh: '保存' },
      saving: { en: 'Saving…', zh: '保存中…' },
      saved: { en: 'Saved. The next tool call uses it.', zh: '已保存，下一次调用即生效。' },
      unsaved: { en: 'Unsaved changes', zh: '有未保存的修改' },
      keyReady: { en: 'key set', zh: '密钥已配置' },
      keyMissing: { en: 'no key', zh: '未配置密钥' },
      setKey: { en: 'Save key', zh: '保存密钥' },
      testKey: { en: 'Test', zh: '测试' },
      testing: { en: 'Testing…', zh: '测试中…' },
      clearKey: { en: 'Clear', zh: '清除' },
      keyPlaceholder: { en: 'paste the API key for this reference', zh: '粘贴该引用名对应的 API 密钥' },
      storeHint: {
        en: 'Keys go to the harness credential service. This page writes them and reads back only "set" plus a masked preview.',
        zh: '密钥写入宿主凭据服务；本页只写不回读，读到的只有「是否已配置」和掩码预览。',
      },
      statePath: { en: 'Settings file', zh: '设置文件' },
      defaults: { en: 'Generation defaults', zh: '生成默认值' },
      defaultProvider: { en: 'Default provider', zh: '默认提供商' },
      aspect: { en: 'Default aspect ratio', zh: '默认画幅' },
      folder: { en: 'Workspace folder', zh: '工作区目录' },
      saveToWorkspace: { en: 'Also save every clip into the workspace', zh: '同时把每段片段存入工作区' },
      pollInterval: { en: 'Poll interval (ms)', zh: '轮询间隔（毫秒）' },
      timeout: { en: 'Task timeout (ms)', zh: '任务超时（毫秒）' },
      maxBytes: { en: 'Max clip bytes', zh: '单片段字节上限' },
      admission: { en: 'Require host admission on the clip route', zh: '预览路由要求宿主准入' },
      providers: { en: 'Providers', zh: '提供商' },
      baseURL: { en: 'Base URL', zh: '接口地址' },
      baseURLHint: { en: 'Leave empty for the vendor default', zh: '留空则用官方默认地址' },
      model: { en: 'Model', zh: '模型' },
      modelHint: { en: 'Leave empty for the provider default', zh: '留空则用该商业默认模型' },
      providerDefault: { en: 'Provider default', zh: '用提供商默认' },
      customModel: { en: 'Other / type an id…', zh: '其他 / 手填模型 ID…' },
      customModelPlaceholder: { en: 'exact model id, e.g. veo3_fast', zh: '准确的模型 ID，例如 veo3_fast' },
      pinModel: { en: 'Keep in list', zh: '记入列表' },
      pinned: { en: 'kept in the picker', zh: '已记入列表' },
      modelsCached: { en: 'model list cached', zh: '模型列表已缓存' },
      refetchModels: { en: 'Refetch', zh: '重新拉取' },
      fetchModels: { en: 'List models', zh: '拉取模型' },
      fetching: { en: 'Listing…', zh: '读取中…' },
      noModels: { en: 'this provider publishes no model list', zh: '该提供商没有模型列表接口' },
      resolution: { en: 'Resolution tier', zh: '分辨率档' },
      version: { en: 'API version', zh: '接口版本' },
      credential: { en: 'Credential', zh: '凭据' },
      credentialRef: { en: 'Reference name', zh: '引用名' },
      durations: { en: 'Durations', zh: '时长档' },
      ratios: { en: 'Aspect ratios', zh: '画幅档' },
      features: { en: 'Capabilities', zh: '支持能力' },
      seconds: { en: 's', zh: ' 秒' },
      docs: { en: 'API docs', zh: '接口文档' },
      console: { en: 'Get a key', zh: '申请密钥' },
      probeOk: { en: 'credential works', zh: '凭据可用' },
      probeAuth: { en: 'the provider refused this key', zh: '提供商拒绝了这个密钥' },
      probeNetwork: { en: 'could not reach the provider', zh: '连不上提供商' },
      probeUpstream: { en: 'the provider answered with an error', zh: '提供商返回了错误' },
      probeConfig: { en: 'the configuration is incomplete', zh: '配置还不完整' },
      advanced: { en: 'Advanced', zh: '高级' },
      emptyGalleryHint: { en: 'Switch back to the conversation and generate a clip.', zh: '回到对话生成一段视频。' },
      summaryPrefix: { en: 'Default provider', zh: '默认提供商' },
      keyUnknown: { en: 'key state unknown', zh: '密钥状态未知' },
      search: { en: 'Search prompts', zh: '搜索提示词' },
      noMatch: { en: 'No clip matches the filter.', zh: '没有符合筛选条件的片段。' },
      ready: { en: 'ready', zh: '可用' },
      notReady: { en: 'needs a key', zh: '待配置' },
    }

    /** Resolve one text key for the page's active locale. */
    function makeT(locale) {
      let active = ''
      try {
        active = locale?.getSnapshot?.()?.active ?? ''
      } catch {
        active = ''
      }
      const lang = String(active).toLowerCase().startsWith('zh') ? 'zh' : 'en'
      return (key) => TEXT[key]?.[lang] ?? TEXT[key]?.en ?? key
    }

    /** The active language tag, for catalog strings that carry both languages. */
    function langOf(locale) {
      let active = ''
      try {
        active = locale?.getSnapshot?.()?.active ?? ''
      } catch {
        active = ''
      }
      return String(active).toLowerCase().startsWith('zh') ? 'zh' : 'en'
    }

    /** Pick one bilingual catalog string. */
    function pick(value, lang) {
      if (typeof value === 'string') return value
      if (value === null || typeof value !== 'object') return ''
      return value[lang] ?? value.en ?? value.zh ?? ''
    }

    /** A `<video>` preview plus its download link. */
    function ClipView(props) {
      const { entry, t, onRemove } = props
      const params = new URLSearchParams()
      if (typeof entry.attachmentId === 'string' && entry.attachmentId.length > 0) {
        params.set('ref', entry.attachmentId)
        params.set('name', String(entry.name ?? 'clip.mp4'))
      } else if (typeof entry.savedTo === 'string' && entry.savedTo.length > 0) {
        params.set('path', entry.savedTo)
      }
      const url = params.toString().length > 0 ? `${VIDEO_ROUTE}?${params.toString()}` : undefined
      const meta = [
        [entry.provider, entry.model].filter(Boolean).join(' / '),
        typeof entry.bytes === 'number' ? `${(entry.bytes / 1048576).toFixed(1)} MB` : undefined,
        typeof entry.durationSeconds === 'number' ? `${String(entry.durationSeconds)}s` : undefined,
        entry.aspectRatio,
      ].filter(Boolean).join(' · ')
      if (url === undefined) {
        return h('div', { className: 'dsh-vg-clip' }, h('div', { className: 'dsh-vg-missing' }, t('noClip')))
      }
      return h('div', { className: 'dsh-vg-clip' },
        h('video', { className: 'dsh-vg-video', controls: true, preload: 'metadata', playsInline: true, src: url }),
        h('div', { className: 'dsh-vg-meta' },
          h('span', { className: 'dsh-vg-caption' }, meta),
          h('a', { className: 'dsh-vg-link', href: url, download: String(entry.name ?? 'clip.mp4') }, t('download')),
          onRemove === undefined ? null : h('button', {
            type: 'button',
            className: 'dsh-vg-link dsh-vg-remove',
            title: t('deleteHint'),
            onClick: () => onRemove(entry),
          }, t('deleteClip')),
        ),
      )
    }

    /** Read the clip entries a tool result recorded, live or replayed. */
    function entriesOf(block) {
      const raw = block?.meta ?? block?.resultView?.meta
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return []
      const list = Array.isArray(raw.videos) ? raw.videos : []
      return list.filter((entry) => typeof entry === 'object' && entry !== null)
    }

    /** The conversation card for both generating tools. */
    function VideoCard(props) {
      const t = makeT(props.locale)
      if (props.phase === 'preparing' || props.phase === 'start') {
        return h('div', { className: 'dsh-vg-card' }, h('div', { className: 'dsh-vg-pending' }, t('generating')))
      }
      if (props.block?.isError === true) {
        return h('div', { className: 'dsh-vg-card' }, h('div', { className: 'dsh-vg-error' }, t('failed')))
      }
      const entries = entriesOf(props.block)
      if (entries.length === 0) {
        return h('div', { className: 'dsh-vg-card' }, h('div', { className: 'dsh-vg-missing' }, t('noClip')))
      }
      return h('div', { className: 'dsh-vg-card' },
        entries.map((entry, index) => h(ClipView, { key: `${String(entry.attachmentId ?? entry.name ?? index)}`, entry, t })),
      )
    }

    /** One labelled text or number field. */
    function Field(props) {
      const { label, value, onChange, type, placeholder, options, hint, min, max, step } = props
      if (Array.isArray(options)) {
        return h('label', { className: 'dsh-vg-field' },
          h('span', { className: 'dsh-vg-label' }, label),
          h('select', {
            className: 'dsh-vg-input',
            value: value ?? '',
            onChange: (event) => onChange(event.target.value),
          }, options.map((option) => h('option', {
            key: String(option.value ?? option),
            value: String(option.value ?? option),
          }, String(option.label ?? option)))),
          hint === undefined ? null : h('span', { className: 'dsh-vg-hint' }, hint),
        )
      }
      return h('label', { className: 'dsh-vg-field' },
        h('span', { className: 'dsh-vg-label' }, label),
        h('input', {
          className: 'dsh-vg-input',
          type: type ?? 'text',
          value: value ?? '',
          placeholder,
          min,
          max,
          step,
          onChange: (event) => onChange(type === 'number' ? event.target.value : event.target.value),
        }),
        hint === undefined ? null : h('span', { className: 'dsh-vg-hint' }, hint),
      )
    }

    /** Toggle rendered as a labelled checkbox. */
    function Toggle(props) {
      return h('label', { className: 'dsh-vg-toggle' },
        h('input', {
          type: 'checkbox',
          checked: props.checked === true,
          onChange: (event) => props.onChange(event.target.checked),
        }),
        h('span', null, props.label),
        props.hint === undefined ? null : h('span', { className: 'dsh-vg-hint' }, props.hint),
      )
    }

    /** A row of small non-interactive chips. */
    function Chips(props) {
      const { items, tone } = props
      if (!Array.isArray(items) || items.length === 0) return null
      return h('div', { className: 'dsh-vg-chips' },
        items.map((item) => h('span', { key: String(item), className: `dsh-vg-chip${tone === undefined ? '' : ` is-${tone}`}` }, String(item))),
      )
    }

    /** One segmented control: a radio group drawn as joined buttons. */
    function Segmented(props) {
      const { label, value, options, onChange } = props
      return h('div', { className: 'dsh-vg-field' },
        h('span', { className: 'dsh-vg-label' }, label),
        h('div', { className: 'dsh-vg-segmented', role: 'group' },
          options.map((option) => h('button', {
            key: String(option),
            type: 'button',
            className: `dsh-vg-segment${String(value) === String(option) ? ' is-on' : ''}`,
            'aria-pressed': String(value) === String(option),
            onClick: () => onChange(option),
          }, String(option)))),
      )
    }

    /** GET one JSON route, surfacing its error text. */    async function getJson(url) {
      const response = await fetch(url, { headers: { accept: 'application/json' } })
      const text = await response.text()
      const body = text.length === 0 ? {} : JSON.parse(text)
      if (!response.ok) throw new Error(body.error ?? `HTTP ${String(response.status)}`)
      return body
    }

    /** POST one JSON route, surfacing its error text. */
    async function postJson(url, value, method = 'POST') {
      const response = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(value ?? {}),
      })
      const text = await response.text()
      const body = text.length === 0 ? {} : JSON.parse(text)
      if (!response.ok) throw new Error(body.error ?? `HTTP ${String(response.status)}`)
      return body
    }

    /** Human byte size for the storage field's hint. */
    function formatBytes(value) {
      const bytes = Number(value)
      if (!Number.isFinite(bytes) || bytes <= 0) return '—'
      if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GiB`
      if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(0)} MiB`
      return `${bytes} B`
    }

    /** The synthetic select value that switches a provider to a hand-typed model id. */
    const CUSTOM_MODEL = '__custom__'

    /**
     * One provider card: identity, readiness, and — when expanded — every field
     * this provider's catalog entry declares.
     */
    function ProviderCard(props) {
      const { entry, lang, t, open, onToggle, draft, valueOf, setField, keyState, keyDraft, onKeyDraft, onSaveKey, onClearKey, probe, onProbe, models, onFetchModels, onPinModel, isDefault, onMakeDefault, customMode, onCustomMode } = props
      const refs = keyState?.length === undefined ? null : keyState
      const configured = Array.isArray(refs) && refs.length > 0 && refs.every((ref) => ref.configured === true)
      const notes = pick(entry.notes, lang)
      const knownModels = useMemo(() => {
        const listed = Array.isArray(models?.list) ? models.list : []
        const cached = Array.isArray(entry.cachedModels) ? entry.cachedModels : []
        const suggestions = Array.isArray(entry.modelSuggestions) ? entry.modelSuggestions : []
        const merged = []
        for (const candidate of [...listed, ...cached, ...suggestions]) {
          const text = typeof candidate === 'string' ? candidate.trim() : ''
          if (text.length > 0 && !merged.includes(text)) merged.push(text)
        }
        return merged
      }, [models?.list, entry.cachedModels, entry.modelSuggestions])
      // The select's options put the saved id first, so reopening the page shows
      // the model actually in effect even when no list contains it.
      const modelOptions = useMemo(() => {
        const current = String(valueOf(entry.modelField) ?? '').trim()
        return current.length > 0 && !knownModels.includes(current) ? [current, ...knownModels] : [...knownModels]
      }, [knownModels, entry.modelField, valueOf(entry.modelField)])
      // A saved id the select has no option for would render as the first
      // option, so an unknown value falls back to the custom branch.
      const savedModel = String(valueOf(entry.modelField) ?? '').trim()
      const cachedHint = models?.cached === true || (models?.cached === undefined && (entry.cachedModels ?? []).length > 0)
      const modelChoice = customMode === true
        ? CUSTOM_MODEL
        : savedModel.length === 0 || modelOptions.includes(savedModel) ? savedModel : CUSTOM_MODEL

      return h('div', { className: `dsh-vg-provider${open ? ' is-open' : ''}${isDefault ? ' is-default' : ''}` },
        h('div', { className: 'dsh-vg-provider-head' },
          h('button', {
            type: 'button',
            className: 'dsh-vg-provider-toggle',
            'aria-expanded': open === true,
            onClick: onToggle,
          },
          h('span', { className: 'dsh-vg-logo', style: { background: entry.brand }, 'aria-hidden': 'true' }, String(entry.monogram ?? '')),
          h('span', { className: 'dsh-vg-provider-title' },
            h('span', { className: 'dsh-vg-provider-name' }, String(entry.label ?? entry.provider)),
            h('span', { className: 'dsh-vg-provider-vendor' }, pick(entry.vendor, lang)),
          ),
          h('span', { className: `dsh-vg-dot${configured ? ' is-on' : ''}` }),
          h('span', { className: 'dsh-vg-provider-state' },
            configured ? t('ready') : `${t('notReady')}${Array.isArray(refs) && refs.length > 0 ? ` · ${refs.filter((ref) => ref.configured !== true).map((ref) => ref.ref).join(', ')}` : ''}`),
          isDefault ? h('span', { className: 'dsh-vg-chip is-brand' }, t('defaultProvider')) : null,
          h('span', { className: 'dsh-vg-caret', 'aria-hidden': 'true' }, open ? '▴' : '▾'),
          ),
        ),
        open ? h('div', { className: 'dsh-vg-provider-body' },
          notes.length > 0 ? h('p', { className: 'dsh-vg-note' }, notes) : null,
          h('div', { className: 'dsh-vg-grid2' },
            h(Field, {
              label: t('baseURL'),
              value: String(valueOf(entry.baseURLField) ?? ''),
              placeholder: String(entry.defaultBaseURL ?? '').length > 0 ? String(entry.defaultBaseURL) : 'https://…',
              hint: String(entry.defaultBaseURL ?? '').length > 0
                ? `${t('baseURLHint')} · ${String(entry.defaultBaseURL)}`
                : t('baseURLHint'),
              onChange: (next) => setField(entry.baseURLField, next),
            }),
            h('label', { className: 'dsh-vg-field' },
              h('span', { className: 'dsh-vg-label' }, t('model')),
              h('div', { className: 'dsh-vg-inline' },
                h('select', {
                  className: 'dsh-vg-input dsh-vg-model-select',
                  // A select cannot display a value it has no option for, so an
                  // unsaved id gets a synthetic option instead of silently
                  // showing the wrong model.
                  value: modelChoice,
                  onChange: (event) => {
                    if (event.target.value === CUSTOM_MODEL) {
                      onCustomMode(true)
                      return
                    }
                    onCustomMode(false)
                    setField(entry.modelField, event.target.value)
                  },
                },
                h('option', { value: '' }, `${t('providerDefault')} · ${String(entry.defaultModel ?? '—')}`),
                modelOptions.map((model) => h('option', { key: model, value: model }, model)),
                h('option', { value: CUSTOM_MODEL }, t('customModel')),
                ),
                h('button', {
                  type: 'button',
                  className: 'dsh-vg-button dsh-vg-small',
                  disabled: models?.busy === true,
                  onClick: onFetchModels,
                }, models?.busy === true ? t('fetching') : cachedHint ? t('refetchModels') : t('fetchModels')),
              ),
              modelChoice === CUSTOM_MODEL ? h('div', { className: 'dsh-vg-inline' },
                h('input', {
                  className: 'dsh-vg-input',
                  type: 'text',
                  value: String(valueOf(entry.modelField) ?? ''),
                  placeholder: t('customModelPlaceholder'),
                  onChange: (event) => setField(entry.modelField, event.target.value),
                }),
                String(valueOf(entry.modelField) ?? '').trim().length > 0 && !knownModels.includes(String(valueOf(entry.modelField)).trim())
                  ? h('button', {
                    type: 'button',
                    className: 'dsh-vg-button dsh-vg-small dsh-vg-ghost',
                    disabled: models?.busy === true,
                    onClick: onPinModel,
                  }, t('pinModel'))
                  : null,
              ) : null,
              h('span', { className: 'dsh-vg-hint' },
                models?.error !== undefined && String(models.error).length > 0
                  ? String(models.error)
                  : cachedHint
                    ? `${t('modelsCached')} · ${String((models?.list ?? entry.cachedModels ?? []).length)} · ${String(models?.list_source ?? entry.modelsSource ?? 'live')}`
                    : models?.supported === false
                      ? t('noModels')
                      : `${t('modelHint')} · ${String(entry.defaultModel ?? '—')}`),
            ),
          ),
          h('div', { className: 'dsh-vg-grid2' },
            entry.resolutionField === undefined ? null : h(Field, {
              label: t('resolution'),
              value: String(valueOf(entry.resolutionField) ?? entry.defaultResolution ?? ''),
              options: (entry.resolutionOptions ?? []).map((option) => ({ value: option, label: option })),
              onChange: (next) => setField(entry.resolutionField, next),
            }),
            entry.versionField === undefined ? null : h(Field, {
              label: t('version'),
              value: String(valueOf(entry.versionField) ?? ''),
              placeholder: String(entry.defaultVersion ?? ''),
              hint: String(entry.defaultVersion ?? ''),
              onChange: (next) => setField(entry.versionField, next),
            }),
          ),
          h('div', { className: 'dsh-vg-meta-row' },
            h('span', { className: 'dsh-vg-label' }, t('durations')),
            h(Chips, { items: (entry.durations ?? []).map((seconds) => `${seconds}${t('seconds')}`) }),
          ),
          h('div', { className: 'dsh-vg-meta-row' },
            h('span', { className: 'dsh-vg-label' }, t('ratios')),
            h(Chips, { items: entry.aspectRatios ?? [] }),
          ),
          h('div', { className: 'dsh-vg-meta-row' },
            h('span', { className: 'dsh-vg-label' }, t('features')),
            h(Chips, {
              tone: 'soft',
              items: (entry.features ?? []).map((feature) => {
                const labels = FEATURE_TEXT[feature]
                return labels === undefined ? String(feature) : (labels[lang] ?? labels.en)
              }),
            }),
          ),
          h('div', { className: 'dsh-vg-cred-block' },
            h('div', { className: 'dsh-vg-cred-title' },
              h('span', { className: 'dsh-vg-section-title' }, t('credential')),
              h('span', { className: 'dsh-vg-hint' }, t('storeHint')),
            ),
            Array.isArray(refs) && refs.length > 0
              ? refs.map((ref) => h('div', { className: 'dsh-vg-cred-row', key: ref.field },
                h('div', { className: 'dsh-vg-cred-head' },
                  h('span', { className: 'dsh-vg-cred-label' }, pick(ref.label, lang) || t('credential')),
                  h('span', { className: `dsh-vg-dot${ref.configured ? ' is-on' : ''}` }),
                  h('span', { className: 'dsh-vg-hint' },
                    ref.configured
                      ? `${t('keyReady')}${typeof ref.masked === 'string' && ref.masked.length > 0 ? ` · ${ref.masked}` : ''}${typeof ref.source === 'string' ? ` · ${ref.source}` : ''}`
                      : t('keyMissing')),
                ),
                h('div', { className: 'dsh-vg-inline' },
                  h('input', {
                    className: 'dsh-vg-input dsh-vg-ref',
                    type: 'text',
                    value: String(valueOf(ref.field) ?? ''),
                    placeholder: String(ref.defaultRef ?? ''),
                    title: t('credentialRef'),
                    onChange: (event) => setField(ref.field, event.target.value),
                  }),
                  h('input', {
                    className: 'dsh-vg-input',
                    type: 'password',
                    autoComplete: 'off',
                    placeholder: t('keyPlaceholder'),
                    value: String(keyDraft[ref.field] ?? ''),
                    onChange: (event) => onKeyDraft(ref.field, event.target.value),
                  }),
                  h('button', {
                    type: 'button',
                    className: 'dsh-vg-button dsh-vg-small',
                    disabled: String(keyDraft[ref.field] ?? '').trim().length === 0,
                    onClick: () => onSaveKey(ref),
                  }, t('setKey')),
                  ref.configured ? h('button', {
                    type: 'button',
                    className: 'dsh-vg-button dsh-vg-small dsh-vg-ghost',
                    onClick: () => onClearKey(ref),
                  }, t('clearKey')) : null,
                ),
              ))
              : h('span', { className: 'dsh-vg-hint' }, t('keyUnknown')),
            h('div', { className: 'dsh-vg-inline' },
              h('button', {
                type: 'button',
                className: 'dsh-vg-button',
                disabled: probe?.busy === true,
                onClick: onProbe,
              }, probe?.busy === true ? t('testing') : t('testKey')),
              probe === undefined || probe.busy === true ? null : h('span', {
                className: `dsh-vg-probe${probe.ok === true ? ' is-ok' : ' is-bad'}`,
              }, probeText(t, probe)),
            ),
          ),
          h('div', { className: 'dsh-vg-inline dsh-vg-links' },
            isDefault ? null : h('button', { type: 'button', className: 'dsh-vg-button dsh-vg-small', onClick: onMakeDefault }, t('defaultProvider')),
            String(entry.docsUrl ?? '').length > 0
              ? h('a', { className: 'dsh-vg-link', href: String(entry.docsUrl), target: '_blank', rel: 'noreferrer' }, t('docs'))
              : null,
            String(entry.consoleUrl ?? '').length > 0
              ? h('a', { className: 'dsh-vg-link', href: String(entry.consoleUrl), target: '_blank', rel: 'noreferrer' }, t('console'))
              : null,
          ),
        ) : null,
      )
    }

    /** One probe outcome as a sentence. */
    function probeText(t, probe) {
      const detail = probe?.detail
      const sentence = detail === 'auth'
        ? t('probeAuth')
        : detail === 'network'
          ? t('probeNetwork')
          : detail === 'upstream'
            ? t('probeUpstream')
            : detail === 'config'
              ? t('probeConfig')
              : t('probeOk')
      const message = typeof probe?.message === 'string' && probe.message.length > 0 ? ` · ${probe.message}` : ''
      const elapsed = typeof probe?.elapsedMs === 'number' ? ` · ${String(probe.elapsedMs)} ms` : ''
      return `${sentence}${message}${elapsed}`
    }

    /** Capability chip labels, kept beside the keys the Host catalog emits. */
    const FEATURE_TEXT = {
      firstFrame: { zh: '首帧图生视频', en: 'First frame' },
      lastFrame: { zh: '尾帧', en: 'Tail frame' },
      negativePrompt: { zh: '负向提示词', en: 'Negative prompt' },
      seed: { zh: '随机种子', en: 'Seed' },
      watermark: { zh: '水印开关', en: 'Watermark' },
      audio: { zh: '带音轨', en: 'Audio track' },
      quality: { zh: '质量档', en: 'Quality tier' },
      resolution: { zh: '分辨率档', en: 'Resolution tier' },
      aspectRatio: { zh: '画幅选择', en: 'Aspect ratio' },
    }

    /**
     * The provider settings page.
     *
     * One GET fills values, the graphical catalog, and each reference's state.
     * A save posts only the fields the user actually touched. Keys are written
     * through `/credentials`, which stores them in the Host credential service;
     * this component never receives a secret back.
     */
    function SettingsPage(props) {
      const t = makeT(props.locale)
      const lang = langOf(props.locale)
      const credentials = props.credentials
      const [values, setValues] = useState(undefined)
      const [catalog, setCatalog] = useState([])
      const [keyState, setKeyState] = useState({})
      const [statePath, setStatePath] = useState('')
      const [draft, setDraft] = useState({})
      const [keyDraft, setKeyDraft] = useState({})
      const [probes, setProbes] = useState({})
      const [models, setModels] = useState({})
      // Which provider cards are in "type an id" mode. It lives above the card
      // because a card is keyed by provider but its mode must survive the
      // parent's re-render, and a collapsed card must reopen the way it was.
      const [customModels, setCustomModels] = useState({})
      const [status, setStatus] = useState('')
      const [loadError, setLoadError] = useState('')
      const [busy, setBusy] = useState(false)
      const [expanded, setExpanded] = useState('')
      const alive = useRef(true)

      const refresh = useCallback(async () => {
        try {
          const body = await getJson(SETTINGS_ROUTE)
          if (!alive.current) return
          setValues(body.values ?? {})
          setCatalog(Array.isArray(body.catalog) ? body.catalog : [])
          setKeyState(typeof body.credentials === 'object' && body.credentials !== null ? body.credentials : {})
          setStatePath(typeof body.statePath === 'string' ? body.statePath : '')
          setDraft({})
          setLoadError('')
          setStatus('')
        } catch (error) {
          // A read failure must be visible: an empty form would look like a
          // plugin with no settings instead of a host that did not answer.
          if (alive.current) setLoadError(error instanceof Error ? error.message : String(error))
        }
      }, [])

      useEffect(() => {
        alive.current = true
        refresh()
        return () => {
          alive.current = false
        }
      }, [refresh])

      const valueOf = useCallback((field) => (
        Object.hasOwn(draft, field) ? draft[field] : values?.[field]
      ), [draft, values])

      const setField = useCallback((field, next) => {
        setDraft((current) => ({ ...current, [field]: next }))
        setStatus('')
      }, [])

      const dirty = Object.keys(draft).length > 0

      const save = useCallback(async () => {
        if (!dirty) return
        setBusy(true)
        setStatus('')
        try {
          const body = await postJson(SETTINGS_ROUTE, { values: draft })
          if (!alive.current) return
          setValues(body.values ?? values ?? {})
          if (Array.isArray(body.catalog)) setCatalog(body.catalog)
          if (typeof body.credentials === 'object' && body.credentials !== null) setKeyState(body.credentials)
          setDraft({})
          setStatus(t('saved'))
        } catch (error) {
          if (alive.current) setStatus(error instanceof Error ? error.message : String(error))
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [dirty, draft, values, t])

      const applyKeyState = useCallback((next) => {
        if (typeof next === 'object' && next !== null) setKeyState(next)
      }, [])

      const saveKey = useCallback(async (ref) => {
        const entered = String(keyDraft[ref.field] ?? '').trim()
        if (entered.length === 0) return
        setBusy(true)
        setStatus('')
        try {
          // The reference name itself may have just been edited, so it is part
          // of the same request: store the key under the name the page shows.
          const name = String(valueOf(ref.field) ?? '').trim() || String(ref.ref ?? '')
          let stored = false
          try {
            const body = await postJson(CREDENTIALS_ROUTE, { ref: name, value: entered })
            applyKeyState(body.credentials)
            stored = true
          } catch (error) {
            // An older host without this route still has the credential remote.
            if (credentials === undefined) throw error
          }
          if (!stored) {
            const result = await credentials.set(name, entered)
            if (result?.ok !== true) throw new Error(result?.error?.message ?? 'the credential service refused the key')
          }
          if (!alive.current) return
          setKeyDraft((current) => ({ ...current, [ref.field]: '' }))
          setStatus(t('saved'))
        } catch (error) {
          if (alive.current) setStatus(error instanceof Error ? error.message : String(error))
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [keyDraft, valueOf, credentials, applyKeyState, t])

      const clearKey = useCallback(async (ref) => {
        setBusy(true)
        setStatus('')
        try {
          const name = String(valueOf(ref.field) ?? '').trim() || String(ref.ref ?? '')
          let cleared = false
          try {
            const body = await postJson(CREDENTIALS_ROUTE, { ref: name, action: 'unset' })
            applyKeyState(body.credentials)
            cleared = true
          } catch {
            if (typeof credentials?.unset !== 'function') throw new Error('this host cannot remove a stored key')
          }
          if (!cleared) await credentials.unset(name)
          if (alive.current) setStatus(t('saved'))
        } catch (error) {
          if (alive.current) setStatus(error instanceof Error ? error.message : String(error))
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [valueOf, credentials, applyKeyState, t])

      const probe = useCallback(async (provider) => {
        setProbes((current) => ({ ...current, [provider]: { busy: true } }))
        try {
          const body = await postJson(PROBE_ROUTE, { provider })
          if (!alive.current) return
          setProbes((current) => ({ ...current, [provider]: { busy: false, ...body } }))
        } catch (error) {
          if (!alive.current) return
          setProbes((current) => ({
            ...current,
            [provider]: { busy: false, ok: false, detail: 'config', message: error instanceof Error ? error.message : String(error) },
          }))
        }
      }, [])

      /**
       * Fetch one provider's model list.
       *
       * `refresh` forces a network round trip; without it the Host answers from
       * the cache it wrote last time, so reopening the page opens with the ids
       * already known.
       */
      const fetchModels = useCallback(async (provider, refresh = false) => {
        setModels((current) => ({ ...current, [provider]: { ...current[provider], busy: true } }))
        try {
          const url = `${MODELS_ROUTE}?provider=${encodeURIComponent(provider)}${refresh ? '&refresh=1' : ''}`
          const body = await getJson(url)
          if (!alive.current) return
          setModels((current) => ({
            ...current,
            [provider]: {
              busy: false,
              supported: body.supported === true,
              list: Array.isArray(body.models) ? body.models : [],
              cached: body.cached === true,
              list_source: typeof body.source === 'string' ? body.source : undefined,
              fetchedAt: typeof body.fetchedAt === 'string' ? body.fetchedAt : undefined,
              error: typeof body.error === 'string' ? body.error : undefined,
            },
          }))
        } catch (error) {
          if (!alive.current) return
          setModels((current) => ({
            ...current,
            [provider]: { ...current[provider], busy: false, supported: false, list: [], error: error instanceof Error ? error.message : String(error) },
          }))
        }
      }, [])

      /**
       * Remember a hand-typed model id in the provider's picker list, so an id
       * the vendor never publishes stays selectable after a reload.
       */
      const pinModel = useCallback(async (provider, model) => {
        const id = String(model ?? '').trim()
        if (id.length === 0) return
        setModels((current) => ({ ...current, [provider]: { ...current[provider], busy: true } }))
        try {
          const existing = Array.isArray(models[provider]?.list) ? models[provider].list : []
          const next = existing.includes(id) ? existing : [...existing, id]
          const body = await postJson(MODELS_ROUTE, { provider, models: next })
          if (!alive.current) return
          setModels((current) => ({
            ...current,
            [provider]: {
              ...current[provider],
              busy: false,
              supported: true,
              list: Array.isArray(body.models) ? body.models : next,
              cached: true,
              list_source: 'manual',
              error: undefined,
            },
          }))
          setStatus(t('saved'))
        } catch (error) {
          if (!alive.current) return
          setModels((current) => ({ ...current, [provider]: { ...current[provider], busy: false } }))
          setStatus(error instanceof Error ? error.message : String(error))
        }
      }, [models, t])

      if (values === undefined) {
        return h('div', { className: 'dsh-vg-page' },
          h('div', { className: 'dsh-vg-pending' }, loadError.length > 0 ? loadError : t('loading')),
          loadError.length > 0
            ? h('button', { type: 'button', className: 'dsh-vg-button', onClick: refresh }, t('refresh'))
            : null,
        )
      }

      const providerOptions = catalog.map((entry) => ({
        value: entry.provider,
        label: `${String(entry.label ?? entry.provider)}${(keyState[entry.provider] ?? []).every((ref) => ref.configured === true) && (keyState[entry.provider] ?? []).length > 0 ? '' : ` · ${t('notReady')}`}`,
      }))

      // The summary view draws only the one-liner the plugin card shows.
      if (props.view === 'summary') {
        const current = String(valueOf('provider') ?? '')
        const entry = catalog.find((candidate) => candidate.provider === current)
        return h('span', null, `${t('summaryPrefix')}: ${String(entry?.label ?? current)} · ${String(valueOf('defaultAspectRatio') ?? '16:9')} · ${String(valueOf('workspaceFolder') ?? 'videos')}/`)
      }

      return h('div', { className: 'dsh-vg-page' },
        h('div', { className: 'dsh-vg-card-box' },
          h('div', { className: 'dsh-vg-section-title' }, t('defaults')),
          h('div', { className: 'dsh-vg-grid2' },
            h(Field, {
              label: t('defaultProvider'),
              value: String(valueOf('provider') ?? ''),
              options: providerOptions,
              onChange: (next) => setField('provider', next),
            }),
            h(Segmented, {
              label: t('aspect'),
              value: String(valueOf('defaultAspectRatio') ?? '16:9'),
              options: ['16:9', '9:16', '1:1', '4:3', '3:4'],
              onChange: (next) => setField('defaultAspectRatio', next),
            }),
          ),
          h('div', { className: 'dsh-vg-grid2' },
            h(Field, {
              label: t('folder'),
              value: String(valueOf('workspaceFolder') ?? ''),
              onChange: (next) => setField('workspaceFolder', next),
            }),
            h(Field, {
              label: t('maxBytes'),
              type: 'number',
              min: 1048576,
              max: 4294967296,
              step: 1048576,
              value: String(valueOf('maxVideoBytes') ?? ''),
              hint: formatBytes(valueOf('maxVideoBytes')),
              onChange: (next) => setField('maxVideoBytes', Number(next)),
            }),
          ),
          h('div', { className: 'dsh-vg-grid2' },
            h(Field, {
              label: t('pollInterval'),
              type: 'number',
              min: 2000,
              max: 60000,
              step: 500,
              value: String(valueOf('pollIntervalMs') ?? ''),
              onChange: (next) => setField('pollIntervalMs', Number(next)),
            }),
            h(Field, {
              label: t('timeout'),
              type: 'number',
              min: 60000,
              max: 3600000,
              step: 30000,
              value: String(valueOf('taskTimeoutMs') ?? ''),
              onChange: (next) => setField('taskTimeoutMs', Number(next)),
            }),
          ),
          h(Toggle, {
            label: t('saveToWorkspace'),
            checked: valueOf('saveToWorkspace') !== false,
            onChange: (next) => setField('saveToWorkspace', next),
          }),
          h(Toggle, {
            label: t('admission'),
            checked: valueOf('requireHostAdmission') === true,
            onChange: (next) => setField('requireHostAdmission', next),
          }),
        ),
        h('div', { className: 'dsh-vg-card-box' },
          h('div', { className: 'dsh-vg-section-title' }, t('providers')),
          h('div', { className: 'dsh-vg-hint' }, t('storeHint')),
          catalog.map((entry) => h(ProviderCard, {
            key: entry.provider,
            entry,
            lang,
            t,
            open: expanded === entry.provider,
            onToggle: () => setExpanded(expanded === entry.provider ? '' : entry.provider),
            draft,
            valueOf,
            setField,
            keyState: keyState[entry.provider],
            keyDraft,
            onKeyDraft: (field, next) => setKeyDraft((current) => ({ ...current, [field]: next })),
            onSaveKey: saveKey,
            onClearKey: clearKey,
            probe: probes[entry.provider],
            onProbe: () => probe(entry.provider),
            models: models[entry.provider],
            onFetchModels: () => fetchModels(entry.provider, (models[entry.provider]?.cached === true) || (entry.cachedModels ?? []).length > 0),
            onPinModel: () => pinModel(entry.provider, String(valueOf(entry.modelField) ?? '')),
            customMode: customModels[entry.provider] === true,
            onCustomMode: (on) => setCustomModels((current) => ({ ...current, [entry.provider]: on })),
            isDefault: String(valueOf('provider') ?? '') === entry.provider,
            onMakeDefault: () => setField('provider', entry.provider),
          })),
        ),
        h('div', { className: 'dsh-vg-footer' },
          h('button', { type: 'button', className: 'dsh-vg-button is-primary', disabled: busy || !dirty, onClick: save },
            busy ? t('saving') : t('save')),
          h('button', { type: 'button', className: 'dsh-vg-button dsh-vg-ghost', disabled: busy, onClick: refresh }, t('refresh')),
          dirty ? h('span', { className: 'dsh-vg-status is-warn' }, t('unsaved')) : null,
          status.length > 0 ? h('span', { className: 'dsh-vg-status' }, status) : null,
          statePath.length > 0 ? h('span', { className: 'dsh-vg-hint dsh-vg-state-path' }, `${t('statePath')}: ${statePath}`) : null,
        ),
      )
    }

    /** The Gallery tab: every generated clip, filterable and removable. */
    function GalleryTab(props) {
      const t = makeT(props.locale)
      const [clips, setClips] = useState(undefined)
      const [providers, setProviders] = useState([])
      const [filter, setFilter] = useState('')
      const [query, setQuery] = useState('')
      const [error, setError] = useState('')
      const alive = useRef(true)

      const refresh = useCallback(async () => {
        try {
          const body = await getJson(GALLERY_ROUTE)
          if (!alive.current) return
          setClips(Array.isArray(body.clips) ? body.clips : [])
          setProviders(Array.isArray(body.providers) ? body.providers : [])
          setError('')
        } catch (caught) {
          if (alive.current) setError(caught instanceof Error ? caught.message : String(caught))
        }
      }, [])

      useEffect(() => {
        alive.current = true
        refresh()
        return () => {
          alive.current = false
        }
      }, [refresh])

      const remove = useCallback(async (entry) => {
        try {
          await postJson(`${GALLERY_ROUTE}?action=delete`, { key: entry.key })
          await refresh()
        } catch (caught) {
          if (alive.current) setError(caught instanceof Error ? caught.message : String(caught))
        }
      }, [refresh])

      const shown = useMemo(() => {
        const list = clips ?? []
        const byProvider = filter.length === 0 ? list : list.filter((entry) => entry.provider === filter)
        const needle = query.trim().toLowerCase()
        if (needle.length === 0) return byProvider
        return byProvider.filter((entry) => String(entry.prompt ?? '').toLowerCase().includes(needle) || String(entry.name ?? '').toLowerCase().includes(needle))
      }, [clips, filter, query])

      if (clips === undefined) return h('div', { className: 'dsh-vg-gallery' }, h('div', { className: 'dsh-vg-pending' }, t('loading')))

      return h('div', { className: 'dsh-vg-gallery' },
        h('div', { className: 'dsh-vg-gallery-bar' },
          h('select', {
            className: 'dsh-vg-input dsh-vg-filter',
            value: filter,
            onChange: (event) => setFilter(event.target.value),
          },
          h('option', { value: '' }, t('galleryAll')),
          providers.map((provider) => h('option', { key: provider, value: provider }, provider)),
          ),
          h('input', {
            className: 'dsh-vg-input dsh-vg-filter',
            type: 'search',
            value: query,
            placeholder: t('search'),
            onChange: (event) => setQuery(event.target.value),
          }),
          h('span', { className: 'dsh-vg-hint' }, `${shown.length} / ${(clips ?? []).length}`),
          h('button', { type: 'button', className: 'dsh-vg-button dsh-vg-secondary', onClick: refresh }, t('refresh')),
          error.length > 0 ? h('span', { className: 'dsh-vg-status is-warn' }, error) : null,
        ),
        shown.length === 0
          ? h('div', { className: 'dsh-vg-empty' },
            h('div', null, (clips ?? []).length === 0 ? t('galleryEmpty') : t('noMatch')),
            h('div', { className: 'dsh-vg-hint' }, t('emptyGalleryHint')),
          )
          : h('div', { className: 'dsh-vg-grid' },
            shown.map((entry) => h('div', { className: 'dsh-vg-tile', key: String(entry.key) },
              h(ClipView, { entry, t, onRemove: remove }),
              typeof entry.prompt === 'string' && entry.prompt.length > 0
                ? h('div', { className: 'dsh-vg-prompt', title: entry.prompt }, entry.prompt)
                : null,
              typeof entry.createdAt === 'string' && entry.createdAt.length > 0
                ? h('div', { className: 'dsh-vg-hint' }, entry.createdAt.replace('T', ' ').replace(/\..*$/, ''))
                : null,
            )),
          ),
      )
    }

    const STYLE = `
.dsh-vg-card { display: flex; flex-direction: column; gap: 10px; }
.dsh-vg-clip { display: flex; flex-direction: column; gap: 6px; }
.dsh-vg-video { width: 100%; max-width: 420px; border-radius: 10px; background: #000; display: block; }
.dsh-vg-meta { display: flex; align-items: center; gap: 10px; font-size: 12px; opacity: .78; flex-wrap: wrap; }
.dsh-vg-caption { font-variant-numeric: tabular-nums; }
.dsh-vg-link { background: none; border: 0; padding: 0; font: inherit; color: var(--dsw-alias-brand-primary, #4c78ff); text-decoration: none; cursor: pointer; }
.dsh-vg-link:hover { text-decoration: underline; }
.dsh-vg-remove { color: inherit; opacity: .75; text-decoration: underline; }
.dsh-vg-pending { font-size: 13px; opacity: .7; }
.dsh-vg-error { font-size: 13px; color: var(--dsw-alias-state-error-primary, #c0392b); }
.dsh-vg-missing { font-size: 12px; opacity: .6; }
.dsh-vg-gallery { display: flex; flex-direction: column; gap: 14px; padding: 16px; overflow: auto; height: 100%; box-sizing: border-box; }
.dsh-vg-gallery-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dsh-vg-filter { width: auto; min-width: 150px; }
.dsh-vg-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 16px; align-items: start; }
.dsh-vg-tile { display: flex; flex-direction: column; gap: 6px; padding: 10px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.28)); border-radius: 12px; background: var(--dsw-alias-bg-layer-1, transparent); }
.dsh-vg-tile .dsh-vg-video { max-width: none; }
.dsh-vg-prompt { font-size: 12px; opacity: .8; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
.dsh-vg-empty { display: flex; flex-direction: column; gap: 6px; align-items: center; justify-content: center; padding: 48px 0; opacity: .75; }

.dsh-vg-page { display: flex; flex-direction: column; gap: 14px; padding: 2px 2px 10px; }
.dsh-vg-card-box { display: flex; flex-direction: column; gap: 12px; padding: 14px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.24)); border-radius: 14px; background: var(--dsw-alias-bg-layer-1, rgba(127,127,127,.03)); }
.dsh-vg-section { display: flex; flex-direction: column; gap: 10px; }
.dsh-vg-section-title { font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary, inherit); }
.dsh-vg-grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
.dsh-vg-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dsh-vg-label { font-size: 12px; color: var(--dsw-alias-label-secondary, inherit); opacity: .85; }
.dsh-vg-input { font: inherit; font-size: 13px; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35)); background: var(--dsw-alias-bg-base, transparent); color: var(--dsw-alias-label-primary, inherit); width: 100%; box-sizing: border-box; min-width: 0; }
.dsh-vg-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #4c78ff); outline-offset: 1px; }
.dsh-vg-ref { max-width: 210px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.dsh-vg-toggle { display: flex; align-items: center; gap: 8px; font-size: 13px; flex-wrap: wrap; }
.dsh-vg-inline { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-vg-segmented { display: inline-flex; flex-wrap: wrap; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35)); border-radius: 9px; overflow: hidden; }
.dsh-vg-segment { font: inherit; font-size: 12.5px; padding: 5px 11px; border: 0; border-right: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.22)); background: none; color: inherit; cursor: pointer; }
.dsh-vg-segment:last-child { border-right: 0; }
.dsh-vg-segment.is-on { background: var(--dsw-alias-brand-primary, #4c78ff); color: #fff; }
.dsh-vg-button { font: inherit; font-size: 13px; padding: 6px 12px; border-radius: 8px; cursor: pointer; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35)); background: var(--dsw-alias-bg-layer-1, transparent); color: inherit; }
.dsh-vg-button:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary, #4c78ff); }
.dsh-vg-button:disabled { opacity: .5; cursor: default; }
.dsh-vg-button.is-primary { background: var(--dsw-alias-brand-primary, #4c78ff); border-color: transparent; color: #fff; }
.dsh-vg-button.dsh-vg-small { font-size: 12px; padding: 4px 9px; }
.dsh-vg-button.dsh-vg-ghost { background: none; }
.dsh-vg-secondary { opacity: .9; }
.dsh-vg-hint { font-size: 11.5px; color: var(--dsw-alias-label-secondary, inherit); opacity: .7; word-break: break-word; }
.dsh-vg-status { font-size: 12px; color: var(--dsw-alias-label-secondary, inherit); }
.dsh-vg-status.is-warn { color: var(--dsw-alias-state-warn-primary, #b26a00); }
.dsh-vg-state-path { margin-left: auto; }
.dsh-vg-footer { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; position: sticky; bottom: 0; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.24)); border-radius: 12px; background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-base, transparent)); }

.dsh-vg-provider { border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.26)); border-radius: 12px; overflow: hidden; background: var(--dsw-alias-bg-base, transparent); }
.dsh-vg-provider.is-default { border-color: var(--dsw-alias-brand-primary, #4c78ff); }
.dsh-vg-provider-head { display: flex; align-items: center; gap: 10px; padding: 8px 10px; }
.dsh-vg-provider-toggle { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; text-align: left; }
.dsh-vg-logo { flex: none; width: 28px; height: 28px; border-radius: 8px; color: #fff; font-size: 11px; font-weight: 700; letter-spacing: .02em; display: flex; align-items: center; justify-content: center; }
.dsh-vg-provider-title { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.dsh-vg-provider-name { font-size: 13px; font-weight: 600; }
.dsh-vg-provider-vendor { font-size: 11.5px; color: var(--dsw-alias-label-secondary, inherit); opacity: .72; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-vg-provider-state { font-size: 11.5px; color: var(--dsw-alias-label-secondary, inherit); opacity: .8; flex: none; }
.dsh-vg-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary, rgba(127,127,127,.5)); flex: none; }
.dsh-vg-dot.is-on { background: var(--dsw-alias-state-success-primary, #2fa36b); }
.dsh-vg-caret { flex: none; font-size: 10px; opacity: .6; }
.dsh-vg-provider-body { display: flex; flex-direction: column; gap: 12px; padding: 4px 12px 14px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18)); }
.dsh-vg-note { margin: 8px 0 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary, inherit); opacity: .85; }
.dsh-vg-meta-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-vg-chips { display: flex; gap: 6px; flex-wrap: wrap; }
.dsh-vg-chip { font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.3)); color: var(--dsw-alias-label-secondary, inherit); }
.dsh-vg-chip.is-soft { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.08)); border-color: transparent; }
.dsh-vg-chip.is-brand { background: var(--dsw-alias-brand-primary, #4c78ff); border-color: transparent; color: #fff; }
.dsh-vg-cred-block { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 10px; background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.06)); }
.dsh-vg-cred-title { display: flex; flex-direction: column; gap: 2px; }
.dsh-vg-cred-row { display: flex; flex-direction: column; gap: 6px; }
.dsh-vg-cred-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-vg-cred-label { font-size: 12px; font-weight: 600; }
.dsh-vg-probe { font-size: 11.5px; }
.dsh-vg-probe.is-ok { color: var(--dsw-alias-state-success-primary, #2fa36b); }
.dsh-vg-probe.is-bad { color: var(--dsw-alias-state-error-primary, #c0392b); }
.dsh-vg-links { margin-top: 2px; }
`

    return {
      // The settings page reads and writes credentials through the plugin's own
      // routes, so only the slot registry and locale are hard requirements; the
      // credential remote stays optional for hosts that expose one.
      inject: ['slots', 'connection', 'remote', 'locale'],
      apply(ctx) {
        const locale = ctx.get('locale')

        /**
         * Stable delegating view of the credential remote.
         *
         * The remote may mount after this plugin, and the host caches the inject
         * face, so the face holds this proxy and the proxy resolves the current
         * remote on each call.
         */
        const credentialsRef = { current: undefined }
        const adoptRemote = () => {
          const remote = ctx.get('remote.credentials')
          if (remote !== undefined && typeof remote.describe === 'function' && typeof remote.set === 'function') {
            credentialsRef.current = remote
            return true
          }
          const legacy = ctx.get('connection')?.api?.credentials
          if (legacy !== undefined && typeof legacy.describe === 'function' && typeof legacy.set === 'function') {
            credentialsRef.current = {
              async describe(refs) {
                const response = await legacy.describe({ refs })
                return response?.result?.ok === true
                  ? { ok: true, value: response.result.value?.credentials ?? {} }
                  : { ok: false }
              },
              async set(ref, value) {
                const response = await legacy.set({ ref, value })
                return response?.result?.ok === true ? { ok: true } : { ok: false, error: response?.result?.error }
              },
              async unset(ref) {
                if (typeof legacy.unset !== 'function') return { ok: false }
                const response = await legacy.unset({ ref })
                return response?.result?.ok === true ? { ok: true } : { ok: false, error: response?.result?.error }
              },
            }
            return true
          }
          return false
        }
        const credentials = {
          describe(refs) {
            if (credentialsRef.current === undefined) return Promise.resolve({ ok: false })
            return credentialsRef.current.describe(refs)
          },
          set(ref, value) {
            if (credentialsRef.current === undefined) {
              return Promise.resolve({ ok: false, error: { message: 'the credential service is unavailable in this host' } })
            }
            return credentialsRef.current.set(ref, value)
          },
          unset(ref) {
            if (typeof credentialsRef.current?.unset !== 'function') {
              return Promise.resolve({ ok: false, error: { message: 'this host cannot remove a stored key' } })
            }
            return credentialsRef.current.unset(ref)
          },
        }
        adoptRemote()

        ctx.effect(() => {
          const style = document.createElement('style')
          style.dataset.plugin = PLUGIN_ID
          style.textContent = STYLE
          document.head.appendChild(style)
          return () => style.remove()
        }, 'dsh-video-gen: styles')

        // Conversation cards for both generating tools.
        for (const key of ['generate_video', 'generate_videos']) {
          ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
            name: 'tool.call.toolview',
            key,
            inject: () => ({ locale }),
          }, VideoCard))
        }

        // The Gallery tab beside the conversation.
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: 'video-gallery',
          order: 30,
          label: () => makeT(locale)('galleryTab'),
          inject: () => ({ locale }),
        }, GalleryTab))

        // The plugin's own settings page in Plugins > dsh-video-gen.
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: PLUGIN_ID,
          inject: () => ({ locale, credentials }),
        }, SettingsPage))
      },
    }
  },
})
