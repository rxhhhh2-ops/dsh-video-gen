# 视频生成工作台 PRD

> 目标载体：`dsh-video-gen` 插件新增的中央面板（`sidebar.panellist` 图标 + `main` 键位 `video-workbench`）。
> 版本：v1.0 草案　状态：待实现

---

## 一、结构化 PRD

### 1.1 背景与问题

现在每段视频都要靠调一次工具、自己抽末帧、自己拼 ffmpeg。多场景剧情视频的重复劳动有三块：

1. **形象漂移** —— 每段重新描述角色，几段之后就换人了；
2. **衔接断裂** —— 抽帧、当首帧、调参数靠手，漏一步画面就跳；
3. **失效失控** —— 改了第 2 段，第 3、4、5 段其实都过期了，但没有任何标记。

### 1.2 目标

一个可视化画布，用户放场景节点、连单向线，系统按顺序生成，段间用上一段尾帧当下一段首帧，改上游自动标记下游失效。

**成功指标**：用户不写 ffmpeg 命令、不手动抽帧，能产出 5 个场景以上画面连续的视频。

### 1.3 角色

| 角色 | 诉求 |
|---|---|
| 创作者（主） | 排场景、配素材、按秒写动作、一键生成、导出成片 |
| 维护者 | 排错：哪个节点失败、为什么失效、参数是否对齐 |

### 1.4 范围

**做**：画布、节点 CRUD、素材库、秒级时间轴、单向连线、continuation、级联失效、顺序生成、尾帧衔接、导出合成。

**不做**：分支/并行路径、多轨音频编辑、字幕轨、关键帧曲线、多人协作。

### 1.5 用户故事与验收标准

#### US-01 创建与编排

> 作为创作者，我要在画布上新增场景节点并用单向线串起来，形成 A→B→C 的剧情。

- **AC-1** 空工作流显示「＋添加第一个场景」；点击后在画布空白处落一个节点，命名默认「场景 1」、时长默认 5 秒。
- **AC-2** 从一个节点的右侧连接点拖到另一个节点左侧连接点，产生一条有向边，`continuation` 默认 `true`。
- **AC-3** 已有前驱的节点拒绝第二个入边（提示「场景只能有一个前驱」）；已有后继的节点拒绝第二个出边（提示「场景只能有一个后继」）。
- **AC-4** 拖出一条会成环的线（B→A，而已有 A→B）时，连线不落地，提示「不能成环」。
- **AC-5** 拖动节点到新位置后刷新页面，坐标保持。
- **AC-6** 同一工作流允许多条互不相连的链，但生成与导出只针对**当前选中的那条链**；选中链以外的节点以 40% 透明度显示。

#### US-02 节点重命名 / 复制 / 删除

- **AC-1** 双击标题就地编辑，回车保存，Esc 取消；空标题回退到「场景 N」。
- **AC-2** 复制节点生成「X 副本」，素材与提示词深拷贝（素材 id 重新生成），不复制连线，落在原节点右下方 40px。
- **AC-3** 删除中间节点 B 时，若 A→B→C 存在，自动建立 A→C 并**继承 A→B 的 `continuation`**；C 及其下游全部置 `stale`。
- **AC-4** 删除链头 A 时，B 变为无前驱，B 自身的 `stale` 清除（它现在是独立起点）。
- **AC-5** 删除前若有未保存的生成结果，弹出确认：「将删除该场景及其实例视频，下游 N 个场景会失效」。

#### US-03 素材管理

> 作为创作者，我要给每个场景配角色图、背景图、道具图，并在提示词里用 @名称 引用。

- **AC-1** 节点内素材列表可增删改；类型三选一：`character` / `background` / `prop`。
- **AC-2** 名称在**节点内唯一**，重名时输入框标红并禁用保存，提示「本场景已有同名素材」。
- **AC-3** 不同节点可存在同名素材（都叫「角色甲」），系统视为**同一形象**并在衔接时优先复用上游同名素材的图。
- **AC-4** 提示词输入 `@` 弹出候选列表（只列本节点素材），选中后插入 `@角色甲` 令牌；删除素材时其令牌在提示词中高亮为失效引用。
- **AC-5** 节点内无任何 `background` 类型素材时，生成前校验失败：「场景 X 缺少背景素材」。

#### US-04 秒级时间轴提示词

> 作为创作者，我要写「0-2 秒：@角色甲 微笑；2-5 秒：@角色甲 转身」。

