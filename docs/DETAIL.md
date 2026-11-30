# dsh-video-gen

给 DSH 增加四个工具、一块对话内播放卡片、一个画廊标签页、一份图形化设置页，以及一个剧情工作台。生成走各厂商官方接口的「提交任务 → 轮询 → 下载」三步，下载后的字节同时进入 DSH 附件库和会话工作区。

参考 `dsh-image-gen` 的组织方式：Host 侧注册工具 + 同源路由，Client 侧注册 `tool.call.toolview` 卡片、`conversation.view` 画廊、`plugins.bundle.config` 设置页、`sidebar.panellist` 图标 + `main` 面板，配置随 bundle patch 下发，密钥只存凭据引用。

## 工具

### `generate_video`

一次生成一段视频。

- `prompt`（必填）：完整镜头描述。主体 + 动作 + 运镜 + 光线，一条只写一个动作；换场景就换一次调用。
- `provider`：留空用配置里的默认提供商。可选 `kling`、`seedance`、`hailuo`、`zhipu`、`veo`、`sora`、`wan`、`runway`、`openai-compat`。
- `model`：留空用该提供商的配置模型。
- `duration`：目标秒数。各家档位固定（可灵 5/10、MiniMax 6/10、智谱 5/10、通义万相 5/10、Runway 5/10、Seedance 5/10、Veo 4/6/8、Sora 4/8/12），不支持的数值会就近吸附并在结果的 notice 里说明。
- `aspect_ratio`：`16:9`、`9:16`、`1:1`、`4:3`、`3:4`。
- `resolution`：按厂商自己的写法，Seedance 用 `1080p`/`720p`，MiniMax 用 `1080P`/`768P`，Veo 用 `1080p`，智谱用 `WIDTHxHEIGHT`。
- `first_frame_path` / `last_frame_path`：首帧、尾帧图片的绝对路径或工作区相对路径，必须是 PNG/JPEG/WebP。给首帧就是图生视频；尾帧只有可灵和 Seedance 认。
- `negative_prompt`、`seed`、`watermark`、`quality`、`with_audio`、`name`：按需使用，生效范围写在工具参数说明里。

### `generate_videos`

一次最多 6 条镜头，按顺序生成。失败的那条进 `failures`，不影响其余条目；`name` 会变成每条的前缀。

### `video_providers`

列出九个提供商当前是否可用，以及缺哪个凭据引用。生成报「缺 key」时先调它。

### `video_models`

查某家能用的模型 id：**当前生效的那个排第一**，然后是缓存列表，最后是官方文档里列出的 id。写 `provider` 只查一家，留空查九家；`refresh: true` 会让它去问提供商要一次实时目录（只有 OpenAI 形状的 `/models` 和 Veo 的 `:listModels` 有），拿到后写进缓存。

在给 `generate_video` 传 `model` 之前调它，比猜模型名靠谱。设置页的模型下拉读的是同一份缓存。

## 模型选择与切换

设置页每家提供商卡片里的「模型」是一个**下拉选择**，不是让用户手打 ID：

- 第一项是「用提供商默认 · `<默认模型>`」，选中即把配置清空、回落到该家文档默认值；
- 之后是这家能用的全部 id：缓存到的实时列表 + 官方文档建议，已保存的那个永远排第一，所以重开页面看到的还是当前生效的模型；
- 最后一项是「其他 / 手填模型 ID…」，选中后展开一个文本框，可以填中转网关的私有别名；旁边「记入列表」把它写进这家提供商的缓存列表，下次直接从下拉里选；
- 右侧按钮是「拉取模型」/「重新拉取」：先读缓存，按下重新拉取才会真的发请求。

判定规则是「已保存的 id 如果不在已知列表里，就自动落到手填分支」，否则下拉会静默显示成另一个模型 —— 这类错配置最难发现。

顶部「默认提供商」下拉决定下次不传 `provider` 时用哪家；每家卡片里的「设为默认」按钮和它同步。

## 凭据与配置

密钥不写进配置，走 DSH 凭据库，按引用名解析。默认引用名：

