# dsh-video-gen

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 加装视频生成：文生视频、图生视频，九个提供商可切，带图形化设置页、对话内播放卡片和可搜索的画廊。

[English](README.md)

## 加了什么

| 载体 | 出现在哪 |
|---|---|
| `generate_video` | 一条完整镜头提示词生成一段视频 |
| `generate_videos` | 最多六条镜头按顺序生成，单条失败不影响其余 |
| `video_providers` | 哪几家可用、缺哪个凭据引用 |
| `video_models` | 某家能用的模型 id，带缓存与刷新 |
| 播放卡片 | 生成它的那一轮对话里 |
| 视频画廊 | 对话旁的「视频」标签页，可按提示词搜索、按提供商筛选 |
| 设置页 | **插件** → **dsh-video-gen**，九家提供商全图形化 |
| 剧情工作台 | 侧边栏的「视频工作台」图标：一块画布，把场景节点串成一条链 |

支持：可灵、Seedance（火山方舟）、MiniMax 海螺、智谱 CogVideoX、Google Veo、OpenAI Sora、阿里通义万相（DashScope）、Runway，以及 OpenAI 兼容中转。

## 安装

这就是一个普通的 DSH 插件包。二选一：

**装本地目录**

1. 打开 **插件** → **添加插件**。
2. 填这个目录的绝对路径（含 `package.json` 的那一层）。
3. 在 **插件** 里确认新行，然后开一个新会话。

**从 Git 装**

```
插件 → 添加插件 → https://github.com/<你>/dsh-video-gen
```

不需要构建、不需要装依赖：Host 半是纯 ESM，Client 半是注册到页面模块加载器的浏览器产物。

## 配置

**插件** → **dsh-video-gen** → 设置区。整页是表单：

- **生成默认值** — 默认提供商、默认画幅、工作区目录、单片段字节上限、轮询间隔、任务超时、两个开关；
- **提供商卡片** — 九家各一张。展开后可改接口地址（留空即官方默认）、从下拉里挑模型、有分辨率档的还能选档，并列出这家接受的时长、画幅和能力；
- **凭据** — 每个凭据引用一行：引用名、密码框、**保存密钥**、**清除**、**测试**。密钥写入 DSH 凭据服务，本页只写不回读，读到的只有「是否已配置」和掩码预览；
- **测试** 只发一个只读请求（列模型、查任务、或者一次故意填错的提交），回答「这把密钥是否被接受」，不花钱渲染。

保存只提交你改过的字段，下一次工具调用即生效，不用重启。

### 凭据引用名

| 提供商 | 默认引用 |
|---|---|
| 可灵 | `KLING_ACCESS_KEY` + `KLING_SECRET_KEY`（AK 在本地签短时 JWT） |
| Seedance | `ARK_API_KEY` |
| MiniMax 海螺 | `MINIMAX_API_KEY` |
| 智谱 | `ZHIPUAI_API_KEY` |
| Google Veo | `GOOGLE_API_KEY` |
| OpenAI Sora | `OPENAI_API_KEY` |
| 通义万相 | `DASHSCOPE_API_KEY` |
| Runway | `RUNWAY_API_KEY` |
| OpenAI 兼容中转 | `DSH_VIDEO_GEN_COMPAT_KEY` |

引用名每家都能改，所以已经存在别名下的密钥可以直接复用。

## 产物

每段视频会：

1. 存成 DSH 附件，会话重开仍可读；
2. 另存一份到 `<工作区>/<workspaceFolder>/<name>.mp4`，结果里的 `savedTo` 可直接喂 `ffmpeg` 拼接；
3. 由同源路由回放给浏览器，只读本插件的附件或本会话工作区内的文件，支持 `Range` 与 `HEAD`。

## 长视频

这里没有哪家能一次出三十秒。用分镜——或者交给工作台。

### 用工作台

侧边栏点开「视频工作台」，加场景，从一个节点右侧的圆点按下、再点另一个节点的「→ 名称」就能连线。然后：