- **AC-1** 时间轴行由「起始秒 / 结束秒 / 文本」三段组成；新增行默认接在上一行结束秒之后。
- **AC-2** 段的结束秒 > 节点时长时，该段在 UI 上高亮为越界（红色左边框 + 「超出 Δs，将被裁剪」提示），生成时按节点时长截断。
- **AC-3** 时间轴存在**空白段**（如 3-5 秒没有行）时，UI 灰显该段并提示「维持上一状态」，生成时补一句占位指令。
- **AC-4** 相邻行时间重叠时，后一行起点被自动推到前一行终点，并提示「已调整重叠区间」。
- **AC-5** 所有行均为空文本 / 节点无任何行 → 校验失败：「场景 X 没有可用提示词」。

#### US-05 生成时长与参数

- **AC-1** 节点时长输入 1–60 的整数；不支持的档位（如中转只有 4/8/12）在输入框下方提示「将按 4s 生成并吸附」。
- **AC-2** 工作流级参数：分辨率、帧率、模型、种子、运动强度。节点默认「跟随工作流」；勾选覆盖后可单独设。
- **AC-3** 当 `continuation=true` 且节点覆盖了参数，保存时弹提示：「衔接场景的参数必须与上游一致，已自动对齐上游（含 seed）」；覆盖值被上游值替换，字段变为只读直到该连线 continuation 置 false。

#### US-06 顺序生成与进度

- **AC-1** 点「生成全链」后按串联顺序逐个提交，同一时刻只有 1 个节点处于 `generating`。
- **AC-2** 每个节点显示状态徽标：待生成 / 生成中（带已等待秒数）/ 成功 / 失败 / 已失效 / 已取消。
- **AC-3** 顶部进度条显示「已完成 / 总数」与当前节点名。
- **AC-4** 生成期间可「取消」，取消后当前节点置 `cancelled`，后续节点保持 `pending` 不再提交。
- **AC-5** 单个节点可单独「重新生成」，不影响其他节点状态（但会按 US-08 级联）。

#### US-07 尾帧衔接

- **AC-1** 开启衔接时，下游首帧取自上游**尾帧**（不是上游首帧、不是用户素材），并且这一行为在节点上标注「首帧：来自 场景 A 的尾帧」。
- **AC-2** 下游的分段提示词从 t>0 生效：生成请求的提示词在开头加「延续自上一帧」，第 0 秒的动作描述被忽略。
- **AC-3** 尾帧提取默认跳过末尾 2 帧（可配 `tailSkipFrames`，0–30）；跳过黑帧后仍全黑则回退到上游**最后一帧**并在节点上挂警告：「尾帧疑似黑帧，已回退」。
- **AC-4** 上游视频读不到 / 解码失败时，回退到上游最后一帧；再失败则整个下游节点置 `failed`，错误写明「上游尾帧不可用」。
- **AC-5** 关闭衔接时，下游首帧用节点自己的背景素材（无背景则用第一个 `character`），提示词不加「延续」句。

#### US-08 背景不一致提示

> 相邻两个节点的背景素材名称不同，系统必须弹建议，但不强制。

- **AC-1** 触发条件：A→B 且 `continuation=true`，且 `backgroundNameOf(A) !== backgroundNameOf(B)`。
- **AC-2** 弹窗文案固定为：「检测到前后场景背景不一致，直接衔接可能导致画面跳变。建议关闭衔接，或统一前后背景素材。」
- **AC-3** 两个按钮：【关闭衔接】把该边 `continuation` 置 false；【保持衔接】保留 true 并按 US-07 执行。
- **AC-4** 选择后记住该边的「已确认」状态；用户再次修改下游背景素材时，**重新触发**弹窗。
- **AC-5** 弹窗只是建议：关闭弹窗（Esc / 点遮罩）等同【保持衔接】，不阻断生成。

#### US-09 级联失效

- **AC-1** 上游被重新生成成功、或提示词 / 素材 / 时长 / 参数被修改、或连线变更 → 所有下游节点置 `stale`，节点上显示「已失效：上游已变更」并保留旧视频可播放。
- **AC-2** 已 `stale` 的节点如果再次变 `stale`，不重复叠加提示，只更新 `staleReason` 与时间戳。
- **AC-3** 提供两个操作：
  - 「重新生成所有失效节点」：按串联顺序执行，成功后自动清除 `stale`；
  - 「忽略并保留旧结果」：二次确认（「结果可能不连续，确定保留？」），确认后清 `stale` 但**保留** `staleAcknowledged=true` 标记。
- **AC-4** 整体预览 / 导出时若存在未处理的 `stale` 节点，顶部横幅提示「结果可能不连续」，并提供「去处理」跳转。
- **AC-5** 修改工作流级全局提示词也算变更，所有节点 `stale`。

#### US-10 输出与导出