| 提供商 | 凭据引用 |
|---|---|
| kling | `KLING_ACCESS_KEY` + `KLING_SECRET_KEY`（AK 本地签 JWT） |
| seedance | `ARK_API_KEY` |
| hailuo | `MINIMAX_API_KEY` |
| zhipu | `ZHIPUAI_API_KEY` |
| veo | `GOOGLE_API_KEY` |
| sora | `OPENAI_API_KEY` |
| wan | `DASHSCOPE_API_KEY` |
| runway | `RUNWAY_API_KEY` |
| openai-compat | `DSH_VIDEO_GEN_COMPAT_KEY` |

每个提供商都能改三项：`<provider>KeyRef`（引用名）、`<provider>BaseURL`（走自建网关或中转）、`<provider>Model`（默认模型）。`openai-compat` 必须填 `compatBaseURL`。

其余通用配置：`provider`（默认 `seedance`）、`defaultAspectRatio`（默认 `16:9`）、`saveToWorkspace` / `workspaceFolder`（默认 `true` / `videos`）、`pollIntervalMs`（默认 5000）、`taskTimeoutMs`（默认 900000）、`maxVideoBytes`（默认 128 MiB）、`requireHostAdmission`（默认 `false`）。缺省字段走内置默认值，数值越界会被夹到合法区间。

## 输出与预览

每段视频会：

1. 存成 DSH 附件（`attachmentId`），会话重开仍可读；
2. 另存一份到 `<工作区>/<workspaceFolder>/<name>.mp4`，结果里 `savedTo` 给相对路径，直接喂给 ffmpeg；
3. 由 `/plugins/dsh-video-gen/video` 这条同源路由回放，卡片里有播放器和下载按钮。这条路由只读本插件的附件库或本会话工作区内的文件，越界路径返回 403，支持 `Range` 与 `HEAD`。

## 画廊

对话视图行多一个「视频」标签页（`conversation.view`，`id: video-gallery`，order 30）。它读 `/plugins/dsh-video-gen/gallery`：

- 列出每一次生成留下的片段：缩略播放器、提供方 / 模型 / 体积 / 时长 / 画幅、原始提示词、生成时间；
- 按提供商筛选；
- 「从画廊移除」只删索引条目，附件和磁盘上的文件都保留。

索引落在 `~/.dsh/video-gen/state.json`（受 `DSH_HOME` 影响），最多保留最近 400 条，写入用临时文件加重命名，崩在中间不会留半截文档。索引写入是尽力而为：写失败只记一条警告，不会让已经生成好的片段调用失败。

## 设置页

插件详情页里是本插件自己的配置界面（`plugins.bundle.config`，key 为 `dsh-video-gen`）。整页是图形化表单，没有手写 JSON：

- **生成默认值**：默认提供商下拉（每项标出「可用 / 待配置」）、默认画幅五档分段按钮、工作区目录、单片段字节上限（带 MiB 换算提示）、轮询间隔、任务超时、两个开关（存盘、预览路由要求宿主准入）；
- **提供商卡片**：九家各一张卡，卡头是品牌标记、厂商名、可用状态点、默认标记；点开是这家自己的字段：
  - 接口地址（留空即官方默认，占位符与说明都写着默认地址）；
  - 模型（输入框 + `datalist` 建议，按钮可向宿主拉取该提供商公开的模型列表）；
  - 分辨率档 / 接口版本（只有配置了这两项的提供商才出现，例如 Seedance 的 480p/720p/1080p、Runway 的 `X-Runway-Version`）；
  - 时长档、画幅档、支持能力三行胶囊标签，直接告诉用户这家能传什么；
  - 凭据区：每个凭据引用一行「引用名输入框 + 密钥密码框 + 保存 / 清除」，显示「已配置 · 掩码 · 来源」或「未配置」；「测试」按钮按一次就发一个只读探测请求，不花钱渲染；
  - 「设为默认」、接口文档、申请密钥外链；
- **页脚**：保存、重新读取、未保存提示、状态文字、设置文件路径。

字段改动只进草稿，点保存才一次性提交，并且**只提交改过的字段**。密钥走 `/plugins/dsh-video-gen/credentials`（写入宿主凭据服务，响应只回「是否已配置」和掩码，从不回读明文），保存后输入框立即清空。

