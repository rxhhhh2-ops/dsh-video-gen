# 上传到 GitHub 的操作清单

在 `D:\小剧本\dsh-video-gen` 目录里逐条执行。

## 1. 先在 GitHub 网页建空仓库

打开 https://github.com/new

| 字段 | 填什么 |
|---|---|
| Repository name | `dsh-video-gen` |
| Description | `Video generation for DeepSeek Harness: nine providers, a storyboard workbench, and a readable script export` |
| Visibility | Public |
| Initialize with | **全部不勾**（不要 README / .gitignore / license，本地已经有） |

点 Create repository，然后复制它给出的地址。

## 2. 填掉占位符

三个地方要替换成你的用户名（`<你的用户名>`）：

```powershell
cd D:\小剧本\dsh-video-gen
```

`package.json` 里三处：`repository.url`、`homepage`、`bugs.url`。
`README.md` 第 33 行附近：`https://github.com/<you>/dsh-video-gen`。

一次性替换（把 `YOURNAME` 换成实际用户名）：

```powershell
$user = "YOURNAME"
$p = "package.json"
(Get-Content $p -Raw -Encoding UTF8).Replace('<你的用户名>', $user).Replace('<you>', $user) |
  Set-Content $p -Encoding UTF8 -NoNewline

$r = "README.md"
(Get-Content $r -Raw -Encoding UTF8).Replace('<你的用户名>', $user).Replace('<you>', $user) |
  Set-Content $r -Encoding UTF8 -NoNewline

# README.zh.md 里也有
$z = "README.zh.md"
(Get-Content $z -Raw -Encoding UTF8).Replace('<你的用户名>', $user).Replace('<you>', $user) |
  Set-Content $z -Encoding UTF8 -NoNewline
```

替换后确认没有残留：

```powershell
Select-String -Path package.json,README.md,README.zh.md -Pattern '<你的用户名>|<you>'
```

## 3. 设置提交身份

当前仓库和全局都没有配 user.name / user.email。挑一种：

```powershell
# 只对这个仓库生效（推荐）
git config user.name  "你的名字"
git config user.email "你的邮箱"

# 或者全局
git config --global user.name  "你的名字"
git config --global user.email "你的邮箱"
```

想让 GitHub 把提交算到你账号上，邮箱要用 GitHub 的 noreply 地址：
`设置 → Emails → Keep my email addresses private` 里那串 `<id>+<用户名>@users.noreply.github.com`。

## 4. 加远程并推送

```powershell
cd D:\小剧本\dsh-video-gen
git remote add origin https://github.com/YOURNAME/dsh-video-gen.git
git push -u origin main
```

如果开了 2FA，密码位置填 Personal Access Token（`Settings → Developer settings → Tokens (classic)`，勾 `repo`）。

本机全局配了 `http.https://github.com.proxy=http://127.0.0.1:7890`，代理没开的话先关掉：

```powershell
git config --global --unset http.https://github.com.proxy
```

## 5. 推上去之后

- 仓库页右上 **About** → 加 Topics：`deepseek-harness` `dsh-plugin` `video-generation` `text-to-video` `storyboard`
- Releases → **Draft a new release** → tag `v1.0.0` → 标题 `1.0.0` → 正文用下面这段
- CI 会自动跑（`.github/workflows/ci.yml`），第一次大约 2 分钟

### Release 正文

```markdown
First public release.

**Providers** — Kling, Seedance, MiniMax Hailuo, Zhipu CogVideoX, Google Veo,
OpenAI Sora, Alibaba Wan, Runway, and OpenAI-compatible relays. Keys live in the
DSH credential service; the settings page writes them and reads back only a mask.

**Workbench** — a canvas of scene blocks joined into one chain. Each block carries
its materials as thumbnails, a timed prompt, its duration, and whether it joins the
previous scene's extracted tail frame. Editing upstream marks downstream stale;
composition runs as a job with real ffmpeg progress.

**Script** — the same storyboard as plain text a person can read, with the
timeline accounted for second by second and the notes a director needs before
shooting.

**Tests** — 168 offline checks, no network and no ffmpeg required.
`npm test`.
```

## 6. 之后发版

```powershell
# 改代码、跑测试
npm test

# 升版本（三选一）
npm version patch   # 1.0.0 → 1.0.1，修 bug
npm version minor   # 1.0.0 → 1.1.0，加功能
npm version major   # 1.0.0 → 2.0.0，破坏性改动

git push --follow-tags
```

`npm version` 会自己改 `package.json`、提交、打 tag，然后 `--follow-tags` 把 tag 一起推上去。

## 7. 如果以后要发 npm

```powershell
npm login
npm publish
```

发布前先确认包内容：

```powershell
npm pack --dry-run
```

当前是 24 个文件 / 192 kB，不含 `node_modules`、不含任何 `.mp4`。