- **AC-1** 单节点可播放（有独立 mp4 文件，路径写回节点）。
- **AC-2** 「连续播放」把整条链的视频按顺序在同一播放器里连播。
- **AC-3** 「导出成片」按顺序拼接，转场可选 `none`（直接拼）/ `fade`（叠化，默认 0.5 秒）/ `crossfade`（可设时长）。
- **AC-4** 导出保留各节点独立文件，成片另存为 `<工作流名>-full.mp4`。
- **AC-5** 导出前校验：存在 `failed` 节点则拒绝导出并列出节点名；存在 `stale` 则警告但允许继续。

---

## 二、数据模型

### 2.1 实体关系

```
Workflow 1─n SceneNode
Workflow 1─n Edge
SceneNode 1─n Asset
SceneNode 1─n PromptSegment
SceneNode 1─n NodeRun（每次生成一条）
Edge n─1 SceneNode（from） / n─1 SceneNode（to）
```

### 2.2 TypeScript 定义

```ts
type Id = string                       // nanoid(12)
type AssetKind = 'character' | 'background' | 'prop'
type NodeStatus = 'empty' | 'ready' | 'pending' | 'generating' | 'succeeded' | 'failed' | 'stale' | 'cancelled'

interface Workflow {
  id: Id
  name: string
  createdAt: string                   // ISO8601
  updatedAt: string
  globalPrompt: string                // 画风 / 画质 / 镜头语言，作用于所有节点
  params: WorkflowParams
  continuationDefaults: { tailSkipFrames: number }   // 默认 2，0–30
  export: { transition: 'none' | 'fade' | 'crossfade'; transitionMs: number }
  nodes: SceneNode[]
  edges: Edge[]
  selectedChainHead?: Id              // 当前操作的链头
}

interface WorkflowParams {
  resolution: string | null           // null = 用提供商默认，如 '1080p' / '720x1280'
  fps: number | null                  // 24 / 30
  model: string | null                // null = 用设置页默认模型
  provider: string | null             // null = 用设置页默认提供商
  seed: number | null
  motionStrength: number | null       // 0–100，映射到各家的 motion/scale 字段
}

interface SceneNode {
  id: Id
  workflowId: Id
  title: string
  x: number
  y: number
  durationSeconds: number             // 1–60
  globalPromptOverride?: string       // 留空则用 workflow.globalPrompt
  assets: Asset[]
  segments: PromptSegment[]
  paramsOverride: Partial<WorkflowParams> | null   // null = 跟随工作流
  status: NodeStatus
  staleReason?: string
  staleAcknowledged?: boolean         // 「忽略并保留旧结果」后为 true
  staleAt?: string
  runs: NodeRun[]                     // 保留历史，最新一条用于播放
  currentRunId?: Id
  createdAt: string
  updatedAt: string
}

interface Asset {
  id: Id
  nodeId: Id
  kind: AssetKind
  name: string                        // 节点内唯一，如「角色甲」
  attachmentId?: string               // DSH 附件库引用，如 'sha256:...'
  workspacePath?: string              // 或工作区相对路径
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp'
  bytes: number
  width?: number
  height?: number
  notes?: string                      // 给用户自己看的一句话
}

interface PromptSegment {
  id: Id
  startSec: number                    // 含，0 起
  endSec: number                      // 不含；endSec > durationSeconds 时被裁剪
  /** 原样保存，含 @名称 令牌 */
  text: string
  /** 保存时解析出的令牌，用于校验失效引用 */
  mentions: { name: string; assetId: Id | null }[]
}

interface Edge {
  id: Id
  workflowId: Id
  from: Id                            // 上游节点
  to: Id                              // 下游节点
  continuation: boolean               // 默认 true
  backgroundMismatchAcknowledged: boolean          // 「保持衔接」后置 true
  backgroundMismatchSignature?: string            // 触发时的背景名对，用于判断是否需重新弹窗
  createdAt: string
}

interface NodeRun {
  id: Id
  nodeId: Id
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  startedAt: string
  finishedAt?: string
  provider: string
  model: string
  durationSeconds: number             // 实际提交的时长（吸附后）
  aspectRatio?: string
  seed?: number
  /** 首帧来源：衔接时为上游尾帧 */
  firstFrame: { source: 'asset' | 'upstream-tail' | 'upstream-last'; assetId?: Id; upstreamNodeId?: Id; path: string }
  submittedPrompt: string             // 全局 + 分段拼接后的最终提示词
  videoUrl?: string                   // 本插件同源路由地址
  savedTo?: string                    // 工作区相对路径
  attachmentId?: string
  bytes?: number
  actualSeconds?: number              // ffprobe 时长
  warnings: string[]                  // 尾帧回退、时长吸附、参数对齐等
  error?: string
}
```