`view: 'summary'` 时只输出一行摘要（默认提供商 · 画幅 · 目录），供插件列表卡片使用。

## 设置页依赖的四条同源路由

| 路由 | 方法 | 作用 |
|---|---|---|
| `/plugins/dsh-video-gen/settings` | GET / POST / PUT | 读合并后的值 + 图形目录 + 各凭据状态；写非密钥字段 |
| `/plugins/dsh-video-gen/catalog` | GET | 只读的提供商目录（字段名、默认值、模型建议、时长/画幅档、能力、探测方式） |
| `/plugins/dsh-video-gen/credentials` | GET / POST | 读各引用状态；写入 `{ref, value}` 或清除 `{ref, action:'unset'}` |
| `/plugins/dsh-video-gen/probe` | POST | `{provider}` 发一个只读/必然报错的请求，判断密钥是否被接受 |
| `/plugins/dsh-video-gen/models` | GET / POST | `?provider=` 取该家模型列表（优先读缓存，`&refresh=1` 强制联网）；POST `{provider, models}` 手工记入，POST `{provider, action:'clear'}` 清缓存 |

探测刻意不发真实生成任务：可灵读任务列表、Seedance 提交空 content 让服务端报参数错、MiniMax 查一个不存在的任务、Sora / 中转 / Veo 读模型列表、Runway 查不存在的 task。返回 `401/403` 或厂商自己的鉴权句子才算「密钥被拒」，其余 2xx/4xx 算「密钥通过」，并把厂商原话和耗时一起显示在页面上。

非密钥字段保存到 `/plugins/dsh-video-gen/settings`（GET 读、POST/PUT 写），写成功后立即对下一次工具调用生效，不需要重启。未知字段返回 400 并列出可接受的字段名。

## 剧情工作台

侧边栏多一个「视频工作台」图标（`sidebar.panellist`，id `video-workbench`），点开是一个占满中间栏的面板（`main` 同键）；同时在对话的视图行多一个「工作台」标签页（`conversation.view`，id `video-workbench-tab`，order 40），紧跟在「视频」后面——写着剧情的人不必离开对话去开另一个面板。同一个页面组件在两处挂载，所以它自己不假设窗口宽度：低于 1100px 时右侧栏落到画布下方。

左侧是画布，右侧是全局提示词和场景列表，底部是生成与导出控制。

每个工作流会记住自己第一次生成时用的工作区（文档里的 `workspaceRoot`）。作业脱离请求运行，`process.cwd()` 那时是 Harness 的启动目录，不记住就会出现片段落到 `.dsh/profiles/desktop/videos/` 这种地方——这是实际踩到过的。

### 画布

- **场景节点**：默认 224×148，从上到下是标题（带 `+` 加素材）、时长与状态、素材缩略图条、提示词。缩略图 44×44，下挂 `@名称`，按类型描边（背景蓝、角色绿、道具黄）。拖动节点移动位置，坐标落在文档里。
- **连线**：从节点右侧圆点按下，再点目标节点的「→ 名称」按钮建立单向连接。连线是正交折线加箭头，中间有个圆点，点一下切换衔接开关（实线 ⇄ = 开，虚线 ⇢ = 关），右键删除。
- **拒绝规则**：自连、第二个前驱、第二个后继、成环。四条都在 Host 侧判定并返回 409，画布上不会出现脏边。
- **背景不一致**：连线两端背景素材名不同时，Host 返回 `background-mismatch` 警告，页面弹出提示框，两个按钮「关闭衔接」「保持衔接」，不阻断。

### 场景编辑

选中场景后，「场景」标签页是它的编辑器：

| 区块 | 内容 |
|---|---|
| 标题 | 就地改名，回车或失焦保存 |
| 生成时长 | 1–60 秒整数；超出时长的时间段会被裁剪并高亮 |
| 场景参数 | 勾掉「跟随工作流参数」即可覆盖；衔接场景强制对齐上游，复选框变灰并显示「已与上游对齐」 |
| 提示词前缀 | 留空继承工作流全局提示词 |
| 素材 | 上传图片，三种类型（角色 / 背景 / 道具），节点内名称唯一；画布方块上直接显示缩略图和 `@名称`，点方块角的 `+` 就能选类型上传，名字由 Host 自动起 |
| 分段时间轴 | 每行是「起秒 – 止秒 + 文本」；越界行左边框标红，重叠起点自动后推，空洞灰显为「维持上一状态」 |