- 给每个场景一张背景图和几个 `@名称` 素材；
- 写分段提示词（`0-2秒：@角色甲 微笑`、`2-5秒：@角色甲 转身`）；
- 设时长，需要时覆盖工作流参数；
- 点「生成整条链」。

场景按顺序生成，每个衔接场景的首帧取自上一场**抽出来的尾帧**，不是它自己的图。改任何上游场景都会把后面全部标成「已失效」，但旧视频仍可播放，你自己决定重做哪些点。「合成成片」把整条链拼成一个文件，可以带叠化。

两个会遇到的护栏：背景和前一场不一致时会弹建议，两个按钮「关闭衔接」「保持衔接」，不阻断；标成衔接的场景参数强制对齐上游（含 seed），因为同一张首帧换个种子看起来就像切了个镜头。

### 手工做

1. 用 `generate_video` 出第 1 段，把参考图当 `first_frame_path`；
2. 抽末帧：`ffmpeg -y -sseof -0.08 -i shot1.mp4 -update 1 -q:v 2 shot1-last.jpg`；
3. 拿这张 jpg 当第 2 段的 `first_frame_path`，提示词开头写「同一个主体，姿势从上一帧接着」；
4. 拼接：`ffmpeg -f concat -safe 0 -i shots.txt -c copy long.mp4`；两段参数不一致时改用 `xfade` 叠化。

每段只放一个动作，风格那句逐字复制，画面才不会漂。

## ffmpeg

工作台要调 `ffmpeg` 和 `ffprobe` 来抽尾帧、探测片段参数、合成成片。不在 PATH 里就在设置页填 `ffmpegPath` / `ffprobePath`；缺二进制时抽尾帧会直接报错，而不是悄悄拼了个空。

## 限制

- 各家时长档不同（可灵/Seedance/万相/智谱/Runway 5 和 10，MiniMax 6 和 10，Veo 4/6/8，Sora 与中转 4/8/12）。不支持的数值就近取整并在结果里说明。
- 尾帧只有可灵（`image_tail`）和 Seedance（`role: last_frame`）认。
- 音轨只有智谱 CogVideoX 3（`with_audio`）能出。
- 厂商的下载链接普遍有时效，本插件生成成功就立刻下载入库，不保留远端 URL。
- 只有公开模型列表的提供商（OpenAI 形状 `/models`、Google `:listModels`）能拉取实时模型；其余下拉里给的是官方文档 id 加上你手动记入的。
- 模型列表缓存在磁盘上，只有拿到非空实时结果才覆盖，一次失败不会把下拉清空。
- 生成期间轮询数分钟，取消工具调用会立即停止轮询。

## 测试

三个脚本都离线，不发外部请求：

```bash
node test/offline.mjs     # Host：注册、schema、凭据、一次完整生成、全部路由、取消
node test/workbench.mjs   # 工作台：图规则、时间轴、参数对齐、失效传播、导出规划、路由、整链跑通
node test/client.mjs      # Client：槽位注册、样式、卡片/画廊/设置页/工作台交互
```

`test/offline.mjs` 会把 `DSH_HOME` 指到临时目录、跑完删掉，不碰你真实的画廊。`test/workbench.mjs` 把提供商调用和尾帧抽取换成桩函数，排序、首帧来源、失效传播因此是可观察的而不是推断的。`test/client.mjs` 自带一套保留 hook 状态的迷你 React 和这套路由的 fetch 桩，真的去点设置页和画布。

## 加一家提供商

1. 在 `lib/catalog.js` 的 `PROVIDER_CATALOG` 加一项：品牌、字段名、默认地址与模型、模型建议、凭据引用、时长与画幅档、能力、探测方式；
2. 在 `lib/providers.js` 加 `run<Name>` 适配器并挂进 `runProvider`；
3. 在 `lib/probe.js` 加探测分支；
4. 在 `index.js` 的 `CONFIG_DEFAULTS` 加它的字段默认值。

客户端一行不用改：所有卡片、字段、下拉、胶囊都由目录数据渲染。

## 许可

MIT。`icon.svg` 为本包绘制。