### 2.3 关键派生字段（不落库，读取时计算）

| 字段 | 计算方式 |
|---|---|
| `chainOf(nodeId)` | 沿 `edges.from=nodeId` 一路向前，得到整条链的节点有序数组 |
| `backgroundNameOf(node)` | 取该节点第一个 `kind='background'` 素材的 `name`；无则 `null` |
| `effectiveParams(node)` | `continuation=true` 时强制等于上游的 `effectiveParams`，否则 `merge(workflow.params, node.paramsOverride)` |
| `mentionsResolved(segment)` | 令牌名 → 本节点素材 id；找不到即失效引用 |
| `hasOverflowText(node)` | 任一 `segment.endSec > durationSeconds` |
| `hasTimelineGap(node)` | 已排序分段之间、或末尾到 `durationSeconds` 之间存在空洞 |
| `staleSet(workflow)` | 所有 `status='stale'` 且 `staleAcknowledged!==true` 的节点 |

### 2.4 持久化位置

与现有 `state.json` 同目录，独立文件避免画廊写入互相干扰：

```
%DSH_HOME%/video-gen/
  state.json              # 已有：画廊 + 设置 + 模型缓存
  workbenches/
    <workflowId>.json     # 单个工作流，原子写（temp + rename）
  tails/
    <nodeId>-<runId>.jpg  # 抽出的尾帧缓存
```

关系库表结构（若后续要迁 SQLite）：

```sql
CREATE TABLE workflow (id TEXT PRIMARY KEY, name TEXT, global_prompt TEXT,
  params TEXT, export TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE scene_node (id TEXT PRIMARY KEY, workflow_id TEXT REFERENCES workflow(id) ON DELETE CASCADE,
  title TEXT, x REAL, y REAL, duration_seconds INTEGER, params_override TEXT,
  status TEXT, stale_reason TEXT, stale_ack INTEGER, updated_at TEXT);
CREATE TABLE asset (id TEXT PRIMARY KEY, node_id TEXT REFERENCES scene_node(id) ON DELETE CASCADE,
  kind TEXT, name TEXT, attachment_id TEXT, media_type TEXT, bytes INTEGER,
  UNIQUE (node_id, name));                       -- 名称节点内唯一
CREATE TABLE prompt_segment (id TEXT PRIMARY KEY, node_id TEXT REFERENCES scene_node(id) ON DELETE CASCADE,
  start_sec REAL, end_sec REAL, text TEXT);
CREATE TABLE edge (id TEXT PRIMARY KEY, workflow_id TEXT, from_node TEXT, to_node TEXT,
  continuation INTEGER DEFAULT 1, ack_signature TEXT,
  UNIQUE (from_node), UNIQUE (to_node));         -- 单向串联的硬约束
CREATE TABLE node_run (id TEXT PRIMARY KEY, node_id TEXT REFERENCES scene_node(id) ON DELETE CASCADE,
  status TEXT, provider TEXT, model TEXT, duration_seconds INTEGER, seed INTEGER,
  first_frame_source TEXT, first_frame_path TEXT, submitted_prompt TEXT,
  video_url TEXT, saved_to TEXT, warnings TEXT, error TEXT,
  started_at TEXT, finished_at TEXT);
```

`UNIQUE(from_node)` / `UNIQUE(to_node)` 是「不支持分支」的数据库级保证，任何分支写入直接失败而不是靠代码判断。

---

## 三、核心流程与关键规则

### 3.1 状态机

#### 节点状态

```
                    ┌──────────── 编辑素材/提示词/时长/参数 ────────────┐
                    ▼                                                  │
 empty ──补全素材+提示词──▶ ready ──入队──▶ pending ──开始──▶ generating
                              ▲                                   │
                              │                          ┌────────┼────────┐
                              │                       成功│     失败│     取消│
                              │                          ▼        ▼        ▼
                              │                      succeeded  failed  cancelled
                              │                          │
                              │        上游变更 ─────────┤
                              │                          ▼
                              └────重新生成成功─────── stale
                                                       │
                                    忽略并保留旧结果 ───┘（staleAcknowledged=true，状态回 succeeded）
```

约束：

- `empty` ⇔ 素材不全或提示词为空（校验失败即停留在此，不允许入队）。
- `stale` 只影响「是否连续」，不影响「能否播放」：`currentRunId` 保留。
- `failed` 与 `stale` 互斥：重新生成失败时状态是 `failed`（旧视频仍在 `runs` 里）。

#### 工作流运行状态