### 生成与衔接

「生成整条链」按串联顺序逐个提交，同一时刻只跑一个场景。每个衔接场景的首帧取自上游的尾帧：Host 用 ffmpeg 从上游视频末尾往回抽帧，默认跳过末尾 2 帧（可调 0–30），逐帧测亮度，全黑或接近全黑就继续往前找；整段都黑则回退到最后一帧并挂警告。抽出的尾帧缓存到 `%DSH_HOME%/video-gen/tails/`。

生成请求的提示词在开头加一句「画面延续自上一帧，保持主体形象、构图与配色不变。」，其余按场景自己的时间轴拼接；关闭衔接的场景不加这句，首帧用自身背景素材（没有背景则用第一个角色素材）。

### 失效与重生成

上游重新生成成功、或提示词 / 素材 / 时长 / 参数 / 连线被改动，都会把下游标成 `stale`——但只有**已经有视频**的下游才会被标，还没生成过的场景保持「待生成」，否则一个空场景会永远挂着「已失效」。

横幅提供两个处理：「重新生成所有失效场景」按顺序跑一遍，「忽略并保留旧结果」二次确认后清标记但留 `staleAcknowledged`。导出时存在未处理的失效场景会打黄色横幅。

### 导出

「成片」标签页列出整条链的播放器，底部「合成成片」按顺序拼接：

- 转场选「无（直接拼接）」且各段 ffprobe 出来的宽高、编码、帧率一致 → `concat` 直接拼，不重编码；
- 转场选「叠化」，或参数不一致 → `xfade` 重编码，时长按 `transitionMs`（默认 500ms）让每段尾部让出一半。

合成结果写到 `%DSH_HOME%/video-gen/exports/`，同时存一份 DSH 附件。存在失败或未生成的场景时拒绝导出并列出场景名。

### 工作台的六条路由

| 路由 | 方法 | 作用 |
|---|---|---|
| `/plugins/dsh-video-gen/workbench` | GET / POST / PUT / DELETE | 列表、读单个、新建、整份保存、删除；POST 带 `action` 时走节点级操作（加节点 / 改名 / 移动 / 复制 / 删除 / 时长 / 时间轴 / 素材 / 连线 / 衔接开关 / 忽略失效 / 导出设置 / 链头 / 跳帧数） |
| `/plugins/dsh-video-gen/workbench-asset` | POST | 上传一张素材图，存成 DSH 附件并写进节点；不带 `assetName` 时 Host 按类型自动起名（`背景1`、`角色2`…） |
| `/plugins/dsh-video-gen/workbench-image` | GET | 回放某个场景的某张素材（`?workflowId=&nodeId=&assetId=`），场景方块的缩略图走这条 |
| `/plugins/dsh-video-gen/workbench-job` | GET / POST | 读任务快照；POST `{action}` 为 `start` / `validate` / `regenerate` / `regenerateStale` / `cancel`，`start` 带 `dryRun` 时等同于 `validate`（只校验，不花额度） |
| `/plugins/dsh-video-gen/workbench-tail` | GET | 回放某个场景当前的衔接尾帧（JPEG） |
| `/plugins/dsh-video-gen/workbench-export` | POST | 探测各段参数、规划转场、合成成片；`dryRun: true` 只回规划 |

文档落在 `%DSH_HOME%/video-gen/workbenches/<id>.json`，一个工作流一个文件，临时文件加重命名。读坏文件会改名成 `.corrupt-<时间戳>` 保留，不当成空文档覆盖。

## 验证

三个离线脚本，都不发外部请求：

```bash
node test/offline.mjs     # Host：注册、schema、凭据、生成闭环、十二条路由、取消
node test/workbench.mjs   # 工作台：图算法、时间轴、参数对齐、失效传播、导出决策、五条路由、整链跑通
node test/client.mjs      # Client：槽位注册、样式、卡片/画廊/设置页/工作台画布的渲染与交互
```

