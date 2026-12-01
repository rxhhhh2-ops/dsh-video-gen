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
    const WORKBENCH_ROUTE = `${ROUTE_BASE}/workbench`
    const WORKBENCH_ASSET_ROUTE = `${ROUTE_BASE}/workbench-asset`
const WORKBENCH_IMAGE_ROUTE = `${ROUTE_BASE}/workbench-image`
    const WORKBENCH_JOB_ROUTE = `${ROUTE_BASE}/workbench-job`
    const WORKBENCH_TAIL_ROUTE = `${ROUTE_BASE}/workbench-tail`
    const WORKBENCH_EXPORT_ROUTE = `${ROUTE_BASE}/workbench-export`
    /** The sidebar icon id and the `main` key share this value. */
    const WORKBENCH_PANEL_ID = 'video-workbench'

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

      // Workbench
      workbenchPanel: { en: 'Video workbench', zh: '视频工作台' },
      wbTab: { en: 'Workbench', zh: '工作台' },
      wbTitle: { en: 'Story workbench', zh: '剧情工作台' },
      wbEmpty: { en: 'No storyboard yet. Create one to lay out scenes on the canvas.', zh: '还没有工作流。新建一个，把场景摆到画布上。' },
      wbNew: { en: 'New storyboard', zh: '新建工作流' },
      wbNewName: { en: 'Storyboard name', zh: '工作流名称' },
      wbDelete: { en: 'Delete', zh: '删除' },
      wbDeleteConfirm: { en: 'Delete this storyboard and its scene settings? Generated clips stay on disk.', zh: '删除这个工作流和它的场景配置？已生成的视频文件会保留。' },
      wbAddScene: { en: 'Add scene', zh: '添加场景' },
      wbScene: { en: 'Scene', zh: '场景' },
      wbScenes: { en: 'Scenes', zh: '场景' },
      wbCanvasHint: { en: 'Drag a node to move it. Drag from the right dot to the left dot of another scene to link them.', zh: '拖动节点移动位置。从一个节点右侧的点拖到另一个节点左侧的点即可连线。' },
      wbNoChainHint: { en: 'Select a scene to work on its chain.', zh: '选一个场景来编辑它所在的链。' },
      wbRename: { en: 'Rename', zh: '重命名' },
      wbDuplicate: { en: 'Duplicate', zh: '复制' },
      wbDeleteScene: { en: 'Delete scene', zh: '删除场景' },
      wbDeleteSceneAsk: { en: 'Delete this scene? Its neighbours are reconnected and everything downstream is marked stale.', zh: '确定删除这个场景？它的上下游会重新连起来，下游会标记为失效。' },
      wbDeleteSceneConfirm: { en: 'Deleting a middle scene reconnects its neighbours and marks everything downstream stale.', zh: '删除中间的场景会自动重连前后，并把下游全部标记为已失效。' },
      wbDuration: { en: 'Duration', zh: '生成时长' },
      wbSeconds: { en: 's', zh: ' 秒' },
      wbDurationRounds: { en: 'The provider will use ', zh: '该提供商将取整为 ' },
      wbTailPreview: { en: 'Join frame', zh: '衔接首帧' },
      wbTailPreviewHint: { en: 'This is the frame the joined scene starts from.', zh: '衔接场景会从这一帧开始生成。' },
      wbChainHead: { en: 'Start from', zh: '起始场景' },
      wbZoomIn: { en: 'Zoom in', zh: '放大' },
      wbZoomOut: { en: 'Zoom out', zh: '缩小' },
      wbZoomReset: { en: 'Reset zoom', zh: '实际大小' },
      wbUndoAsset: { en: 'Material removed', zh: '已删除素材' },
      wbUndoSegment: { en: 'Moment removed', zh: '已删除时间点' },
      wbUndoScene: { en: 'Scene deleted', zh: '已删除场景' },
      wbUndo: { en: 'Undo', zh: '撤销' },
      wbUndoHint: { en: 'Undo puts it back where it was.', zh: '撤销会把它放回原来的位置。' },
      wbScript: { en: 'Script', zh: '导出脚本' },
      wbScriptTitle: { en: 'Storyboard script', zh: '分镜脚本' },
      wbScriptHint: { en: 'Plain text: a person can read it, diff it, or paste it into a message.', zh: '纯文本，能直接读、进 git、贴进聊天。' },
      wbScriptCopy: { en: 'Copy', zh: '复制' },
      wbScriptDownload: { en: 'Save as .txt', zh: '存成 .txt' },
      wbScriptCopied: { en: 'Copied', zh: '已复制' },
      wbGlobal: { en: 'Global prompt', zh: '全局提示词' },
      wbGlobalHint: { en: 'Style, quality, camera language. Applies to every scene; a scene prompt wins on the same dimension.', zh: '画风、画质、镜头语言。作用于所有场景；同一维度以场景提示词为准。' },
      wbSceneGlobal: { en: 'Scene prompt prefix', zh: '本场景提示词前缀' },
      wbSceneGlobalHint: { en: 'Empty means inherit the storyboard global prompt.', zh: '留空则继承工作流的全局提示词。' },
      wbTimeline: { en: 'Timed prompt', zh: '分段时间轴' },
      wbTimelineHint: { en: 'Seconds from the scene start. A moment with no row holds the previous state.', zh: '从场景开始计算的秒数。没有行的时段表示维持上一状态。' },
      wbAddSegment: { en: 'Add moment', zh: '添加时间点' },
      wbFrom: { en: 'from', zh: '起' },
      wbTo: { en: 'to', zh: '止' },
      wbRemove: { en: 'Remove', zh: '删除' },
      wbOverflow: { en: 'beyond the duration; will be trimmed', zh: '超出时长，将被裁剪' },
      wbGap: { en: 'holds the previous state', zh: '维持上一状态' },
      wbDangling: { en: 'unknown material', zh: '引用了不存在的素材' },
      wbAssets: { en: 'Materials', zh: '素材' },
      wbAssetName: { en: 'Name', zh: '名称' },
      wbAssetKind: { en: 'Kind', zh: '类型' },
      wbKindCharacter: { en: 'character', zh: '角色' },
      wbKindBackground: { en: 'background', zh: '背景' },
      wbKindProp: { en: 'prop', zh: '道具' },
      wbUpload: { en: 'Upload image', zh: '上传图片' },
      wbLinkingHint: { en: 'Pick the next scene', zh: '点另一个场景完成连线' },
      wbCancelLink: { en: 'Cancel', zh: '取消连线' },
      wbAddAsset: { en: 'Add material', zh: '添加素材' },
      wbAddShort: { en: 'Add', zh: '添加' },
      wbNoAsset: { en: 'no material yet', zh: '还没有素材' },
      wbPickFile: { en: 'Choose an image', zh: '选一张图片' },
      wbAssetAdded: { en: 'Material added', zh: '素材已添加' },
      wbAssetRequired: { en: 'A scene needs a background material.', zh: '场景需要一张背景素材。' },
      wbMention: { en: 'Insert material', zh: '插入素材' },
      wbParams: { en: 'Scene parameters', zh: '场景参数' },
      wbParamsInherit: { en: 'Inherit storyboard parameters', zh: '跟随工作流参数' },
      wbParamsAligned: { en: 'Aligned with the upstream scene', zh: '已与上游对齐' },
      wbContinuation: { en: 'continue from previous', zh: '衔接上一场景' },
      wbContinuationOn: { en: 'On', zh: '开' },
      wbContinuationOff: { en: 'Off', zh: '关' },
      wbMismatchTitle: { en: 'Backgrounds differ', zh: '背景不一致' },
      wbMismatchBody: {
        en: 'The two scenes use different backgrounds. Joining them directly may jump. Either turn the join off, or unify the backgrounds.',
        zh: '检测到前后场景背景不一致，直接衔接可能导致画面跳变。建议关闭衔接，或统一前后背景素材。',
      },
      wbMismatchOff: { en: 'Turn the join off', zh: '关闭衔接' },
      wbMismatchKeep: { en: 'Keep the join', zh: '保持衔接' },
      wbGenerate: { en: 'Generate whole chain', zh: '生成整条链' },
      wbRegenerate: { en: 'Regenerate this scene', zh: '重新生成此场景' },
      wbRegenerateStale: { en: 'Regenerate every stale scene', zh: '重新生成所有失效场景' },
      wbIgnoreStale: { en: 'Keep old results', zh: '忽略并保留旧结果' },
      wbIgnoreStaleConfirm: { en: 'The result may not be continuous. Keep the old clips anyway?', zh: '结果可能不连续，确定保留旧结果？' },
      wbCancel: { en: 'Cancel', zh: '取消生成' },
      wbProgress: { en: 'Progress', zh: '进度' },
      wbStaleBanner: { en: 'Some scenes are stale: the result may not be continuous.', zh: '存在已失效场景：结果可能不连续。' },
      wbStaleReason: { en: 'stale because', zh: '已失效：' },
      wbPlayAll: { en: 'Play the chain', zh: '连续播放' },
      wbExport: { en: 'Compose video', zh: '合成成片' },
      wbExporting: { en: 'Composing…', zh: '合成中…' },
      wbTransition: { en: 'Transition', zh: '转场' },
      wbTransitionNone: { en: 'none (concatenate)', zh: '无（直接拼接）' },
      wbTransitionFade: { en: 'fade', zh: '叠化' },
      wbTransitionMs: { en: 'Transition length (ms)', zh: '转场时长（毫秒）' },
      wbTailSkip: { en: 'Frames to skip at the tail', zh: '尾帧跳过帧数' },
      wbStatusEmpty: { en: 'not configured', zh: '待配置' },
      wbStatusReady: { en: 'ready', zh: '待生成' },
      wbStatusPending: { en: 'queued', zh: '排队中' },
      wbStatusGenerating: { en: 'generating', zh: '生成中' },
      wbStatusSucceeded: { en: 'done', zh: '成功' },
      wbStatusFailed: { en: 'failed', zh: '失败' },
      wbStatusStale: { en: 'stale', zh: '已失效' },
      wbStatusCancelled: { en: 'cancelled', zh: '已取消' },
      wbFromTail: { en: 'first frame: tail of the previous scene', zh: '首帧：来自上一场景的尾帧' },
      wbFromAsset: { en: 'first frame: own material', zh: '首帧：自身素材' },
      wbTabCanvas: { en: 'Canvas', zh: '画布' },
      wbTabScene: { en: 'Scene', zh: '场景' },
      wbTabOutput: { en: 'Output', zh: '成片' },
      wbTabScript: { en: 'Script', zh: '脚本' },
      wbScriptPreviewing: { en: 'Rendering the script…', zh: '正在生成脚本…' },
      wbScriptChainHint: { en: 'Only the selected chain is in this script. Pick another start scene to render a different one.', zh: '这份脚本只包含当前选中的那条链，切换起始场景可以导出另外几条。' },
      wbNoPrompt: { en: 'this scene has no prompt yet', zh: '这个场景还没有提示词' },
      wbBlocked: { en: 'Generation is blocked by:', zh: '生成被这些原因挡住：' },
      wbJobDone: { en: 'finished', zh: '已完成' },
      wbJobPartial: { en: 'finished with failures', zh: '部分失败' },
      wbJobCancelled: { en: 'cancelled', zh: '已取消' },
      wbChainCount: { en: 'chains', zh: '条链' },
      wbJumpTo: { en: 'Jump to scene', zh: '跳到场景' },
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

    // -----------------------------------------------------------------------
    // Workbench
    // -----------------------------------------------------------------------

    /**
     * Node geometry on the canvas.
     *
     * Tall enough for the material strip and two lines of prompt: a scene block
     * is the thing a user actually works in, so it carries its own add-image
     * buttons rather than making them open a side panel first.
     */
    const NODE_WIDTH = 224
    const NODE_HEIGHT = 190

    /** The status label of one scene. */
    function statusText(t, status) {
      const map = {
        empty: 'wbStatusEmpty',
        ready: 'wbStatusReady',
        pending: 'wbStatusPending',
        generating: 'wbStatusGenerating',
        succeeded: 'wbStatusSucceeded',
        failed: 'wbStatusFailed',
        stale: 'wbStatusStale',
        cancelled: 'wbStatusCancelled',
      }
      return t(map[status] ?? 'wbStatusEmpty')
    }

    /**
     * A timeline row's advisory flags, computed from the Host's normalized view.
     *
     * The editor renders the raw stored rows; the Host's view carries the
     * clipped copy with resolved mentions, so the flags are looked up there by
     * segment id rather than recomputed in the browser.
     */
    function segmentFlags(normalized, segment) {
      const issues = Array.isArray(normalized?.issues) ? normalized.issues : []
      const normalizedSegments = Array.isArray(normalized?.segments) ? normalized.segments : []
      const resolved = normalizedSegments.find((entry) => entry.id === segment.id)
      const keyed = normalized?.mentions?.[segment.id]
      const mentions = Array.isArray(keyed)
        ? keyed
        : (Array.isArray(resolved?.mentions) ? resolved.mentions : [])
      return {
        overflow: issues.some((issue) => issue.segmentId === segment.id && issue.code === 'overflow'),
        dangling: mentions.some((mention) => mention.assetId === null),
      }
    }

    /** Draw one edge as an orthogonal elbow with an arrow head. */
    function EdgeView(props) {
      const { edge, from, to, onToggle, onRemove, t } = props
      const x1 = from.x + NODE_WIDTH
      const y1 = from.y + NODE_HEIGHT / 2
      const x2 = to.x
      const y2 = to.y + NODE_HEIGHT / 2
      const midX = (x1 + x2) / 2
      const path = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2 - 8} ${y2}`
      const joined = edge.continuation === true
      return h('g', { className: `dsh-vg-edge${joined ? ' is-joined' : ''}` },
        h('path', { d: path, fill: 'none', stroke: 'currentColor', strokeWidth: joined ? 2 : 1.5, strokeDasharray: joined ? undefined : '5 4' }),
        h('path', {
          d: `M ${x2 - 8} ${y2 - 5} L ${x2} ${y2} L ${x2 - 8} ${y2 + 5} Z`,
          fill: 'currentColor',
        }),
        h('g', { className: 'dsh-vg-edge-actions', transform: `translate(${String(midX)} ${String(y1)})` },
          h('title', null, joined ? t('wbContinuationOn') : t('wbContinuationOff')),
          h('circle', { r: 9, className: 'dsh-vg-edge-hit' }),
          h('text', { textAnchor: 'middle', dominantBaseline: 'central', className: 'dsh-vg-edge-glyph' }, joined ? '⇄' : '⇢'),
        ),
        h('g', {
          transform: `translate(${String(midX)} ${String(y1)})`,
          className: 'dsh-vg-edge-click',
          onClick: (event) => {
            event.stopPropagation()
            onToggle(edge)
          },
          onContextMenu: (event) => {
            event.preventDefault()
            onRemove(edge)
          },
        },
        h('circle', { r: 9, fill: 'transparent' }),
        ),
      )
    }

    /**
     * The URL a scene block uses to show one material.
     *
     * The browser only has an attachment reference, so this points at the
     * plugin's own image route rather than at any file path. The byte count is
     * part of the URL so a re-uploaded material busts the cache without the
     * page having to track versions.
     */
    function imageUrlOf(workflowId, nodeId, asset) {
      return `${WORKBENCH_IMAGE_ROUTE}?workflowId=${encodeURIComponent(String(workflowId))}`
        + `&nodeId=${encodeURIComponent(String(nodeId))}`
        + `&assetId=${encodeURIComponent(String(asset.id))}`
        + `&v=${encodeURIComponent(String(asset.bytes ?? 0))}`
    }

/**
 * The URL of the frame a joined scene will start from.
 *
 * The tail route keys on the upstream node and run, because that is what the
 * extracted file is named after; asking with this scene's id would 404.
 */
function tailUrlOf(workflowId, nodeId, tail) {
  return `${WORKBENCH_TAIL_ROUTE}?workflowId=${encodeURIComponent(String(workflowId))}`
    + `&nodeId=${encodeURIComponent(String(tail.nodeId ?? nodeId))}`
    + `&v=${encodeURIComponent(String(tail.runId ?? ''))}`
}

    /**
     * One scene node on the canvas.
     *
     * The block is the scene's own work surface: clicking it opens a small menu
     * of material types (character / background / prop), which uploads straight
     * into this scene, and its prompt text is shown underneath so the story is
     * readable without opening the editor.
     */
    function NodeView(props) {
      const {
        node, normalized, selected, isChainMember, t, workflowId,
        onSelect, onDragStart, onPortStart, onPortComplete,
        onAddAsset, onPickAsset, linking, menuOpen, onToggleMenu,
      } = props
      const playable = normalized?.playable === true
      const assets = Array.isArray(node.assets) ? node.assets : []
      const inbound = normalized?.continues === true
      const isLinkTarget = typeof linking === 'string' && linking.length > 0 && linking !== node.id
      const prompt = Array.isArray(node.segments) && node.segments.length > 0
        ? node.segments.map((segment) => segment.text).filter((text) => text.trim().length > 0).join(' / ')
        : ''

      return h('div', {
        className: `dsh-vg-node${selected ? ' is-selected' : ''}${isChainMember ? '' : ' is-offchain'}${playable ? ' has-clip' : ''}${menuOpen ? ' is-menu' : ''}${isLinkTarget ? ' is-link-target' : ''}`,
        style: { left: `${String(node.x)}px`, top: `${String(node.y)}px`, width: `${String(NODE_WIDTH)}px` },
        'data-node-id': node.id,
        onMouseDown: (event) => {
          if (event.target.closest('.dsh-vg-port') !== null) return
          if (event.target.closest('.dsh-vg-node-menu') !== null) return
          if (event.target.closest('.dsh-vg-node-add') !== null) return
          // While a link is pending, a press on another block is aiming rather
          // than dragging: starting a drag here would move the target instead of
          // connecting to it.
          if (isLinkTarget) return
          onSelect(node.id)
          onDragStart(event, node)
        },
        onClick: (event) => {
          // The gesture a user actually performs: press the source dot, then
          // click the other block. Completing only on the tiny in-port or on a
          // floating pill meant the obvious click cancelled the link instead.
          event.stopPropagation()
          if (isLinkTarget) {
            onPortComplete(linking, node.id)
            return
          }
          onSelect(node.id)
        },
        role: 'button',
        tabIndex: 0,
        'aria-pressed': selected === true,
      },
      h('div', { className: 'dsh-vg-node-head' },
        h('span', { className: 'dsh-vg-node-title' }, node.title),
        h('button', {
          type: 'button',
          className: 'dsh-vg-node-add',
          title: t('wbAddAsset'),
          // The whole point of the gesture the user asked for: click the block,
          // pick a material kind, done — no detour through an inspector.
          onClick: (event) => {
            event.stopPropagation()
            onSelect(node.id)
            onToggleMenu(node.id)
          },
        }, '+'),
        h('span', { className: `dsh-vg-node-dot is-${node.status}` }),
      ),
      h('div', { className: 'dsh-vg-node-meta' },
        h('span', null, `${String(node.durationSeconds)}${t('wbSeconds')}`),
        h('span', { className: `dsh-vg-node-status is-${node.status}` }, statusText(t, node.status)),
        inbound ? h('span', { className: 'dsh-vg-node-join', title: t('wbFromTail') }, '⇄') : null,
      ),

      // The material strip: one real thumbnail per material, with its @handle
      // under it. The strip scrolls sideways rather than hiding materials behind
      // a counter, because a scene can legitimately carry a background plus
      // several characters and props and the user needs to see all of them.
      h('div', {
        className: `dsh-vg-node-assets${assets.length === 0 ? ' is-empty' : ''}`,
        // A wheel or drag inside the strip is not a node drag.
        onMouseDown: (event) => event.stopPropagation(),
        onWheel: (event) => {
          if (assets.length === 0) return
          event.stopPropagation()
          event.currentTarget.scrollLeft += event.deltaY
        },
      },
      assets.map((asset) => h('button', {
        key: asset.id,
        type: 'button',
        className: `dsh-vg-node-asset is-${asset.kind}`,
        title: `${t(`wbKind${asset.kind.slice(0, 1).toUpperCase()}${asset.kind.slice(1)}`)}：${asset.name}`,
        onClick: (event) => {
          event.stopPropagation()
          onSelect(node.id)
          onPickAsset(node.id)
        },
      },
      h('img', {
        className: 'dsh-vg-node-thumb',
        alt: asset.name,
        loading: 'lazy',
        draggable: false,
        src: imageUrlOf(workflowId, node.id, asset),
      }),
      h('span', { className: 'dsh-vg-node-asset-name' }, `@${asset.name}`),
      )),
      // The last tile is the add control, so the gesture lives where the
      // thumbnails are instead of only in the header.
      h('button', {
        key: 'add-tile',
        type: 'button',
        className: 'dsh-vg-node-asset is-add',
        title: t('wbAddAsset'),
        onClick: (event) => {
          event.stopPropagation()
          onSelect(node.id)
          onToggleMenu(node.id)
        },
      },
      h('span', { className: 'dsh-vg-node-thumb is-add' }, '+'),
      h('span', { className: 'dsh-vg-node-asset-name' }, t('wbAddShort')),
      ),
      assets.length === 0
        ? h('span', { className: 'dsh-vg-hint dsh-vg-node-assets-hint' }, t('wbNoAsset'))
        : null,
      ),

      h('div', { className: 'dsh-vg-node-prompt' },
        prompt.length > 0 ? prompt : h('span', { className: 'is-dim' }, t('wbNoPrompt'))),

      menuOpen
        ? h('div', {
          className: 'dsh-vg-node-menu',
          onClick: (event) => event.stopPropagation(),
        },
        ['background', 'character', 'prop'].map((kind) => h('button', {
          key: kind,
          type: 'button',
          className: `dsh-vg-node-menu-item is-${kind}`,
          onClick: (event) => {
            event.stopPropagation()
            onToggleMenu('')
            onAddAsset(node.id, kind)
          },
        },
        h('span', { className: `dsh-vg-asset-dot is-${kind}` }),
        t(`wbKind${kind.slice(0, 1).toUpperCase()}${kind.slice(1)}`),
        )),
        )
        : null,

      h('div', {
        className: 'dsh-vg-port dsh-vg-port-in',
        title: t('wbContinuation'),
        onMouseUp: (event) => {
          event.stopPropagation()
          // A drag that ends here completes the link.
          if (isLinkTarget) onPortComplete(linking, node.id)
        },
        onClick: (event) => {
          event.stopPropagation()
          if (isLinkTarget) {
            onPortComplete(linking, node.id)
            return
          }
          onSelect(node.id)
        },
      }),
      h('div', {
        className: 'dsh-vg-port dsh-vg-port-out',
        title: t('wbContinuation'),
        onMouseDown: (event) => {
          event.stopPropagation()
          onPortStart(node.id)
        },
      }),
      )
    }

    /** The storyboard canvas: nodes, edges, and a click-to-link gesture. */
    function Canvas(props) {
      const {
        workflow, t, selectedId, linking, onStartLink, onCancelLink, onSelect,
        onDragMove, onDragEnd, dragPos,
        onLink, onToggleEdge, onRemoveEdge, onAddAsset, onPickAsset, assetMenu, onToggleAssetMenu,
        zoom, onZoom,
      } = props
      const canvasRef = useRef(undefined)
      const pan = useRef(undefined)
      const derived = workflow?.derived ?? {}
      const drag = useRef(undefined)


      const nodes = workflow?.nodes ?? []
      const edges = workflow?.edges ?? []
      const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
      const chain = useMemo(() => {
        const found = (derived.chains ?? []).find((entry) => entry.nodes.includes(selectedId))
        return found?.nodes ?? []
      }, [derived.chains, selectedId])

      // The scrollable extent: every scene plus a margin, so the container can
      // scroll to a scene that sits far right or far down.
      const world = useMemo(() => {
        let right = 0
        let bottom = 0
        for (const node of nodes) {
          right = Math.max(right, Number(node.x) + NODE_WIDTH)
          bottom = Math.max(bottom, Number(node.y) + NODE_HEIGHT)
        }
        return { width: right + 280, height: bottom + 240 }
      }, [nodes])

      const applyZoom = (next, event) => {
        const clamped = Math.min(2, Math.max(0.35, next))
        if (Math.abs(clamped - zoom) < 0.001) return
        const el = canvasRef.current
        // Keep the point under the pointer where it is: without this, zooming
        // throws the scene the user was looking at off screen.
        if (el !== undefined && event !== undefined) {
          const rect = el.getBoundingClientRect?.() ?? { left: 0, top: 0 }
          const localX = event.clientX - rect.left + el.scrollLeft
          const localY = event.clientY - rect.top + el.scrollTop
          const ratio = clamped / zoom
          const after = () => {
            el.scrollLeft = localX * ratio - (event.clientX - rect.left)
            el.scrollTop = localY * ratio - (event.clientY - rect.top)
          }
          if (typeof globalThis.requestAnimationFrame === 'function') globalThis.requestAnimationFrame(after)
          else after()
        }
        onZoom(clamped)
      }

      const onWheel = (event) => {
        if (!(event.ctrlKey || event.metaKey)) return
        // Ctrl + wheel is the browser zoom gesture; the canvas claims it.
        event.preventDefault?.()
        applyZoom(zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12), event)
      }

      // Space, Alt, or the middle button drags the canvas. These are the three
      // gestures that do not collide with a scene drag.
      const startPan = (event) => {
        const wantsPan = event.button === 1 || event.altKey === true
        if (!wantsPan) return
        const el = canvasRef.current
        if (el === undefined) return
        event.preventDefault?.()
        pan.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop }
        const doc = globalThis.document
        const move = (moveEvent) => {
          const current = pan.current
          if (current === undefined) return
          el.scrollLeft = current.left - (moveEvent.clientX - current.x)
          el.scrollTop = current.top - (moveEvent.clientY - current.y)
        }
        const up = () => {
          pan.current = undefined
          doc?.removeEventListener?.('mousemove', move)
          doc?.removeEventListener?.('mouseup', up)
        }
        doc?.addEventListener?.('mousemove', move)
        doc?.addEventListener?.('mouseup', up)
      }

      // A drag updates local coordinates only. The document is written once, on
      // release: posting on every mousemove used to mean ~60 full document
      // rewrites per dragged second.
      //
      // The listeners are installed by the press rather than by an effect, so a
      // re-render cannot tear them down in the middle of a gesture.
      const dragFrame = useRef(undefined)
      const stopDrag = useRef(undefined)

      const startDrag = (event, node) => {
        if (event.button !== 0) return
        drag.current = { id: node.id, originX: event.clientX, originY: event.clientY, startX: node.x, startY: node.y }

        const flush = () => {
          dragFrame.current = undefined
          const pending = drag.current?.pending
          if (pending === undefined) return
          drag.current.pending = undefined
          onDragMove(pending.id, pending.x, pending.y)
        }
        const move = (moveEvent) => {
          const current = drag.current
          if (current === undefined) return
          current.pending = {
            id: current.id,
            x: Math.max(0, current.startX + (moveEvent.clientX - current.originX)),
            y: Math.max(0, current.startY + (moveEvent.clientY - current.originY)),
          }
          // Remember it even after a frame consumed it: the release commits the
          // last position the pointer actually reached.
          current.last = current.pending
          // One update per animation frame keeps a fast drag from queueing dozens
          // of renders; without rAF (a test harness) apply immediately.
          if (typeof globalThis.requestAnimationFrame !== 'function') {
            flush()
            return
          }
          if (dragFrame.current === undefined) dragFrame.current = globalThis.requestAnimationFrame(flush)
        }
        const up = () => {
          const current = drag.current
          drag.current = undefined
          const pending = current?.last
          if (dragFrame.current !== undefined && typeof globalThis.cancelAnimationFrame === 'function') {
            globalThis.cancelAnimationFrame(dragFrame.current)
          }
          dragFrame.current = undefined
          stopDrag.current?.()
          stopDrag.current = undefined
          if (pending !== undefined) onDragEnd(pending.id, pending.x, pending.y)
        }

        const doc = globalThis.document
        doc?.addEventListener?.('mousemove', move)
        doc?.addEventListener?.('mouseup', up)
        stopDrag.current = () => {
          doc?.removeEventListener?.('mousemove', move)
          doc?.removeEventListener?.('mouseup', up)
        }
      }

      return h('div', {
        className: 'dsh-vg-canvas',
        ref: canvasRef,
        onWheel,
        onMouseDown: startPan,
        onDoubleClick: (event) => {
          // A double click on empty space is the quickest "get me back".
          if (event.target !== event.currentTarget) return
          applyZoom(1, event)
        },
        onClick: (event) => {
          // Only a click on the empty canvas cancels: a click that bubbled up
          // from a block has already been handled (or deliberately ignored).
          if (linking.length > 0 && event.target === event.currentTarget) onCancelLink()
        },
      },
      // The zoom controls sit outside the scaled stage: they must stay
      // clickable, and readable, at any zoom level.
      h('div', { className: 'dsh-vg-canvas-zoom' },
        h('button', {
          type: 'button',
          className: 'dsh-vg-zoom-button',
          title: t('wbZoomOut'),
          onClick: (event) => {
            event.stopPropagation()
            applyZoom(zoom / 1.2)
          },
        }, '−'),
        h('button', {
          type: 'button',
          className: 'dsh-vg-zoom-label',
          title: t('wbZoomReset'),
          onClick: (event) => {
            event.stopPropagation()
            applyZoom(1)
          },
        }, `${String(Math.round(zoom * 100))}%`),
        h('button', {
          type: 'button',
          className: 'dsh-vg-zoom-button',
          title: t('wbZoomIn'),
          onClick: (event) => {
            event.stopPropagation()
            applyZoom(zoom * 1.2)
          },
        }, '+'),
      ),
      h('div', { className: 'dsh-vg-canvas-hint' }, t('wbCanvasHint')),
      // The stage reserves the scaled size so the outer element scrolls; the
      // inner element does the transform, which is what makes a scene click
      // and a link pill stay where they look.
      h('div', {
        className: 'dsh-vg-canvas-stage',
        style: {
          width: `${String(Math.round(world.width * zoom))}px`,
          height: `${String(Math.round(world.height * zoom))}px`,
        },
      },
      h('div', {
        className: 'dsh-vg-canvas-inner',
        style: {
          width: `${String(world.width)}px`,
          height: `${String(world.height)}px`,
          transform: `scale(${String(zoom)})`,
        },
      },
      h('svg', { className: 'dsh-vg-canvas-edges', xmlns: 'http://www.w3.org/2000/svg' },
        edges.map((edge) => {
          const from = byId.get(edge.from)
          const to = byId.get(edge.to)
          if (from === undefined || to === undefined) return null
          return h(EdgeView, {
            key: edge.id,
            edge,
            from,
            to,
            t,
            onToggle: onToggleEdge,
            onRemove: onRemoveEdge,
          })
        }),
      ),
      nodes.map((node) => {
        // A dragged scene renders from its in-flight position, so the block
        // follows the pointer while the document still holds the old one.
        const held = dragPos?.[node.id]
        const shown = held === undefined ? node : { ...node, ...held }
        return h(NodeView, {
        key: node.id,
        node: shown,
        workflowId: workflow?.id ?? '',
        normalized: derived.nodes?.[node.id],
        selected: selectedId === node.id,
        isChainMember: chain.length === 0 || chain.includes(node.id),
        t,
        linking,
        menuOpen: assetMenu === node.id,
        onToggleMenu: onToggleAssetMenu,
        onSelect,
        onDragStart: startDrag,
        onPortStart: onStartLink,
        onPortComplete: (from, to) => {
          onLink(from, to)
        },
        onAddAsset,
        onPickAsset,
        })
      }),
      linking.length > 0
        ? h('div', { className: 'dsh-vg-canvas-linking' },
          t('wbLinkingHint'),
          h('button', {
            type: 'button',
            className: 'dsh-vg-canvas-cancel',
            onClick: (event) => {
              event.stopPropagation()
              onCancelLink()
            },
          }, t('wbCancelLink')),
        )
        : null,
      // While a link is pending, every other node also offers itself as the
      // target: clicking the block itself is the gesture, the pill is the
      // fallback when the two blocks overlap on a crowded canvas.
      nodes.map((node) => (linking.length > 0 && node.id !== linking
        ? h('button', {
          key: `link-${node.id}`,
          type: 'button',
          className: 'dsh-vg-link-target',
          style: { left: `${String(node.x + NODE_WIDTH / 2)}px`, top: `${String(node.y + NODE_HEIGHT + 8)}px` },
          onClick: (event) => {
            event.stopPropagation()
            onLink(linking, node.id)
          },
        }, `→ ${node.title}`)
        : null)),
      ),
      ),
      )
    }

    /** The mismatch suggestion, shown when a join was made across two backgrounds. */
    function MismatchDialog(props) {
      const { t, onOff, onKeep, onDismiss } = props
      return h('div', { className: 'dsh-vg-dialog-backdrop', onClick: onDismiss },
        h('div', { className: 'dsh-vg-dialog', onClick: (event) => event.stopPropagation() },
          h('div', { className: 'dsh-vg-dialog-title' }, t('wbMismatchTitle')),
          h('p', { className: 'dsh-vg-dialog-body' }, t('wbMismatchBody')),
          h('div', { className: 'dsh-vg-row-actions' },
            h('button', { type: 'button', className: 'dsh-vg-button is-primary', onClick: onOff }, t('wbMismatchOff')),
            h('button', { type: 'button', className: 'dsh-vg-button', onClick: onKeep }, t('wbMismatchKeep')),
          ),
        ),
      )
    }

/**
 * The tier a requested duration will snap to, or undefined when it already
 * sits on one (or the provider publishes no tiers at all).
 */
function roundsTo(seconds, tiers) {
  if (!Array.isArray(tiers) || tiers.length === 0) return undefined
  const wanted = Number(seconds)
  if (!Number.isFinite(wanted)) return undefined
  if (tiers.includes(wanted)) return undefined
  return tiers.reduce((best, tier) => (Math.abs(tier - wanted) < Math.abs(best - wanted) ? tier : best), tiers[0])
}

    /** One scene's editor: materials, timed prompt, duration, parameters. */
    function SceneEditor(props) {
      const {
        workflow, node, normalized, t, lang, busy, durations, tail,
        onRename, onDuration, onSegments, onScenePrompt, onAssetSave, onAssetRemove,
        onParams, onRegenerate, onSelect, onDuplicate, onDelete, onRemoveSegment,
      } = props
      const [draftName, setDraftName] = useState(node?.title ?? '')
      const [uploading, setUploading] = useState(false)
      const [tailOpen, setTailOpen] = useState(false)
      const fileInput = useRef(undefined)

      useEffect(() => {
        setDraftName(node?.title ?? '')
      }, [node?.id, node?.title])

      if (node === undefined) {
        return h('div', { className: 'dsh-vg-inspector' }, h('div', { className: 'dsh-vg-hint' }, t('wbNoChainHint')))
      }

      const segments = Array.isArray(node.segments) ? node.segments : []
      const assets = Array.isArray(node.assets) ? node.assets : []
      const inbound = (workflow.edges ?? []).find((edge) => edge.to === node.id)
      const aligned = inbound?.continuation === true

      const changeSegment = (index, patch) => {
        const next = segments.map((segment, at) => (at === index ? { ...segment, ...patch } : segment))
        onSegments(next)
      }

      return h('div', { className: 'dsh-vg-inspector' },
        h('div', { className: 'dsh-vg-inspector-head' },
          h('input', {
            className: 'dsh-vg-input dsh-vg-title-input',
            value: draftName,
            onChange: (event) => setDraftName(event.target.value),
            onBlur: () => {
              if (draftName.trim().length > 0 && draftName !== node.title) onRename(draftName)
            },
            onKeyDown: (event) => {
              if (event.key === 'Enter') event.target.blur()
            },
          }),
          h('span', { className: `dsh-vg-node-status is-${node.status}` }, statusText(t, node.status)),
        ),
        node.status === 'stale' && typeof node.staleReason === 'string'
          ? h('div', { className: 'dsh-vg-banner is-warn' }, `${t('wbStaleReason')}${node.staleReason}`)
          : null,
        inbound !== undefined
          ? h('div', { className: 'dsh-vg-chip-row' },
            h('span', { className: `dsh-vg-chip${aligned ? ' is-brand' : ''}` },
              aligned ? t('wbFromTail') : t('wbFromAsset')),
            // The frame this scene will actually start from. Without it the
            // only way to check a join was to spend a generation.
            aligned && tail !== null && tail !== undefined
              ? h('button', {
                type: 'button',
                className: 'dsh-vg-tail-preview',
                title: t('wbTailPreview'),
                onClick: () => setTailOpen(true),
              },
                h('img', {
                  className: 'dsh-vg-tail-thumb',
                  alt: t('wbTailPreview'),
                  loading: 'lazy',
                  draggable: false,
                  src: tailUrlOf(workflow.id, node.id, tail),
                }),
              )
              : null,
          )
          : null,
        tailOpen && tail !== null && tail !== undefined
          ? h('div', { className: 'dsh-vg-dialog-backdrop', onClick: () => setTailOpen(false) },
            h('div', { className: 'dsh-vg-dialog', onClick: (event) => event.stopPropagation() },
              h('div', { className: 'dsh-vg-dialog-title' }, t('wbTailPreview')),
              h('img', { className: 'dsh-vg-tail-full', alt: t('wbTailPreview'), src: tailUrlOf(workflow.id, node.id, tail) }),
              h('div', { className: 'dsh-vg-hint' }, t('wbTailPreviewHint')),
            ),
          )
          : null,

        h('div', { className: 'dsh-vg-grid2' },
          h('div', { className: 'dsh-vg-field' },
            h('span', { className: 'dsh-vg-label' }, `${t('wbDuration')}（${t('wbSeconds')}）`),
            h('div', { className: 'dsh-vg-inline' },
              h('input', {
                className: 'dsh-vg-input dsh-vg-duration-input',
                type: 'number',
                min: 1,
                max: 60,
                value: String(node.durationSeconds),
                onChange: (event) => onDuration(Math.max(1, Math.min(60, Number(event.target.value) || 1))),
              }),
              // The provider only accepts a few fixed lengths, so the tiers it
              // does accept are offered as taps instead of leaving the user to
              // discover the rounding after a paid generation.
              (durations ?? []).map((seconds) => h('button', {
                key: `tier-${String(seconds)}`,
                type: 'button',
                className: `dsh-vg-tier${Number(node.durationSeconds) === seconds ? ' is-on' : ''}`,
                onClick: () => onDuration(seconds),
              }, `${String(seconds)}${t('wbSeconds')}`)),
            ),
            roundsTo(node.durationSeconds, durations) === undefined
              ? null
              : h('span', { className: 'dsh-vg-warn' }, `${t('wbDurationRounds')}${String(roundsTo(node.durationSeconds, durations))}${t('wbSeconds')}`),
          ),
          h('div', { className: 'dsh-vg-field' },
            h('span', { className: 'dsh-vg-label' }, t('wbParams')),
            h('div', { className: 'dsh-vg-inline' },
              h('label', { className: 'dsh-vg-toggle' },
                h('input', {
                  type: 'checkbox',
                  checked: node.paramsOverride === null,
                  disabled: aligned,
                  onChange: (event) => onParams(event.target.checked ? null : {}),
                }),
                h('span', null, aligned ? t('wbParamsAligned') : t('wbParamsInherit')),
              ),
            ),
          ),
        ),

        h('label', { className: 'dsh-vg-field' },
          h('span', { className: 'dsh-vg-label' }, t('wbSceneGlobal')),
          h('input', {
            className: 'dsh-vg-input',
            type: 'text',
            value: String(node.globalPromptOverride ?? ''),
            placeholder: t('wbSceneGlobalHint'),
            onChange: (event) => onScenePrompt(event.target.value),
          }),
        ),

        // Materials
        h('div', { className: 'dsh-vg-inspector-section' },
          h('div', { className: 'dsh-vg-row-actions' },
            h('span', { className: 'dsh-vg-section-title' }, t('wbAssets')),
            h('button', {
              type: 'button',
              className: 'dsh-vg-button dsh-vg-small',
              disabled: uploading,
              onClick: () => fileInput.current?.click?.(),
            }, t('wbUpload')),
            h('input', {
              ref: fileInput,
              type: 'file',
              accept: 'image/png,image/jpeg,image/webp',
              style: { display: 'none' },
              onChange: async (event) => {
                const file = event.target.files?.[0]
                if (file === undefined) return
                setUploading(true)
                try {
                  await onAssetSave(file, 'background', file.name.replace(/\.[^.]+$/, ''))
                } finally {
                  setUploading(false)
                  if (fileInput.current !== undefined) fileInput.current.value = ''
                }
              },
            }),
          ),
          assets.length === 0
            ? h('div', { className: 'dsh-vg-banner is-warn' }, t('wbAssetRequired'))
            : null,
          assets.map((asset) => h('div', { className: 'dsh-vg-asset-row', key: asset.id },
            // The same thumbnail the canvas tile shows: an editor row that only
            // names a material leaves the user guessing which picture it is.
            h('img', {
              className: `dsh-vg-asset-thumb is-${asset.kind}`,
              alt: asset.name,
              loading: 'lazy',
              draggable: false,
              src: imageUrlOf(workflow.id, node.id, asset),
            }),
            h('span', { className: `dsh-vg-asset-dot is-${asset.kind}` }),
            h('span', { className: 'dsh-vg-asset-name' }, `@${asset.name}`),
            h('span', { className: 'dsh-vg-hint' }, t(`wbKind${asset.kind.slice(0, 1).toUpperCase()}${asset.kind.slice(1)}`)),
            h('button', {
              type: 'button',
              className: 'dsh-vg-button dsh-vg-small dsh-vg-ghost',
              onClick: () => onAssetRemove(asset, node),
            }, t('wbRemove')),
          )),
        ),

        // Timed prompt
        h('div', { className: 'dsh-vg-inspector-section' },
          h('div', { className: 'dsh-vg-row-actions' },
            h('span', { className: 'dsh-vg-section-title' }, t('wbTimeline')),
            h('button', {
              type: 'button',
              className: 'dsh-vg-button dsh-vg-small',
              onClick: () => {
                const last = segments.reduce((best, segment) => Math.max(best, segment.endSec), 0)
                const end = Math.min(node.durationSeconds, last + 2)
                onSegments([...segments, { id: undefined, startSec: last, endSec: end === last ? Math.min(node.durationSeconds, last + 1) : end, text: '' }])
              },
            }, t('wbAddSegment')),
          ),
          h('div', { className: 'dsh-vg-hint' }, t('wbTimelineHint')),
          segments.map((segment, index) => {
            const flags = segmentFlags(normalized, segment)
            return h('div', {
              className: `dsh-vg-segment-row${flags.overflow ? ' is-overflow' : ''}${flags.dangling ? ' is-dangling' : ''}`,
              key: segment.id ?? `new-${String(index)}`,
            },
            h('div', { className: 'dsh-vg-segment-time' },
              h('input', {
                className: 'dsh-vg-input dsh-vg-time',
                type: 'number',
                min: 0,
                step: 0.5,
                value: String(segment.startSec),
                onChange: (event) => changeSegment(index, { startSec: Number(event.target.value) || 0 }),
              }),
              h('span', null, '–'),
              h('input', {
                className: 'dsh-vg-input dsh-vg-time',
                type: 'number',
                min: 0,
                step: 0.5,
                value: String(segment.endSec),
                onChange: (event) => changeSegment(index, { endSec: Number(event.target.value) || 0 }),
              }),
            ),
            h('div', { className: 'dsh-vg-segment-text' },
              h('input', {
                className: 'dsh-vg-input',
                type: 'text',
                value: segment.text,
                placeholder: assets.length > 0 ? `@${assets[0].name} …` : '…',
                onChange: (event) => changeSegment(index, { text: event.target.value }),
              }),
              flags.overflow ? h('span', { className: 'dsh-vg-warn' }, t('wbOverflow')) : null,
              flags.dangling ? h('span', { className: 'dsh-vg-warn' }, t('wbDangling')) : null,
            ),
            h('button', {
              type: 'button',
              className: 'dsh-vg-button dsh-vg-small dsh-vg-ghost',
              onClick: () => onRemoveSegment(index, node),
            }, t('wbRemove')),
            )
          }),
          (normalized?.gaps ?? []).map((gap) => h('div', { className: 'dsh-vg-gap-row', key: `${String(gap.startSec)}-${String(gap.endSec)}` },
            `${String(gap.startSec)}–${String(gap.endSec)}${t('wbSeconds')} · ${t('wbGap')}`,
          )),
        ),

        h('div', { className: 'dsh-vg-row-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-vg-button is-primary',
            disabled: busy,
            onClick: onRegenerate,
          }, t('wbRegenerate')),
          h('button', { type: 'button', className: 'dsh-vg-button dsh-vg-ghost', onClick: onSelect }, t('wbTabCanvas')),
        ),

        // Structural edits live at the bottom, away from the fields that are
        // touched constantly. Both are refused while a generation runs.
        h('div', { className: 'dsh-vg-row-actions dsh-vg-destructive' },
          h('button', {
            type: 'button',
            className: 'dsh-vg-button dsh-vg-small',
            disabled: busy,
            onClick: onDuplicate,
          }, t('wbDuplicate')),
          h('button', {
            type: 'button',
            className: 'dsh-vg-button dsh-vg-small is-danger',
            disabled: busy,
            onClick: onDelete,
          }, t('wbDeleteScene')),
        ),
        h('div', { className: 'dsh-vg-hint' }, t('wbDeleteSceneConfirm')),
      )
    }

    /**
     * The script tab: the storyboard as a screenplay, rendered in place.
     *
     * Rendered from the Host so the text matches exactly what the download
     * produces; re-fetched whenever the document changes, because a script that
     * lags its storyboard is worse than no script.
     */
    function ScriptTab(props) {
      const { workflow, t, script, loading, onRefresh, onCopy, onSave, copied } = props
      const text = String(script?.text ?? '')
      const lines = text.length === 0 ? [] : text.split('\n')

      return h('div', { className: 'dsh-vg-inspector' },
        h('div', { className: 'dsh-vg-row-actions' },
          h('span', { className: 'dsh-vg-section-title' }, t('wbScriptTitle')),
          h('button', {
            type: 'button',
            className: 'dsh-vg-button dsh-vg-small',
            onClick: onRefresh,
          }, t('refresh')),
          h('button', {
            type: 'button',
            className: 'dsh-vg-button dsh-vg-small is-primary',
            disabled: text.length === 0,
            onClick: onCopy,
          }, copied ? t('wbScriptCopied') : t('wbScriptCopy')),
          h('button', {
            type: 'button',
            className: 'dsh-vg-button dsh-vg-small',
            disabled: text.length === 0,
            onClick: onSave,
          }, t('wbScriptDownload')),
        ),
        h('div', { className: 'dsh-vg-hint' }, t('wbScriptHint')),
        script?.error !== undefined
          ? h('div', { className: 'dsh-vg-banner is-error' }, String(script.error))
          : loading
            ? h('div', { className: 'dsh-vg-pending' }, t('wbScriptPreviewing'))
            : h('div', { className: 'dsh-vg-script-view' },
              lines.map((line, index) => h('div', {
                // A script is read line by line, so each line is its own row:
                // headings get weight, timings get a monospace tabular face.
                key: `line-${String(index)}`,
                className: `dsh-vg-script-line${isScriptHeading(line) ? ' is-heading' : ''}${isTimedLine(line) ? ' is-timed' : ''}${line.trim().length === 0 ? ' is-blank' : ''}`,
              }, line.length === 0 ? '\u00a0' : line)),
            ),
        workflow?.derived?.chains?.length > 1
          ? h('div', { className: 'dsh-vg-hint' }, t('wbScriptChainHint'))
          : null,
      )
    }

    /** A line that opens a block: the title, a scene header, or a section. */
    function isScriptHeading(line) {
      const text = line.trim()
      return text.startsWith('《') || text.startsWith('第 ') || text.startsWith('【')
    }

    /** A timeline row: two spaces, a range, then the action. */
    function isTimedLine(line) {
      return /^\s{2}\d/.test(line)
    }

    /** The output tab: per-scene players, the chain player, and composition. */
    function OutputTab(props) {
      const { workflow, t, onExport, onScript, busy, exportInfo, exportJob } = props
      const chain = useMemo(() => {
        const found = (workflow?.derived?.chains ?? []).find((entry) => entry.nodes.includes(workflow?.selectedChainHead))
        return found?.nodes ?? []
      }, [workflow?.derived?.chains, workflow?.selectedChainHead])
      const nodes = workflow?.nodes ?? []
      const byId = new Map(nodes.map((node) => [node.id, node]))
      const playable = chain.filter((id) => {
        const run = workflow?.derived?.nodes?.[id]?.currentRun
        return run !== undefined && run !== null
      })
      const plan = workflow?.derived?.exportPlan

      return h('div', { className: 'dsh-vg-inspector' },
        h('div', { className: 'dsh-vg-row-actions' },
          h('span', { className: 'dsh-vg-section-title' }, t('wbTabOutput')),
          h('button', {
            type: 'button',
            className: 'dsh-vg-button is-primary',
            disabled: busy,
            onClick: onExport,
          }, busy ? t('wbExporting') : t('wbExport')),
          h('button', {
            type: 'button',
            className: 'dsh-vg-button',
            onClick: onScript,
          }, t('wbScript')),
        ),
        exportInfo?.error !== undefined ? h('div', { className: 'dsh-vg-banner is-error' }, String(exportInfo.error)) : null,
        // While composing, show the fraction ffmpeg itself reports.
        exportJob !== undefined && exportJob.status === 'running'
          ? h('div', null,
            h('div', { className: 'dsh-vg-progress' },
              h('div', { className: 'dsh-vg-progress-bar' },
                h('div', { className: 'dsh-vg-progress-fill', style: { width: `${String(Math.round((exportJob.fraction ?? 0) * 100))}%` } }),
              ),
              h('span', { className: 'dsh-vg-hint' },
                `${t('wbExporting')} ${String(Math.round((exportJob.fraction ?? 0) * 100))}%`,
              ),
            ),
          )
          : null,
        exportJob !== undefined && exportJob.status === 'done' && exportJob.export !== undefined
          ? h('div', { className: 'dsh-vg-banner is-ok' },
            `${String(exportJob.export.fileName)} · ${(Number(exportJob.export.bytes ?? 0) / 1048576).toFixed(1)} MB`,
          )
          : null,
        exportInfo?.export !== undefined
          ? h('div', { className: 'dsh-vg-banner is-ok' },
            `${String(exportInfo.export.fileName)} · ${(Number(exportInfo.export.bytes ?? 0) / 1048576).toFixed(1)} MB`,
          )
          : null,
        chain.length === 0
          ? h('div', { className: 'dsh-vg-hint' }, t('wbNoChainHint'))
          : h('div', null,
            h('div', { className: 'dsh-vg-hint' }, `${t('wbPlayAll')} · ${String(playable.length)} / ${String(chain.length)}`),
            playable.map((id) => {
              const node = byId.get(id)
              const run = workflow?.derived?.nodes?.[id]?.currentRun
              const url = run?.attachmentId === undefined
                ? (run?.savedTo === undefined ? undefined : `${VIDEO_ROUTE}?path=${encodeURIComponent(run.savedTo)}`)
                : `${VIDEO_ROUTE}?ref=${encodeURIComponent(run.attachmentId)}&name=${encodeURIComponent(run.fileName ?? 'clip.mp4')}`
              return h('div', { className: 'dsh-vg-output-row', key: id },
                h('span', { className: 'dsh-vg-output-title' }, node?.title ?? id),
                url === undefined
                  ? h('span', { className: 'dsh-vg-hint' }, t('wbStatusEmpty'))
                  : h('video', { className: 'dsh-vg-output-video', controls: true, preload: 'metadata', src: url }),
              )
            }),
          ),
      )
    }

    /** The workbench page: one panel, three tabs, a canvas and an inspector. */
    function WorkbenchPage(props) {
      const t = makeT(props.locale)
      const lang = langOf(props.locale)
      const [workflows, setWorkflows] = useState([])
      const [workflow, setWorkflow] = useState(undefined)
      const [selectedId, setSelectedId] = useState('')
      const [tab, setTab] = useState('canvas')
      const [status, setStatus] = useState('')
      const [busy, setBusy] = useState(false)
      const [exportInfo, setExportInfo] = useState({})
      const [exportJob, setExportJob] = useState(undefined)
      const [scriptLoading, setScriptLoading] = useState(false)
      const [script, setScript] = useState({ text: '', fileName: '' })
      const [scriptCopied, setScriptCopied] = useState(false)
      const [mismatch, setMismatch] = useState(undefined)
      const [job, setJob] = useState(undefined)
      // The in-progress link lives here, not in the canvas: the canvas remounts
      // whenever the document changes, and a half-drawn link must survive that.
      const [linking, setLinking] = useState('')
      // Which scene is waiting for an image, and what kind it will be filed as.
      const [pendingAsset, setPendingAsset] = useState(undefined)
      // The open material menu, held here for the same reason the pending link
      // is: a canvas remount must not swallow a half-finished gesture.
      const [assetMenu, setAssetMenu] = useState('')
      // nodeId -> {x, y} for a scene that is being dragged. The document is not
      // touched until the pointer is released.
      const [dragPos, setDragPos] = useState({})
      // Canvas zoom, as a multiplier. 1 means "actual size".
      const [zoom, setZoom] = useState(1)
      // One level of undo, for the three deletions that cost real work to redo.
      const [undo, setUndo] = useState(undefined)
      const pendingInput = useRef(undefined)
      const alive = useRef(true)

      const loadOne = useCallback(async (id) => {
        if (id === undefined || id.length === 0) {
          setWorkflow(undefined)
          return
        }
        try {
          const body = await getJson(`${WORKBENCH_ROUTE}?id=${encodeURIComponent(id)}`)
          if (!alive.current) return
          setWorkflow(body.workflow)
          setSelectedId((current) => (body.workflow.nodes.some((node) => node.id === current)
            ? current
            : (body.workflow.selectedChainHead ?? body.workflow.nodes[0]?.id ?? '')))
          setJob(body.workflow.derived?.job ?? undefined)
          setExportJob(body.workflow.derived?.exportJob ?? undefined)
        } catch (error) {
          if (alive.current) setStatus(error instanceof Error ? error.message : String(error))
        }
      }, [])

      // A ref keeps the list loader stable while still calling the newest
      // document loader, so the mount effect never re-runs on a state change.
      const loadOneRef = useRef(loadOne)
      loadOneRef.current = loadOne

      const loadList = useCallback(async () => {
        try {
          const body = await getJson(WORKBENCH_ROUTE)
          if (!alive.current) return
          const rows = Array.isArray(body.workflows) ? body.workflows : []
          setWorkflows(rows)
          // Opening the panel with a storyboard already on disk should show it,
          // not an empty canvas the user has to go hunting for.
          if (rows.length > 0) await loadOneRef.current(rows[0].id)
        } catch (error) {
          if (alive.current) setStatus(error instanceof Error ? error.message : String(error))
        }
      }, [])

      useEffect(() => {
        alive.current = true
        loadList()
        return () => {
          alive.current = false
        }
      }, [loadList])

      // The composition runs in its own job, so it gets its own poll. A
      // finished export also reloads the document, because the Host recorded
      // the file on it.
      useEffect(() => {
        if (workflow === undefined) return undefined
        if (exportJob?.status !== 'running') return undefined
        const timer = setInterval(async () => {
          try {
            const body = await getJson(`${WORKBENCH_EXPORT_ROUTE}?workflowId=${encodeURIComponent(workflow.id)}`)
            if (!alive.current) return
            setExportJob(body.job ?? undefined)
            if (body.job === null || body.job === undefined || body.job.status !== 'running') {
              if (body.job?.status === 'done') setExportInfo({ export: body.job.export, plan: body.job.plan })
              if (body.job?.status === 'failed') setExportInfo({ error: body.job.error ?? '导出失败' })
              await loadOne(workflow.id)
            }
          } catch {
            // Retried on the next tick.
          }
        }, 1500)
        return () => clearInterval(timer)
      }, [workflow, exportJob, loadOne])

      // Poll the job only while one is running; the Host is the one doing the
      // work, so an idle page has no reason to keep asking.
      useEffect(() => {
        if (workflow === undefined) return undefined
        if (job?.status !== 'running') return undefined
        const timer = setInterval(async () => {
          try {
            const body = await getJson(`${WORKBENCH_JOB_ROUTE}?workflowId=${encodeURIComponent(workflow.id)}`)
            if (!alive.current) return
            setJob(body.job ?? undefined)
            if (body.job === null || body.job === undefined || body.job.status !== 'running') {
              await loadOne(workflow.id)
            }
          } catch {
            // A failed poll is retried on the next tick.
          }
        }, 2000)
        return () => clearInterval(timer)
      }, [workflow, job, loadOne])

      const action = useCallback(async (payload) => {
        if (workflow === undefined) return undefined
        setStatus('')
        try {
          const body = await postJson(WORKBENCH_ROUTE, { ...payload, workflowId: workflow.id })
          if (body.workflow !== undefined && alive.current) {
            setWorkflow(body.workflow)
            if (body.nodeId !== undefined) setSelectedId(body.nodeId)
          }
          if (Array.isArray(body.warnings) && body.warnings.length > 0) {
            const mismatchWarning = body.warnings.find((warning) => warning.code === 'background-mismatch')
            if (mismatchWarning !== undefined && payload.action === 'addEdge') {
              setMismatch({ edgeId: body.edgeId })
            }
          }
          return body
        } catch (error) {
          if (alive.current) setStatus(error instanceof Error ? error.message : String(error))
          return undefined
        }
      }, [workflow])

      const createWorkflow = useCallback(async () => {
        setBusy(true)
        try {
          const body = await postJson(WORKBENCH_ROUTE, { name: `${t('wbTitle')}` })
          if (!alive.current) return
          setWorkflow(body.workflow)
          setSelectedId(body.workflow.nodes[0]?.id ?? '')
          await loadList()
        } catch (error) {
          if (alive.current) setStatus(error instanceof Error ? error.message : String(error))
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [loadList, t])

      const uploadAsset = useCallback(async (file, kind, name, targetNodeId) => {
        const nodeId = typeof targetNodeId === 'string' && targetNodeId.length > 0 ? targetNodeId : selectedId
        if (workflow === undefined || nodeId.length === 0) return
        const encoded = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
          reader.readAsDataURL(file)
        })
        try {
          const body = await postJson(WORKBENCH_ASSET_ROUTE, {
            workflowId: workflow.id,
            nodeId,
            kind,
            // An empty name is answered by the Host, which derives one from the
            // kind and the existing materials, so two uploads never collide.
            assetName: name,
            data: encoded,
          })
          if (alive.current && body.workflow !== undefined) {
            setWorkflow(body.workflow)
            // Selecting the scene that just received the image keeps the gesture
            // coherent: the user clicked that block, so the editor and the chips
            // should agree about which scene is current.
            setSelectedId(nodeId)
          }
        } catch (error) {
          if (alive.current) setStatus(error instanceof Error ? error.message : String(error))
        }
      }, [workflow, selectedId])

      /**
       * Ask for one image and file it into a scene.
       *
       * The file input is created per call and never attached to the document:
       * a scene block on the canvas can request an upload without owning a
       * hidden input of its own, and the pending kind travels with the closure.
       */
      const pickAssetFor = useCallback((nodeId, kind) => {
        setPendingAsset({ nodeId, kind })
        pendingInput.current?.click?.()
      }, [])

      const startJob = useCallback(async (payload) => {
        if (workflow === undefined) return
        setStatus('')
        try {
          const body = await postJson(WORKBENCH_JOB_ROUTE, { ...payload, workflowId: workflow.id })
          if (!alive.current) return
          if (body.ok !== true) {
            setStatus(body.message ?? body.error ?? '')
            const problems = body.problems ?? []
            if (problems.length > 0) {
              setStatus(`${t('wbBlocked')}${problems.map((problem) => problem.message).join('；')}`)
            }
            return
          }
          setJob(body.job)
        } catch (error) {
          if (alive.current) setStatus(error instanceof Error ? error.message : String(error))
        }
      }, [workflow, t])

      /** Ask the Host for the script and put it in the tab. */
      const showScript = useCallback(async () => {
        if (workflow === undefined) return
        setScriptLoading(true)
        try {
          const body = await postJson(WORKBENCH_ROUTE, { action: 'renderScript', workflowId: workflow.id })
          if (!alive.current) return
          if (body.ok !== true) {
            setScript({ text: '', fileName: '', error: body.error ?? '导出失败' })
            return
          }
          setScript({ text: String(body.text ?? ''), fileName: String(body.fileName ?? '') })
        } catch (error) {
          if (alive.current) setScript({ text: '', fileName: '', error: error instanceof Error ? error.message : String(error) })
        } finally {
          if (alive.current) setScriptLoading(false)
        }
      }, [workflow])

      /** Hand the text to the browser as a download, without a round trip. */
      const saveScript = useCallback(() => {
        const text = script.text ?? ''
        if (text.length === 0) return
        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const anchor = globalThis.document?.createElement?.('a')
        if (anchor === undefined) return
        anchor.href = url
        anchor.download = script.fileName.length > 0 ? script.fileName : '分镜.txt'
        anchor.click?.()
        URL.revokeObjectURL(url)
      }, [script])

      const copyScript = useCallback(async () => {
        const text = script.text ?? ''
        if (text.length === 0) return
        try {
          await globalThis.navigator?.clipboard?.writeText?.(text)
          setScriptCopied(true)
          setTimeout(() => setScriptCopied(false), 1500)
        } catch {
          // A refused clipboard is not worth an error banner: the text is on
          // screen and selectable.
        }
      }, [script])

      const runExport = useCallback(async () => {
        if (workflow === undefined) return
        setBusy(true)
        setExportInfo({})
        try {
          // The route answers 202 with a job: a composition can take minutes.
          const body = await postJson(WORKBENCH_EXPORT_ROUTE, { workflowId: workflow.id })
          if (!alive.current) return
          if (body.job !== undefined) {
            setExportJob(body.job)
            setExportInfo({ plan: body.plan })
            return
          }
          setExportInfo(body)
          if (body.workflow !== undefined) setWorkflow(body.workflow)
        } catch (error) {
          if (alive.current) setExportInfo({ error: error instanceof Error ? error.message : String(error) })
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [workflow])

      // Escape backs out of whatever gesture is open, in the order a user
      // would expect: a dialog first, then a pending link, then the menu.
      useEffect(() => {
        const doc = globalThis.document
        if (typeof doc?.addEventListener !== 'function') return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          if (mismatch !== undefined) { setMismatch(undefined); return }
          if (assetMenu.length > 0) { setAssetMenu(''); return }
          if (linking.length > 0) { setLinking(''); return }
        }
        doc.addEventListener('keydown', onKey)
        return () => doc.removeEventListener('keydown', onKey)
      }, [mismatch, assetMenu, linking])

      /**
       * Put back whatever the last deletion removed.
       *
       * Each kind restores through its own action, because a material is a field
       * on a scene, a moment is a row in its timeline, and a scene is a whole
       * node the document no longer has.
       */
      const undoLast = useCallback(async () => {
        if (undo === undefined || workflow === undefined) return
        const target = undo
        setUndo(undefined)
        if (target.kind === 'asset') {
          await action({ action: 'upsertAsset', nodeId: target.nodeId, asset: target.asset })
          setSelectedId(target.nodeId)
          return
        }
        if (target.kind === 'segment') {
          const live = (workflow.nodes ?? []).find((node) => node.id === target.nodeId)
          if (live === undefined) return
          const segments = Array.isArray(live.segments) ? [...live.segments] : []
          // Back to its original slot, not appended: a moment carries a time range
          // and the order is how the timeline reads.
          segments.splice(Math.min(target.index, segments.length), 0, target.segment)
          await action({ action: 'setSegments', nodeId: target.nodeId, segments })
          setSelectedId(target.nodeId)
          return
        }
        const body = await action({ action: 'restoreNode', node: target.node })
        if (body?.nodeId !== undefined) setSelectedId(body.nodeId)
      }, [undo, workflow, action])

      // A script that lags its storyboard is worse than none, so the tab
      // re-renders whenever a scene changes while it is open.
      const scriptDigest = workflow === undefined
        ? ''
        : `${workflow.updatedAt ?? ''}:${String(workflow.nodes?.length ?? 0)}:${String(workflow.globalPrompt ?? '').length}`
      useEffect(() => {
        if (tab !== 'script') return
        if (workflow === undefined) return
        void showScript()
        // The digest is the dependency: updatedAt moves on every edit.
      }, [tab, scriptDigest])
      const nodes = workflow?.nodes ?? []
      const selected = nodes.find((node) => node.id === selectedId)
      const derivedNode = selected === undefined ? undefined : workflow?.derived?.nodes?.[selected.id]
      const stale = workflow?.derived?.staleNodes ?? []
      const running = job?.status === 'running'

      if (workflows.length === 0 && workflow === undefined) {
        return h('div', { className: 'dsh-vg-workbench' },
          h('div', { className: 'dsh-vg-empty' },
            h('div', null, t('wbEmpty')),
            h('button', { type: 'button', className: 'dsh-vg-button is-primary', disabled: busy, onClick: createWorkflow }, t('wbNew')),
          ),
        )
      }

      return h('div', { className: 'dsh-vg-workbench' },
        // One file input for the whole page: any scene block can ask it to open.
        h('input', {
          ref: pendingInput,
          type: 'file',
          accept: 'image/png,image/jpeg,image/webp',
          style: { display: 'none' },
          onChange: async (event) => {
            const file = event.target.files?.[0]
            const request = pendingAsset
            if (pendingInput.current !== undefined) pendingInput.current.value = ''
            setPendingAsset(undefined)
            if (file === undefined || request === undefined) return
            await uploadAsset(file, request.kind, '', request.nodeId)
          },
        }),
        h('div', { className: 'dsh-vg-workbench-bar' },
          h('select', {
            className: 'dsh-vg-input dsh-vg-workflow-select',
            value: workflow?.id ?? '',
            onChange: (event) => loadOne(event.target.value),
          },
          h('option', { value: '' }, '—'),
          workflows.map((row) => h('option', { key: row.id, value: row.id }, `${row.name}（${String(row.nodeCount)}）`)),
          ),
          h('button', { type: 'button', className: 'dsh-vg-button dsh-vg-small', disabled: busy, onClick: createWorkflow }, t('wbNew')),
          h('button', {
            type: 'button',
            className: 'dsh-vg-button dsh-vg-small',
            onClick: () => action({ action: 'addNode', title: `${t('wbScene')} ${String(nodes.length + 1)}`, x: 40 + nodes.length * 40, y: 60 }),
          }, t('wbAddScene')),
          h('span', { className: 'dsh-vg-hint' }, t('wbCanvasHint')),
          running
            ? h('button', {
              type: 'button',
              className: 'dsh-vg-button dsh-vg-small',
              onClick: async () => {
                await postJson(WORKBENCH_JOB_ROUTE, { action: 'cancel', workflowId: workflow?.id })
              },
            }, t('wbCancel'))
            : null,
        ),

        // A storyboard can hold more than one chain; without a picker
        // "generate the whole chain" silently ran whichever came first.
        (workflow?.derived?.chains ?? []).length > 1
          ? h('div', { className: 'dsh-vg-row-actions' },
            h('span', { className: 'dsh-vg-label' }, t('wbChainHead')),
            (workflow?.derived?.chains ?? []).map((entry) => h('button', {
              key: entry.head,
              type: 'button',
              className: `dsh-vg-chip${workflow?.derived?.selectedChainHead === entry.head ? ' is-brand' : ''}`,
              onClick: () => action({ action: 'setChainHead', nodeId: entry.head }),
            }, entry.titles.join(' → '))),
          )
          : null,

        // One line, right where the change happened, with the one action that
        // reverses it. It disappears when the next edit lands.
        undo === undefined
          ? null
          : h('div', { className: 'dsh-vg-banner is-undo' },
            h('span', null, `${t(undo.kind === 'asset' ? 'wbUndoAsset' : undo.kind === 'segment' ? 'wbUndoSegment' : 'wbUndoScene')}：${undo.kind === 'asset' ? undo.asset.name : undo.kind === 'scene' ? undo.nodeTitle : undo.segment.text.slice(0, 24)}`),
            h('button', {
              type: 'button',
              className: 'dsh-vg-button dsh-vg-small',
              disabled: running,
              onClick: () => undoLast(),
            }, t('wbUndo')),
            h('button', {
              type: 'button',
              className: 'dsh-vg-button dsh-vg-small dsh-vg-ghost',
              onClick: () => setUndo(undefined),
            }, '×'),
          ),

        stale.length > 0
          ? h('div', { className: 'dsh-vg-banner is-warn' },
            t('wbStaleBanner'),
            h('button', { type: 'button', className: 'dsh-vg-button dsh-vg-small', disabled: running, onClick: () => startJob({ action: 'regenerateStale' }) }, t('wbRegenerateStale')),
            h('button', {
              type: 'button',
              className: 'dsh-vg-button dsh-vg-small',
              onClick: async () => {
                if (!globalThis.confirm?.(t('wbIgnoreStaleConfirm'))) return
                await action({ action: 'acknowledgeStale' })
              },
            }, t('wbIgnoreStale')),
          )
          : null,

        running && job !== undefined
          ? h('div', { className: 'dsh-vg-progress' },
            h('div', { className: 'dsh-vg-progress-bar' },
              h('div', {
                className: 'dsh-vg-progress-fill',
                style: { width: `${String(Math.round(((job.cursor + 1) / Math.max(1, job.total)) * 100))}%` },
              }),
            ),
            h('span', { className: 'dsh-vg-hint' },
              `${t('wbProgress')} ${String(job.cursor + 1)} / ${String(job.total)} · ${nodes.find((node) => node.id === job.currentNodeId)?.title ?? ''}`),
          )
          : null,

        job !== undefined && job.status !== 'running' && job.status !== undefined
          ? h('div', { className: `dsh-vg-banner${job.status === 'done' ? ' is-ok' : ' is-warn'}` },
            job.status === 'done'
              ? t('wbJobDone')
              : job.status === 'cancelled' ? t('wbJobCancelled') : t('wbJobPartial'),
            ...(job.results ?? []).filter((row) => row.status === 'failed').map((row) => h('span', { key: row.nodeId }, ` · ${String(row.error ?? '')}`)),
          )
          : null,

        h('div', { className: 'dsh-vg-workbench-body' },
          h('div', { className: 'dsh-vg-workbench-main' },
            h('div', { className: 'dsh-vg-tabs' },
              ['canvas', 'scene', 'output', 'script'].map((name) => h('button', {
                key: name,
                type: 'button',
                className: `dsh-vg-tab${tab === name ? ' is-on' : ''}`,
                onClick: () => setTab(name),
              }, t(`wbTab${name.slice(0, 1).toUpperCase()}${name.slice(1)}`))),
            ),
            tab === 'canvas'
              ? h(Canvas, {
                workflow,
                t,
                selectedId,
                linking,
                onStartLink: setLinking,
                onCancelLink: () => setLinking(''),
                onSelect: setSelectedId,
                dragPos,
                onDragMove: (id, x, y) => setDragPos((current) => ({ ...current, [id]: { x, y } })),
                onDragEnd: async (id, x, y) => {
                  setDragPos((current) => {
                    if (current[id] === undefined) return current
                    const next = { ...current }
                    delete next[id]
                    return next
                  })
                  await action({ action: 'move', nodeId: id, x, y })
                },
                onAddAsset: (id, kind) => pickAssetFor(id, kind),
                onPickAsset: (id) => {
                  setSelectedId(id)
                  setTab('scene')
                },
                assetMenu,
                onToggleAssetMenu: (id) => setAssetMenu((current) => (current === id ? '' : id)),
                zoom,
                onZoom: setZoom,
                onLink: async (from, to) => {
                  setLinking('')
                  const result = await action({ action: 'addEdge', from, to })
                  if (result?.ok !== true && result?.error !== undefined) setStatus(String(result.error))
                },
                onToggleEdge: (edge) => action({ action: 'setContinuation', edgeId: edge.id, continuation: edge.continuation !== true }),
                onRemoveEdge: (edge) => action({ action: 'removeEdge', edgeId: edge.id }),
              })
              : tab === 'scene'
                ? h(SceneEditor, {
                  workflow,
                  node: selected,
                  normalized: derivedNode,
                  t,
                  lang,
                  busy: running,
                  durations: workflow?.derived?.durations ?? [],
                  tail: workflow?.derived?.tails?.[selectedId] ?? null,
                  onRename: (title) => action({ action: 'rename', nodeId: selectedId, title }),
                  onDuration: (seconds) => action({ action: 'setDuration', nodeId: selectedId, durationSeconds: seconds }),
                  onSegments: (segments) => action({ action: 'setSegments', nodeId: selectedId, segments }),
                  onScenePrompt: (prompt) => action({ action: 'setGlobalPrompt', nodeId: selectedId, prompt }),
                  onAssetSave: (file, kind, name) => uploadAsset(file, kind, name, selectedId),
                  onAssetRemove: async (asset, node) => {
                    const body = await action({ action: 'removeAsset', nodeId: selectedId, assetId: asset.id })
                    // The Host answers with the asset it dropped; remembering it
                    // is what makes the undo a real restore and not a re-upload.
                    const removed = body?.removedAsset ?? asset
                    setUndo({ kind: 'asset', nodeId: selectedId, asset: removed, nodeTitle: node?.title ?? '' })
                  },
                  onRemoveSegment: async (index, node) => {
                    const segments = Array.isArray(node?.segments) ? node.segments : []
                    const removed = segments[index]
                    if (removed === undefined) return
                    const next = segments.filter((_, at) => at !== index)
                    await action({ action: 'setSegments', nodeId: selectedId, segments: next })
                    setUndo({ kind: 'segment', nodeId: selectedId, segment: removed, index, nodeTitle: node?.title ?? '' })
                  },
                  onParams: (params) => action({ action: 'setParams', nodeId: selectedId, params }),
                  onRegenerate: () => startJob({ action: 'regenerate', nodeId: selectedId }),
                  onSelect: () => setTab('canvas'),
                  onDuplicate: async () => {
                    const body = await action({ action: 'duplicate', nodeId: selectedId })
                    if (body?.nodeId !== undefined) setSelectedId(body.nodeId)
                  },
                  onDelete: async () => {
                    if (!globalThis.confirm?.(t('wbDeleteSceneAsk'))) return
                    // The document is about to lose the node, so keep a copy first:
                    // undoing this has to recreate the scene, not just its edges.
                    const snapshot = selected === undefined ? undefined : JSON.parse(JSON.stringify(selected))
                    const body = await action({ action: 'deleteNode', nodeId: selectedId })
                    // The node is gone, so selection has to move or the inspector
                    // would keep rendering a scene that no longer exists.
                    const remaining = body?.workflow?.nodes ?? []
                    setSelectedId(remaining[0]?.id ?? '')
                    if (remaining.length === 0) setTab('canvas')
                    if (snapshot !== undefined) setUndo({ kind: 'scene', node: snapshot, nodeTitle: snapshot.title })
                  },
                })
                : tab === 'output'
                  ? h(OutputTab, { workflow, t, busy, exportInfo, exportJob, onExport: runExport, onScript: () => setTab('script') })
                  : h(ScriptTab, {
                    workflow,
                    t,
                    script,
                    loading: scriptLoading,
                    onRefresh: showScript,
                    onCopy: copyScript,
                    onSave: saveScript,
                    copied: scriptCopied,
                  }),

            h('div', { className: 'dsh-vg-row-actions dsh-vg-workbench-actions' },
              h('button', {
                type: 'button',
                className: 'dsh-vg-button is-primary',
                disabled: running,
                onClick: () => startJob({ action: 'start' }),
              }, t('wbGenerate')),
              h('label', { className: 'dsh-vg-field dsh-vg-inline-field' },
                h('span', { className: 'dsh-vg-label' }, t('wbTailSkip')),
                h('input', {
                  className: 'dsh-vg-input dsh-vg-time',
                  type: 'number',
                  min: 0,
                  max: 30,
                  value: String(workflow?.continuationDefaults?.tailSkipFrames ?? 2),
                  onChange: (event) => action({ action: 'setTailSkip', tailSkipFrames: Number(event.target.value) }),
                }),
              ),
              h('label', { className: 'dsh-vg-field dsh-vg-inline-field' },
                h('span', { className: 'dsh-vg-label' }, t('wbTransition')),
                h('select', {
                  className: 'dsh-vg-input dsh-vg-time',
                  value: workflow?.export?.transition ?? 'fade',
                  onChange: (event) => action({ action: 'setExport', transition: event.target.value }),
                },
                h('option', { value: 'none' }, t('wbTransitionNone')),
                h('option', { value: 'fade' }, t('wbTransitionFade')),
                ),
              ),
              h('label', { className: 'dsh-vg-field dsh-vg-inline-field' },
                h('span', { className: 'dsh-vg-label' }, t('wbTransitionMs')),
                h('input', {
                  className: 'dsh-vg-input dsh-vg-time',
                  type: 'number',
                  min: 0,
                  max: 3000,
                  step: 100,
                  value: String(workflow?.export?.transitionMs ?? 500),
                  onChange: (event) => action({ action: 'setExport', transitionMs: Number(event.target.value) }),
                }),
              ),
              status.length > 0 ? h('span', { className: 'dsh-vg-status is-warn' }, status) : null,
            ),
          ),

          h('div', { className: 'dsh-vg-workbench-side' },
            h('div', { className: 'dsh-vg-section-title' }, t('wbGlobal')),
            h('textarea', {
              className: 'dsh-vg-input dsh-vg-textarea',
              rows: 3,
              value: String(workflow?.globalPrompt ?? ''),
              placeholder: t('wbGlobalHint'),
              onChange: (event) => {
                const value = event.target.value
                setWorkflow((current) => (current === undefined ? current : { ...current, globalPrompt: value }))
              },
              onBlur: (event) => action({ action: 'setWorkflowPrompt', prompt: event.target.value }),
            }),
            h('div', { className: 'dsh-vg-hint' }, t('wbGlobalHint')),
            nodes.length > 0
              ? h('div', { className: 'dsh-vg-scene-list' },
                nodes.map((node) => h('button', {
                  key: node.id,
                  type: 'button',
                  className: `dsh-vg-scene-pill${selectedId === node.id ? ' is-on' : ''}`,
                  onClick: () => {
                    setSelectedId(node.id)
                    setTab('scene')
                  },
                },
                h('span', { className: `dsh-vg-node-dot is-${node.status}` }),
                node.title,
                )),
              )
              : null,
          ),
        ),

        mismatch !== undefined
          ? h(MismatchDialog, {
            t,
            onOff: async () => {
              await action({ action: 'setContinuation', edgeId: mismatch.edgeId, continuation: false })
              setMismatch(undefined)
            },
            onKeep: async () => {
              await action({ action: 'setContinuation', edgeId: mismatch.edgeId, continuation: true })
              setMismatch(undefined)
            },
            onDismiss: () => setMismatch(undefined),
          })
          : null,
      )
    }

    /** The sidebar icon; the owner supplies the size and active state. */
    function WorkbenchPanelIcon(props) {
      const size = Number(props.size) || 18
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        'aria-hidden': 'true',
      },
      h('rect', { x: 2.5, y: 6, width: 7, height: 6, rx: 1.6 }),
      h('rect', { x: 14.5, y: 12, width: 7, height: 6, rx: 1.6 }),
      h('path', { d: 'M9.5 9h2.2a1.3 1.3 0 0 1 1.3 1.3V15' }),
      h('path', { d: 'M13 13.6l-1.6 1.5 1.6 1.5', opacity: 0.001 }),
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

/* ---- workbench ---- */
/* The page is mounted twice: as the sidebar's own panel, and as a tab inside a
   conversation. Neither parent guarantees a height, so the page sets its own
   floor and lets the canvas take whatever is left. */
.dsh-vg-workbench { display: flex; flex-direction: column; gap: 10px; height: 100%; min-height: 460px; box-sizing: border-box; padding: 12px; overflow: hidden; }
.dsh-vg-workbench-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: none; }
.dsh-vg-workflow-select { width: auto; min-width: 160px; max-width: 260px; }
.dsh-vg-workbench-body { display: flex; gap: 12px; flex: 1; min-height: 0; }
.dsh-vg-workbench-main { display: flex; flex-direction: column; gap: 8px; flex: 1; min-width: 0; }
.dsh-vg-workbench-side { display: flex; flex-direction: column; gap: 8px; width: 248px; flex: none; overflow: auto; }
/* A conversation panel is narrower than the full window: below this width the
   side column drops under the canvas instead of squeezing both. */
@media (max-width: 1100px) {
  .dsh-vg-workbench-body { flex-direction: column-reverse; }
  .dsh-vg-workbench-side { width: auto; max-height: 200px; }
  .dsh-vg-workbench-main { min-height: 320px; }
}
.dsh-vg-workbench-actions { flex: none; }
.dsh-vg-inline-field { flex-direction: row; align-items: center; gap: 6px; }
.dsh-vg-textarea { resize: vertical; font-size: 12.5px; line-height: 1.5; }
.dsh-vg-tabs { display: flex; gap: 6px; flex: none; }
.dsh-vg-tab { font: inherit; font-size: 12.5px; padding: 4px 12px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.3)); background: none; color: inherit; cursor: pointer; }
.dsh-vg-tab.is-on { background: var(--dsw-alias-brand-primary, #4c78ff); border-color: transparent; color: #fff; }
.dsh-vg-canvas { position: relative; flex: 1; min-height: 300px; border-radius: 14px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.24)); background: var(--dsw-alias-bg-layer-1, rgba(127,127,127,.04)); overflow: auto; }
/* Outer stage reserves the scaled size so scrollbars match what is on screen. */
.dsh-vg-canvas-stage { position: relative; }
/* Inner element carries the transform, so children keep their own coordinates. */
.dsh-vg-canvas-inner { position: relative; transform-origin: 0 0; }
.dsh-vg-canvas-zoom { position: sticky; top: 6px; left: 8px; z-index: 9; display: inline-flex; align-items: center; gap: 2px; margin: 6px; padding: 2px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.28)); background: var(--dsw-alias-bg-overlay, #fff); float: left; }
.dsh-vg-zoom-button { font: inherit; font-size: 13px; line-height: 1; min-width: 24px; height: 24px; padding: 0 6px; border: 0; border-radius: 999px; background: none; color: inherit; cursor: pointer; }
.dsh-vg-zoom-button:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.12)); }
.dsh-vg-zoom-label { font: inherit; font-size: 11px; font-variant-numeric: tabular-nums; min-width: 44px; height: 24px; padding: 0 4px; border: 0; border-radius: 999px; background: none; color: inherit; cursor: pointer; }
.dsh-vg-canvas-hint { position: sticky; top: 6px; left: 8px; z-index: 2; display: inline-block; margin: 6px; padding: 2px 8px; border-radius: 6px; font-size: 11px; color: var(--dsw-alias-label-secondary, inherit); opacity: .65; background: var(--dsw-alias-bg-base, transparent); }
.dsh-vg-canvas-edges { position: absolute; inset: 0; width: 100%; height: 100%; color: var(--dsw-alias-brand-primary, #4c78ff); pointer-events: none; overflow: visible; }
.dsh-vg-canvas-edges .dsh-vg-edge:not(.is-joined) { color: var(--dsw-alias-label-secondary, #8b93a3); }
.dsh-vg-edge-click { pointer-events: auto; cursor: pointer; }
.dsh-vg-edge-glyph { font-size: 11px; fill: currentColor; }
.dsh-vg-edge-hit { fill: var(--dsw-alias-bg-base, #fff); stroke: currentColor; stroke-width: 1.2; opacity: .95; }
.dsh-vg-edge-actions { pointer-events: none; }
.dsh-vg-canvas-linking { position: absolute; top: 8px; right: 10px; z-index: 3; font-size: 11.5px; padding: 3px 9px; border-radius: 999px; background: var(--dsw-alias-brand-primary, #4c78ff); color: #fff; }
.dsh-vg-link-target { position: absolute; z-index: 3; font: inherit; font-size: 11.5px; padding: 3px 9px; border-radius: 999px; border: 1px dashed var(--dsw-alias-brand-primary, #4c78ff); background: var(--dsw-alias-bg-overlay, #fff); color: inherit; cursor: pointer; }
.dsh-vg-node { position: absolute; z-index: 1; display: flex; flex-direction: column; gap: 5px; padding: 9px 10px; box-sizing: border-box; height: 190px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.4)); background: var(--dsw-alias-bg-overlay, #fff); cursor: grab; user-select: none; }
.dsh-vg-node.is-menu { z-index: 6; }
.dsh-vg-node.is-link-target { cursor: pointer; border-color: rgba(76,120,255,.55); }
.dsh-vg-node.is-link-target:hover { border-color: var(--dsw-alias-brand-primary, #4c78ff); box-shadow: 0 0 0 2px rgba(76,120,255,.25); }
.dsh-vg-node.is-selected { border-color: var(--dsw-alias-brand-primary, #4c78ff); box-shadow: 0 0 0 2px var(--dsw-alias-brand-primary, #4c78ff) inset; }
.dsh-vg-node.is-offchain { opacity: .42; }
.dsh-vg-node.has-clip { background: color-mix(in srgb, var(--dsw-alias-bg-overlay, #fff) 88%, var(--dsw-alias-state-success-primary, #2fa36b)); }
.dsh-vg-node-head { display: flex; align-items: center; gap: 6px; }
.dsh-vg-node-title { flex: 1; min-width: 0; font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-vg-node-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--dsw-alias-state-idle-primary, rgba(127,127,127,.5)); }
.dsh-vg-node-dot.is-succeeded { background: var(--dsw-alias-state-success-primary, #2fa36b); }
.dsh-vg-node-dot.is-generating, .dsh-vg-node-dot.is-pending { background: var(--dsw-alias-brand-primary, #4c78ff); }
.dsh-vg-node-dot.is-failed { background: var(--dsw-alias-state-error-primary, #c0392b); }
.dsh-vg-node-dot.is-stale { background: var(--dsw-alias-state-warn-primary, #b26a00); }
.dsh-vg-node-dot.is-cancelled { background: var(--dsw-alias-label-secondary, #8b93a3); }
.dsh-vg-node-meta { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--dsw-alias-label-secondary, inherit); }
.dsh-vg-node-status { opacity: .85; }
.dsh-vg-node-status.is-failed { color: var(--dsw-alias-state-error-primary, #c0392b); opacity: 1; }
.dsh-vg-node-status.is-stale { color: var(--dsw-alias-state-warn-primary, #b26a00); opacity: 1; }
.dsh-vg-node-join { margin-left: auto; opacity: .8; }
.dsh-vg-node-prompt { font-size: 11px; line-height: 1.35; opacity: .72; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; flex: 1; min-height: 0; }
.dsh-vg-node-prompt .is-dim { opacity: .55; font-style: italic; }
/* The scene block's own material strip: a thumbnail per material, scrolling sideways. */
.dsh-vg-node-assets { display: flex; align-items: flex-start; gap: 5px; flex-wrap: nowrap; flex: none; height: 62px; overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; cursor: default; }
.dsh-vg-node-assets::-webkit-scrollbar { height: 4px; }
.dsh-vg-node-assets::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2, rgba(127,127,127,.4)); border-radius: 2px; }
.dsh-vg-node-assets.is-empty { align-items: center; gap: 8px; }
.dsh-vg-node-assets-hint { white-space: nowrap; }
.dsh-vg-node-asset { display: flex; flex-direction: column; align-items: center; gap: 2px; width: 44px; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; flex: none; }
.dsh-vg-node-thumb { width: 44px; height: 44px; object-fit: cover; border-radius: 7px; display: block; background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.14)); border: 1.5px solid transparent; box-sizing: border-box; }
.dsh-vg-node-thumb.is-add { display: flex; align-items: center; justify-content: center; font-size: 18px; line-height: 1; border: 1.5px dashed var(--dsw-alias-border-l2, rgba(127,127,127,.5)); background: none; color: inherit; opacity: .7; }
.dsh-vg-node-asset.is-add:hover .dsh-vg-node-thumb.is-add { opacity: 1; border-color: var(--dsw-alias-brand-primary, #4c78ff); color: var(--dsw-alias-brand-primary, #4c78ff); }
.dsh-vg-node-asset.is-add { width: 44px; }
.dsh-vg-node-asset.is-background .dsh-vg-node-thumb { border-color: rgba(76,120,255,.55); }
.dsh-vg-node-asset.is-character .dsh-vg-node-thumb { border-color: rgba(47,163,107,.55); }
.dsh-vg-node-asset.is-prop .dsh-vg-node-thumb { border-color: rgba(178,106,0,.55); }
.dsh-vg-node-asset-name { font-size: 9px; line-height: 1.1; max-width: 44px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .8; }
.dsh-vg-node-asset.is-more { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 44px; font-size: 10px; opacity: .7; cursor: default; }
.dsh-vg-node-add { flex: none; width: 18px; height: 18px; padding: 0; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.4)); background: none; color: inherit; font: inherit; font-size: 13px; line-height: 1; cursor: pointer; opacity: .75; }
.dsh-vg-node-add:hover { opacity: 1; border-color: var(--dsw-alias-brand-primary, #4c78ff); color: var(--dsw-alias-brand-primary, #4c78ff); }
/* A click on the block opens the material menu; it has to float above the rest. */
.dsh-vg-node-menu { position: absolute; left: 8px; right: 8px; top: 34px; z-index: 8; display: flex; flex-direction: column; gap: 2px; padding: 5px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.36)); background: var(--dsw-alias-bg-overlay, #fff); box-shadow: 0 10px 28px rgba(0,0,0,.18); }
.dsh-vg-node-menu-item { display: flex; align-items: center; gap: 8px; font: inherit; font-size: 12px; padding: 6px 8px; border-radius: 7px; border: 0; background: none; color: inherit; cursor: pointer; text-align: left; }
.dsh-vg-node-menu-item:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.1)); }
.dsh-vg-canvas-cancel { font: inherit; font-size: 11px; margin-left: 8px; padding: 1px 8px; border-radius: 999px; border: 0; background: rgba(255,255,255,.28); color: inherit; cursor: pointer; }
.dsh-vg-port { position: absolute; top: 50%; width: 12px; height: 12px; margin-top: -6px; border-radius: 50%; background: var(--dsw-alias-bg-base, #fff); border: 2px solid var(--dsw-alias-brand-primary, #4c78ff); }
/* The visible dot is small on purpose, so the pressable area is padded out. */
.dsh-vg-port::after { content: ''; position: absolute; inset: -7px; border-radius: 50%; }
.dsh-vg-port-in { left: -6px; }
.dsh-vg-port-out { right: -6px; cursor: crosshair; }
.dsh-vg-node.is-link-target .dsh-vg-port-in { box-shadow: 0 0 0 4px rgba(76,120,255,.22); }
.dsh-vg-inspector { display: flex; flex-direction: column; gap: 10px; flex: 1; overflow: auto; padding-right: 4px; }
.dsh-vg-inspector-head { display: flex; align-items: center; gap: 8px; }
.dsh-vg-title-input { font-size: 14px; font-weight: 600; }
.dsh-vg-inspector-section { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.2)); }
.dsh-vg-asset-row { display: flex; align-items: center; gap: 8px; font-size: 12px; }
/* The editor row carries the picture too, so a name is never the only identity. */
.dsh-vg-asset-thumb { width: 40px; height: 40px; object-fit: cover; border-radius: 8px; flex: none; background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.14)); border: 1.5px solid transparent; box-sizing: border-box; }
.dsh-vg-asset-thumb.is-background { border-color: rgba(76,120,255,.55); }
.dsh-vg-asset-thumb.is-character { border-color: rgba(47,163,107,.55); }
.dsh-vg-asset-thumb.is-prop { border-color: rgba(178,106,0,.55); }
.dsh-vg-asset-dot { width: 8px; height: 8px; border-radius: 2px; flex: none; background: var(--dsw-alias-label-secondary, #8b93a3); }
.dsh-vg-asset-dot.is-background { background: #4c78ff; }
.dsh-vg-asset-dot.is-character { background: #2fa36b; }
.dsh-vg-asset-dot.is-prop { background: #b26a00; }
.dsh-vg-asset-name { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; }
.dsh-vg-segment-row { display: flex; align-items: flex-start; gap: 6px; padding: 4px 0; border-left: 3px solid transparent; }
.dsh-vg-segment-row.is-overflow { border-left-color: var(--dsw-alias-state-error-primary, #c0392b); }
.dsh-vg-segment-row.is-dangling { border-left-color: var(--dsw-alias-state-warn-primary, #b26a00); }
.dsh-vg-segment-time { display: flex; align-items: center; gap: 2px; flex: none; }
.dsh-vg-time { width: 62px; text-align: center; }
.dsh-vg-segment-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dsh-vg-warn { font-size: 11px; color: var(--dsw-alias-state-error-primary, #c0392b); }
.dsh-vg-gap-row { font-size: 11px; padding: 2px 0 2px 8px; opacity: .55; border-left: 3px dotted var(--dsw-alias-border-l2, rgba(127,127,127,.4)); }
.dsh-vg-banner { font-size: 12px; padding: 7px 10px; border-radius: 9px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-vg-banner.is-warn { background: rgba(178,106,0,.12); color: var(--dsw-alias-state-warn-primary, #b26a00); }
.dsh-vg-banner.is-error { background: rgba(192,57,43,.12); color: var(--dsw-alias-state-error-primary, #c0392b); }
.dsh-vg-banner.is-ok { background: rgba(47,163,107,.12); color: var(--dsw-alias-state-success-primary, #2fa36b); }
.dsh-vg-progress { display: flex; align-items: center; gap: 8px; flex: none; }
.dsh-vg-progress-bar { flex: 1; height: 6px; border-radius: 3px; background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.16)); overflow: hidden; }
.dsh-vg-progress-fill { height: 100%; background: var(--dsw-alias-brand-primary, #4c78ff); transition: width .3s; }
.dsh-vg-scene-list { display: flex; flex-direction: column; gap: 4px; }
.dsh-vg-scene-pill { display: flex; align-items: center; gap: 6px; font: inherit; font-size: 12px; padding: 4px 8px; border-radius: 8px; border: 1px solid transparent; background: none; color: inherit; cursor: pointer; text-align: left; }
.dsh-vg-scene-pill.is-on { border-color: var(--dsw-alias-brand-primary, #4c78ff); background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.08)); }
.dsh-vg-output-row { display: flex; flex-direction: column; gap: 4px; padding: 6px 0; }
.dsh-vg-output-title { font-size: 12.5px; font-weight: 600; }
.dsh-vg-output-video { width: 100%; max-width: 420px; border-radius: 8px; background: #000; }
.dsh-vg-dialog-backdrop { position: absolute; inset: 0; background: rgba(0,0,0,.32); display: flex; align-items: center; justify-content: center; z-index: 20; }
.dsh-vg-dialog { width: min(420px, calc(100% - 32px)); display: flex; flex-direction: column; gap: 12px; padding: 18px; border-radius: 14px; background: var(--dsw-alias-bg-overlay, #fff); box-shadow: 0 18px 48px rgba(0,0,0,.24); }
.dsh-vg-dialog-title { font-size: 14px; font-weight: 600; }
.dsh-vg-dialog-body { margin: 0; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary, inherit); }
.dsh-vg-dialog.is-wide { width: min(760px, calc(100% - 32px)); }
/* The script is read-only text meant to be copied, so it gets a monospace face. */
/* The script tab renders the same text as the download, line by line. */
.dsh-vg-script-view { display: flex; flex-direction: column; padding: 14px 16px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.22)); background: var(--dsw-alias-bg-layer-1, rgba(127,127,127,.04)); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; line-height: 1.75; white-space: pre-wrap; word-break: break-word; overflow: auto; }
.dsh-vg-script-line.is-heading { font-weight: 600; font-size: 13.5px; }
.dsh-vg-script-line.is-timed { font-variant-numeric: tabular-nums; }
.dsh-vg-script-line.is-blank { line-height: 1; opacity: .5; }
.dsh-vg-chip-row { display: flex; gap: 6px; flex-wrap: wrap; }
.dsh-vg-destructive { padding-top: 8px; border-top: 1px dashed var(--dsw-alias-border-l1, rgba(127,127,127,.24)); }
/* The undo strip: neutral, not a warning, but impossible to miss. */
.dsh-vg-banner.is-undo { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.1)); color: inherit; }
/* Duration tiers: the lengths the provider actually accepts. */
.dsh-vg-tier { font: inherit; font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.32)); background: none; color: inherit; cursor: pointer; }
.dsh-vg-tier.is-on { background: var(--dsw-alias-brand-primary, #4c78ff); border-color: transparent; color: #fff; }
.dsh-vg-duration-input { width: 72px; }
/* Join-frame preview: a thumbnail that opens the full frame. */
.dsh-vg-tail-preview { padding: 0; border: 0; background: none; cursor: zoom-in; flex: none; }
.dsh-vg-tail-thumb { width: 46px; height: 46px; object-fit: cover; border-radius: 8px; display: block; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.4)); }
.dsh-vg-tail-full { width: 100%; max-height: 60vh; object-fit: contain; border-radius: 10px; background: #000; }
.dsh-vg-button.is-danger { color: var(--dsw-alias-state-error-primary, #c0392b); border-color: rgba(192,57,43,.4); }
.dsh-vg-button.is-danger:hover:not(:disabled) { background: rgba(192,57,43,.08); }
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

        // The workbench is also a tab in the conversation's own view row, beside
        // the gallery: that is where a user who is mid-story actually is, and
        // making them leave the conversation to open a separate panel loses the
        // thread they were writing.
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: 'video-workbench-tab',
          order: 40,
          label: () => makeT(locale)('wbTab'),
          inject: () => ({ locale }),
        }, WorkbenchPage))

        // The plugin's own settings page in Plugins > dsh-video-gen.
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: PLUGIN_ID,
          inject: () => ({ locale, credentials }),
        }, SettingsPage))

        // The workbench: a sidebar icon that opens its own central panel, so the
        // canvas has the whole width instead of living inside a conversation.
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: WORKBENCH_PANEL_ID,
          order: 20,
          label: () => makeT(locale)('workbenchPanel'),
          inject: () => ({ locale }),
        }, WorkbenchPanelIcon))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: WORKBENCH_PANEL_ID,
          inject: () => ({ locale }),
        }, WorkbenchPage))
      },
    }
  },
})