```
 idle ──生成全链──▶ validating ──校验失败──▶ invalid（列出问题节点）
                        │校验通过
                        ▼
                     running ──用户取消──▶ cancelling ──▶ cancelled
                        │全部结束
                        ├─全成功──▶ done
                        └─有失败──▶ partial（失败节点标红，其余可用）
```

#### 连线校验状态（每条 edge）

```
 draft ──提交──▶ checking
                   ├─成环──────────▶ rejected(cycle)
                   ├─已是第二入边───▶ rejected(second-inbound)
                   ├─已是第二出边───▶ rejected(second-outbound)
                   ├─背景不一致─────▶ needs-confirm(background)
                   └─通过───────────▶ active
 needs-confirm ──【关闭衔接】──▶ active(continuation=false)
              ──【保持衔接】──▶ active(continuation=true, ackSignature=签名)
```

### 3.2 伪代码

#### 3.2.1 连线合法性

```js
function addEdge(graph, from, to) {
  if (from === to) return reject('self-loop')
  if (graph.edges.some(e => e.to === to))   return reject('second-inbound')   // 只允许一个前驱
  if (graph.edges.some(e => e.from === from)) return reject('second-outbound')// 只允许一个后继
  if (reaches(graph, to, from)) return reject('cycle')                       // to 能否走到 from

  const edge = { id: newId(), from, to, continuation: true, ack: null }
  // 背景一致性只做建议，不阻断
  const bgA = backgroundNameOf(find(from)), bgB = backgroundNameOf(find(to))
  if (bgA !== bgB) edge.needsConfirm = `${bgA}→${bgB}`
  graph.edges.push(edge)
  return edge
}

function reaches(graph, start, target) {
  const seen = new Set(); const stack = [start]
  while (stack.length) {
    const node = stack.pop()
    if (node === target) return true
    if (seen.has(node)) continue
    seen.add(node)
    for (const e of graph.edges) if (e.from === node) stack.push(e.to)
  }
  return false
}
```

`reaches(to, from)` 而不是 `reaches(from, to)`：新边是 from→to，只要 to 已经能到达 from，加这条边就闭环。

#### 3.2.2 取链、排序

```js
function chainOf(graph, nodeId) {
  // 回溯到链头
  let head = nodeId
  const guard = new Set()
  while (true) {
    if (guard.has(head)) throw new Error('cycle detected in stored graph')  // 兜底，正常不该发生
    guard.add(head)
    const inbound = graph.edges.find(e => e.to === head)
    if (!inbound) break
    head = inbound.from
  }
  // 从链头顺流
  const chain = [head]
  while (true) {
    const out = graph.edges.find(e => e.from === chain.at(-1))
    if (!out) break
    chain.push(out.to)
  }
  return chain
}
```

#### 3.2.3 最终提示词拼装

```js
function buildPrompt(node, workflow, { continuationFrom }) {
  const global = (node.globalPromptOverride ?? workflow.globalPrompt ?? '').trim()
  const parts = []

  if (continuationFrom) {
    // 衔接时首帧是上游尾帧，第 0 秒的画面已经存在，只描述之后的变化
    parts.push('画面延续自上一帧，保持主体形象、构图与配色不变。')
  }

  const duration = node.durationSeconds
  const segments = [...node.segments].sort((a, b) => a.startSec - b.startSec)
  let cursor = continuationFrom ? 0 : 0
  for (const seg of segments) {
    const start = Math.max(seg.startSec, cursor)
    const end = Math.min(seg.endSec, duration)          // 越界裁剪
    if (end <= start) continue
    if (start > cursor) parts.push(`${cursor}-${start} 秒：维持当前状态。`)  // 空白段
    parts.push(`${start}-${Math.min(end, duration)} 秒：${seg.text}`)
    cursor = end
  }
  if (cursor < duration) parts.push(`${cursor}-${duration} 秒：维持当前状态。`)

  // 冲突时节点提示词优先：global 只放在最前作为风格约束，不做去重合并
  return [global, ...parts.filter(Boolean)].filter(Boolean).join(' ')
}
```

「节点优先」的落地方式：`global` 只承担画风/画质/镜头语言，永远排在前面；分段描述里的具体动作、表情不会被 global 覆盖，因为 global 不含这些维度。如果两者真的描述同一维度（例如 global 写「固定机位」而分段写「镜头推进」），按拼接顺序后者生效——这与「节点优先」一致，因为分段在 global 之后。

#### 3.2.4 参数对齐（含 seed 继承）