`test/offline.mjs` 会先把 `DSH_HOME` 指到临时目录，跑完删掉，不污染真实画廊。它覆盖十三条路由：设置读写、图形目录、凭据存取/清除/校验、密钥探测（含被拒的分支）、模型列表（含缓存命中与手工记入）、画廊、预览、工作台六条；四个工具含 `video_models` 的缓存与刷新。

`test/workbench.mjs` 把领域模型、存储、作业编排和六条 HTTP 路由全部跑一遍，`generate` 与 `tail` 用桩函数替代，所以排序、首帧来源、失效传播这些规则是可观察的而不是推断的：53 项，含整链三场戏顺序生成、中途失败停链、取消、尾帧不可用、只补失效场景、坏图拒绝。

`test/client.mjs` 自带一套保留 hook 状态的迷你 React，配上 DOM 桩、槽位桩和这套路由的 fetch 桩，然后真的去点：展开提供商、改画幅、点保存（断言只提交改过的字段）、输入密钥（断言提交到凭据路由且输入框被清空）、点测试（断言打到探测路由并渲染出结果）、切模型（断言下拉列出该家全部 id、切到手填、记入列表后变成可选项、缓存列表开局就在）、画布上连两个场景（断言弹出背景不一致提示且两个按钮都在）、改时间轴（断言越界行标红、悬空 @ 引用标黄）、生成整条链（断言打到作业路由并出进度条）、切转场、合成成片。

## 加一个提供商

1. 在 `lib/catalog.js` 的 `PROVIDER_CATALOG` 里加一项：品牌色、字段名、默认地址与模型、模型建议、凭据引用、时长/画幅档、能力、探测方式；
2. 在 `lib/providers.js` 里加一个 `run<Name>` 适配器并挂进 `runProvider`；
3. 在 `lib/probe.js` 里加一个探测分支；
4. 在 `index.js` 的 `CONFIG_DEFAULTS` 里加它的字段默认值。

客户端不用改：设置页的卡片、字段、下拉、胶囊标签全部由 `catalog` 路由返回的数据渲染。

## 限制

- 各家接口的时长、分辨率档位不同，`duration` 按档位就近取整并给 notice。
- 尾帧只有可灵（`image_tail`）与 Seedance（`role: last_frame`）支持。
- 音频只有智谱 CogVideoX 3 的 `with_audio` 支持。
- 结果下载链接普遍有时效，本插件在任务成功后立刻下载入库，不保留远端 URL。
- 生成期间持续轮询数分钟；调用被取消时轮询立即停止。
- 模型列表只有提供 OpenAI 形状 `/models` 的提供商（Sora、中转）和 Google 的 `:listModels`（Veo）能拉；可灵、Seedance、MiniMax、智谱、万相、Runway 不公开枚举，下拉里给的是官方文档建议值，加自己的私有别名用「手填 + 记入列表」。
- 模型缓存写在 `state.json` 的 `models` 段，只有真的拿到非空列表才写；一次失败的空结果不会把已缓存的列表冲掉。
- 工作台依赖外部 ffmpeg / ffprobe：抽尾帧、探测片段参数、拼接、叠化都要它们。两个路径在设置页的 `ffmpegPath` / `ffprobePath` 里填，留空则用 PATH；缺二进制时尾帧提取失败，衔接场景会直接报错而不是静默降级。
- 工作台一次只跑一条链的一条作业；同一工作流的第二次「生成」会被拒绝（`busy`）。
- 「重新生成所有失效场景」会重跑它们，但**不会**自动重新衔接上游——如果上游本身也变了，先重生成上游。
- 叠化按第一段的几何参数统一输出，转场处会有一帧级的重新采样；要零损失就用「无（直接拼接）」，前提是各段参数本来就一致。
- 尾帧缓存上限 500 个文件 / 200 MB，超出按最旧清理；清理失败只影响缓存，不影响已生成的视频。
- 密钥探测是只读请求，不保证账号有余额或该模型有权限，只回答「这把密钥是否被接受」。
- 本插件不声明 schemastery `Config`：配置在 `apply` 里按字段默认值归一化，因此可以直接以链接目录安装，不需要额外依赖解析。