```js
function alignParams(chain, workflow) {
  const warnings = []
  const effective = new Map()

  for (const [index, nodeId] of chain.entries()) {
    const node = find(nodeId)
    const inbound = workflow.edges.find(e => e.to === nodeId)
    const needsUpstream = inbound?.continuation === true

    if (!needsUpstream) {
      effective.set(nodeId, { ...mergeParams(workflow.params, node.paramsOverride), seed: node.paramsOverride?.seed ?? workflow.params.seed })
      continue
    }

    const upstream = effective.get(inbound.from)
    if (upstream === undefined) throw new Error(`chain order broken at ${nodeId}`)
    const own = mergeParams(workflow.params, node.paramsOverride)
    const aligned = { ...upstream }                     // 含 seed
    const diff = Object.keys(aligned).filter(k => own[k] !== aligned[k] && own[k] != null)
    if (diff.length > 0) {
      warnings.push({ nodeId, fields: diff, message: `已对齐上游参数（${diff.join(', ')}）以保持衔接一致` })
    }
    effective.set(nodeId, aligned)
  }
  return { effective, warnings }
}
```

`seed` 继承是刻意的：衔接场景必须同种子，否则即便首帧相同，画面噪点分布变化也会像换了镜头。

#### 3.2.5 级联失效

```js
function invalidateDownstream(workflow, changedNodeId, reason) {
  const affected = []
  let cursor = changedNodeId
  while (true) {
    const out = workflow.edges.find(e => e.from === cursor)
    if (!out) break
    const node = find(out.to)
    // 只沿 continuation 传播？不：素材/时长/提示词变了，下游即使是独立生成也需要人工确认背景连续性
    if (node.status !== 'stale') {
      node.status = 'stale'
      node.staleReason = reason
      node.staleAt = nowIso()
      node.staleAcknowledged = false
      affected.push(node.id)
    } else {
      node.staleReason = reason                        // 只更新原因，不重复叠加
      node.staleAt = nowIso()
    }
    cursor = out.to
  }
  return affected
}
```

触发点清单（全部要走这个函数）：

| 变更 | 触发 |
|---|---|
| 节点重新生成成功 | `generateNode` 成功后 |
| 素材增删改（含改名、换图） | `updateAsset` |
| 提示词分段增删改 | `updateSegments` |
| 时长变更 | `updateDuration` |
| 参数覆盖变更 | `updateParamsOverride` |
| 连线新增 / 删除 / continuation 翻转 | `addEdge` / `removeEdge` / `setContinuation` |
| 工作流全局提示词变更 | `updateGlobalPrompt`（对所有链头调用一次） |

#### 3.2.6 顺序生成

```js
async function generateChain(workflow, { signal }) {
  const chain = chainOf(workflow, workflow.selectedChainHead)
  const { effective, warnings } = alignParams(chain, workflow)
  applyAlignmentWarnings(chain, warnings)

  // 1. 校验，失败就整体不启动
  const problems = chain.flatMap(nodeId => validateNode(find(nodeId)))
  if (problems.length > 0) return { ok: false, problems }

  const results = []
  for (const [index, nodeId] of chain.entries()) {
    if (signal.aborted) { markPending(chain.slice(index), 'pending'); break }
    const node = find(nodeId)
    const params = effective.get(nodeId)

    // 2. 决定首帧
    let firstFrame
    const inbound = workflow.edges.find(e => e.to === nodeId)
    if (inbound?.continuation === true) {
      const upstreamRun = latestSucceededRun(inbound.from)
      if (!upstreamRun) { fail(node, '上游尚无可用视频，无法衔接'); break }
      const tail = await extractTailFrame(upstreamRun, workflow.continuationDefaults.tailSkipFrames)
      // extractTailFrame 内部已做过黑帧跳过与回退，返回 { path, source, warnings }
      firstFrame = { source: tail.source, upstreamNodeId: inbound.from, path: tail.path }
    } else {
      const asset = pickSelfFirstFrame(node)          // 背景优先，其次角色
      if (!asset) { fail(node, '该场景缺少可用作图首帧的素材'); break }
      firstFrame = { source: 'asset', assetId: asset.id, path: asset.path }
    }

    // 3. 提交
    node.status = 'generating'
    const run = await submitGeneration({
      provider: params.provider, model: params.model,
      prompt: buildPrompt(node, workflow, { continuationFrom: inbound?.continuation === true }),
      durationSeconds: node.durationSeconds,
      resolution: params.resolution, fps: params.fps, seed: params.seed,
      motionStrength: params.motionStrength,
      firstFrame, signal,
    })
    results.push(run)
    node.status = run.status === 'succeeded' ? 'succeeded' : run.status
    if (run.status !== 'succeeded') { markRestPending(chain, index + 1); break }
    invalidateDownstream(workflow, nodeId, `${node.title} 已重新生成`)
  }
  return { ok: true, results }
}
```

#### 3.2.7 尾帧提取

```js
async function extractTailFrame(run, skipFrames) {
  const warnings = []
  const total = await probeFrameCount(run.savedTo)
  for (let attempt = 0; attempt <= skipFrames; attempt += 1) {
    const frameNo = total - 1 - attempt
    if (frameNo < 0) break
    const jpg = await ffmpegExtract(run.savedTo, frameNo)
    if (!(await looksBlackOrFaded(jpg)))                        // 平均亮度 > 阈值 && 方差 > 阈值
      return { path: jpg, source: 'upstream-tail', warnings }
  }
  warnings.push(`跳过 ${skipFrames} 帧后仍疑似黑帧，已回退到上游最后一帧`)
  const last = await ffmpegExtract(run.savedTo, total - 1)
  return { path: last, source: 'upstream-last', warnings }
}
```

`looksBlackOrFaded` 用 Pillow / sharp 算灰度直方图：`mean < 12` 或 `stdev < 4` 判定为黑帧/淡出帧，阈值可配。

#### 3.2.8 导出合成

```js
async function composeExport(workflow, chain) {
  const failed = chain.filter(id => find(id).status === 'failed')
  if (failed.length > 0) return refuse(`以下场景尚未成功生成：${failed.map(titleOf).join('、')}`)
  const stale = chain.filter(id => isStale(find(id)))
  const banner = stale.length > 0 ? '结果可能不连续（存在已失效场景）' : null

  const files = chain.map(id => latestSucceededRun(id).savedTo)
  if (workflow.export.transition === 'none') {
    // 直接拼：要求分辨率/帧率/编码一致，否则自动降级到 fade
    const uniform = await checkUniform(files)
    if (uniform) return concatDemuxer(files)
    return crossfade(files, workflow.export.transitionMs, { forceReencode: true })
  }
  return crossfade(files, workflow.export.transitionMs)
}
```

`checkUniform` 用 ffprobe 比对 `width`、`height`、`r_frame_rate`、`codec_name`；不一致就走重编码，因为 concat demuxer 在参数不同的情况下会产生花屏。

---

## 四、边界情况与异常处理清单

### 4.1 图结构与连线

| # | 场景 | 处理 |
|---|---|---|
| 1 | 拖线到自己 | 不落地，提示「场景不能连自己」 |
| 2 | 节点已有前驱再连入 | 拒绝，提示「场景只能有一个前驱」 |
| 3 | 节点已有后继再连出 | 拒绝，提示「场景只能有一个后继」 |
| 4 | 成环（A→B→C→A） | 预检 `reaches(to, from)`，不落地并高亮会成环的那条路径 |
| 5 | 已存脏数据成环 | 加载时 `chainOf` 抛错，工作流以只读模式打开并提示「图结构损坏，请删除多余连线」 |
| 6 | 孤立节点（无入无边） | 允许存在，作为链头；生成时只生成它自己 |
| 7 | 删除中间节点 | 自动重连前后，继承上游 inbound 边的 continuation，下游全部 stale |
| 8 | 删除链头 | 后继变链头，其 stale 清除（无上游可失效） |
| 9 | 两条链并存 | 允许；生成/导出只作用于 `selectedChainHead` 所在链，其余节点 40% 透明度 |

### 4.2 素材

| # | 场景 | 处理 |
|---|---|---|
| 10 | 节点内素材重名 | 输入框标红，拒绝保存；不同节点同名允许 |
| 11 | 无背景素材 | 生成前校验失败「场景 X 缺少背景素材」 |
| 12 | 素材文件缺失 / 附件被删 | 校验失败「素材「角色甲」的文件不存在」，不提交 |
| 13 | 素材非 PNG/JPEG/WebP | 上传即拒绝（沿用现有 `sniffImageType`） |
| 14 | 提示词引用了已删除素材 | 令牌高亮为失效引用，校验失败「提示词引用了不存在的素材 @角色乙」 |
| 15 | 衔接时下游素材被强制覆盖 | 下游自身的背景图**不**作为首帧，但仍参与提示词引用与画面描述；UI 上标注「首帧：来自上游尾帧」 |
| 16 | 同名素材跨节点复用 | 视为同一形象；衔接时把上游同名素材的图一并传给模型作为形象参照（可选参数，默认开） |

### 4.3 提示词时间轴

| # | 场景 | 处理 |
|---|---|---|
| 17 | 段结束秒 > 时长 | UI 红色左边框 +「超出 Δs，将被裁剪」；生成时 `min(end, duration)` |
| 18 | 全部段都在时长之外 | 校验失败「提示词全部超出时长」 |
| 19 | 时间轴有空洞 | 灰显 + 「维持上一状态」；生成时补占位句 |
| 20 | 时间重叠 | 后段起点被推到前段终点，提示「已调整重叠区间」 |
| 21 | 段起点为负 / 结束 < 起点 | 拒绝保存该段 |
| 22 | 所有段文本为空 | 校验失败「场景 X 没有可用提示词」 |
| 23 | 单段文本超长（> 2000 字符） | 提示将截断到 2000 字符（多数厂商上限） |
| 24 | 时长为 0 或负 | 输入框拒绝，最小 1 秒 |

### 4.4 衔接与参数

| # | 场景 | 处理 |
|---|---|---|
| 25 | 上游无可用视频却开了衔接 | 该节点 `failed`，错误「上游尚无可用视频，无法衔接」 |
| 26 | 尾帧全黑 | 按 `tailSkipFrames` 逐帧回退（默认 2），仍黑则用最后一帧 + 警告 |
| 27 | 尾帧解码失败 | 回退最后一帧；再失败则该节点 failed，错误指名上游节点 |
| 28 | 上下游背景不同 | 弹建议弹窗，两个按钮；Esc 等同保持衔接 |
| 29 | 用户改了下游背景后 | 背景名对签名变化，重新触发弹窗 |
| 30 | continuation=true 但节点覆盖了参数 | 自动对齐上游（含 seed），字段只读，提示已对齐字段清单 |
| 31 | 上游参数本身是「跟随工作流」 | 对齐的是上游 `effectiveParams`，不是工作流参数 |
| 32 | 拼接分辨率不一致（不同节点换过设置） | 导出自动降级为重编码 + 叠化，并提示「参数不一致，已重编码拼接」 |

### 4.5 生成执行

| # | 场景 | 处理 |
|---|---|---|
| 33 | 时长不被提供商支持 | 就近吸附，`run.warnings` 记录，节点角标「4s（请求 5s）」 |
| 34 | 提供商缺 key | 校验阶段就失败，跳转设置页对应卡片 |
| 35 | 单节点超时 | 按 `taskTimeoutMs` 中止，节点 failed，可单独重试 |
| 36 | 生成中被取消 | 当前节点 `cancelled`，后续保持 `pending`，已完成的保留 |
| 37 | 失败重试 | 单节点「重试」= 新开一次 `NodeRun`，保留历史 run 可回看 |
| 38 | 同节点并发点击生成两次 | 入队锁：已在 `generating` 时按钮禁用并提示「正在进行」 |
| 39 | 生成成功但下载失败 | 节点 failed，错误区分「生成成功但下载失败」，可只重试下载（不重花额度） |
| 40 | 附件写入失败但工作区存盘成功 | 节点 succeeded，带警告；播放走工作区路径 |
| 41 | 工作区只读 | 附件存成，`savedTo` 缺失，导出时用附件流 + 临时目录 |

### 4.6 失效与导出

| # | 场景 | 处理 |
|---|---|---|
| 42 | 上游失败导致下游 stale 叠加 | 状态收敛为 `failed`（自身无结果）或 `stale`（自身有旧结果），不同时存在 |
| 43 | 一键重新生成失效节点中途失败 | 停在失败节点，其余保持 stale，可再次点「重新生成」 |
| 44 | 忽略并保留旧结果 | 二次确认；确认后 `staleAcknowledged=true`，导出仍提示「可能不连续」 |
| 45 | 导出时存在 failed | 拒绝导出并列出节点名 |
| 46 | 导出时存在 stale | 允许，顶部横幅「结果可能不连续」 |
| 47 | 导出中断（磁盘满 / 进程被杀） | 成片写在 `.part` 文件，成功后 rename；残留 `.part` 在下次导出前清理 |
| 48 | 工作流 JSON 损坏 | 打开时降级为只读空画布，原文件改名 `.corrupt-<时间戳>`，不覆盖 |

### 4.7 并发与持久化

| # | 场景 | 处理 |
|---|---|---|
| 49 | 两个标签页同时编辑同一工作流 | 文件带 `updatedAt`，保存时比对方版本，较旧的一方提示「已在别处修改，是否用我的版本覆盖」 |
| 50 | 生成过程中关闭页面 | 后端任务继续；重开时按 `run.status='running'` 恢复轮询 |
| 51 | `state.json` 与 `workbenches/*.json` 争抢写 | 分文件 + 各自原子写（temp + rename），互不阻塞 |
| 52 | 尾帧缓存堆积 | `tails/` 超过 500 个文件或 200 MB 时按最旧清理 |
