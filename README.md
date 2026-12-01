# dsh-video-gen

Video generation for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): text-to-video and image-to-video through nine providers, with a graphical provider settings page, a clip player inside the conversation, and a searchable gallery.

[中文说明](README.zh.md)

## What it adds

| Surface | Where it appears |
|---|---|
| `generate_video` | One clip from one complete shot prompt |
| `generate_videos` | Up to six shot prompts in order, per-item failures isolated |
| `video_providers` | Which providers are ready and which credential reference is missing |
| `video_models` | The model ids one provider accepts, cached and refreshable |
| Clip card | Inside the conversation turn that generated it |
| Clip gallery | A `Clips` tab beside the conversation, filterable and searchable |
| Settings page | **Plugins** → **dsh-video-gen**: a graphical picker for every provider |
| Storyboard workbench | The **Video workbench** icon in the sidebar: a canvas of scene nodes joined into one chain |

Providers: Kling, Seedance (Volcengine Ark), MiniMax Hailuo, Zhipu CogVideoX, Google Veo, OpenAI Sora, Alibaba Wan (DashScope), Runway, and OpenAI-compatible relays.

## Install

The bundle is a normal DSH plugin package. Either install the directory:

1. Open **Plugins** → **Add plugin**.
2. Paste the absolute path of this directory (the folder containing `package.json`).
3. Confirm the new row in **Plugins**, then open a new session.

Or install from a Git checkout:

```
Plugins → Add plugin → https://github.com/rxhhhh2-ops/dsh-video-gen
```

Nothing is built and no dependency is installed: the Host half is plain ESM and the Client half is a browser artifact registered with the page's module loader.

## Configure

Open **Plugins** → **dsh-video-gen** → the settings section. Everything is a form:

- **Generation defaults** — default provider, aspect ratio, workspace folder, clip byte cap, poll interval, task timeout, and two switches.
- **Provider cards** — one per provider. Expand a card to set its base URL (blank means the vendor default), pick its model from a dropdown, choose a resolution tier where the vendor has one, and see the durations, aspect ratios, and capabilities it accepts.
- **Credentials** — each provider's credential reference has a row: the reference name, a password field, **Save key**, **Clear**, and a **Test** button. A key goes to the DSH credential service; this page writes it and reads back only "configured" plus a masked preview.
- **Test** sends one read-only request (a model list, a task lookup, or a deliberately malformed submit) and reports whether the provider accepted the key — no render is paid for.

Saving posts only the fields you changed, and the next tool call uses them without a restart.

### Credential reference names

| Provider | Default reference |
|---|---|
| Kling | `KLING_ACCESS_KEY` + `KLING_SECRET_KEY` (the AK signs a short-lived JWT locally) |
| Seedance | `ARK_API_KEY` |
| MiniMax Hailuo | `MINIMAX_API_KEY` |
| Zhipu | `ZHIPUAI_API_KEY` |
| Google Veo | `GOOGLE_API_KEY` |
| OpenAI Sora | `OPENAI_API_KEY` |
| Alibaba Wan | `DASHSCOPE_API_KEY` |
| Runway | `RUNWAY_API_KEY` |
| OpenAI-compatible relay | `DSH_VIDEO_GEN_COMPAT_KEY` |

Every reference name is editable per provider, so a key already stored under another name can be reused.

## Output

Each clip is:

1. stored as a durable DSH attachment, readable after the session is reopened;
2. copied to `<workspace>/<workspaceFolder>/<name>.mp4`, with `savedTo` in the result so `ffmpeg` can concatenate a shot list;
3. served back to the browser by a same-origin route that reads only this plugin's attachments or files inside a recorded session workspace, and supports `Range` and `HEAD`.

## Long video

No provider here renders thirty seconds in one call. Generate a shot list instead — or let the workbench do it for you.

### With the workbench

Open **Video workbench** in the sidebar, or the **工作台** tab beside **视频** in a conversation. Add scenes, then link them: press a node's right dot and click the other block.

Each scene block carries what you edit while writing:

- **materials** — click the `+` (or a block's dashed tile) and pick character, background, or prop; the image becomes a thumbnail with an `@name` you reference in prompts;
- **a timeline** — `0-2s` / `2-5s` rows, with gaps, overlaps, and out-of-range rows flagged as you type;
- **duration** — with the tiers the active provider actually accepts, and a warning when a number will be rounded;
- **the join** — on or off per link; a joined scene shows the frame it will start from.

Four tabs: **Canvas** (drag to arrange, ctrl-wheel to zoom, alt-drag to pan), **Scene** (the editor above), **Output** (players, composition, progress), and **Script** (the storyboard as readable text).

**Generate whole chain** runs the scenes in order. Each joined scene starts from the previous scene's *extracted tail frame*, not from its own image. A transient failure is retried twice before it stops the chain.

Editing any upstream scene marks everything after it **stale** while keeping the clips playable, and the banner offers **Regenerate every stale scene** or **Ignore and keep the old result**. **Compose video** joins the chain into one file; the composition runs as a job with a real ffmpeg progress bar, and **Export script** writes the storyboard as a screenplay you can read, diff, or hand to someone else.

Guard rails you will meet: a background that differs from the previous scene raises a suggestion with **Turn the join off** / **Keep the join** (it never blocks); a scene marked as a continuation has its parameters aligned to its upstream — seed included — because the same first frame with a different seed reads as a cut; and the three deletions that cost real work to redo (a material, a moment, a scene) leave a one-step **Undo** strip.

### By hand

1. Generate shot 1 with `generate_video`, using your reference image as `first_frame_path`.
2. Extract its last frame: `ffmpeg -y -sseof -0.08 -i shot1.mp4 -update 1 -q:v 2 shot1-last.jpg`.
3. Generate shot 2 with that jpg as `first_frame_path`, and open the prompt with "the same subject, continuing from the previous frame".
4. Concatenate: `ffmpeg -f concat -safe 0 -i shots.txt -c copy long.mp4`, or crossfade with `xfade` when the two clips differ.

Keep one action per clip, and copy the style sentence verbatim into every shot so the look does not drift.

## ffmpeg

The workbench shells out to `ffmpeg` and `ffprobe` to extract join frames, probe clip geometry, and compose the final video. Set `ffmpegPath` and `ffprobePath` in the settings page if they are not on `PATH`; a missing binary makes tail extraction fail loudly rather than silently joining nothing.

## The script

The **Script** tab renders one storyboard as plain text. It is not the generator's prompt: a prompt is one run-on paragraph of directives, while a script separates who is on screen, what happens when, and where the picture cuts.

```
《剧情工作台》
分镜脚本 · 共 3 场 · 约 12 秒
导出时间 2026-12-01

第 1 场　场景 1　4 秒
出场：女仆（角色）、鲸鱼尾巴（道具）、茶杯（道具）、背景1（背景）

  0–2s　@背景1 @女仆 蓝发女仆抬头，露出惊讶又开心的笑
  2–3s　@女仆 @茶杯 手边红茶冒着热
  3–4s　@鲸鱼尾巴 尾巴轻轻摆了一下

※ 成片：videos/whale-maid.mp4
```

- one block per scene, with its duration and the materials on screen — names and kinds, not just `@handles`;
- a timeline that accounts for every second: a gap says *holds* rather than skipping, because that is what the generator actually does with it;
- notes at the bottom carry what a reader needs before shooting: dangling `@` references, trimmed moments, a stale scene, where the clip sits.

Reading it is read-only: ten renders leave the document's `updatedAt` untouched.

## Limitations

- Duration tiers differ per provider (Kling/Seedance/Wan/Zhipu/Runway 5 and 10, MiniMax 6 and 10, Veo 4/6/8, Sora and relays 4/8/12). An unsupported value snaps to the nearest tier and the result reports it.
- Tail frames are accepted only by Kling (`image_tail`) and Seedance (`role: last_frame`).
- An audio track is rendered only by Zhipu CogVideoX 3 (`with_audio`).
- Download URLs from vendors expire; this plugin downloads the bytes immediately and keeps no remote URL.
- Provider model lists are enumerable only where the vendor publishes one (OpenAI-shaped `/models`, and Google `:listModels`). Elsewhere the dropdown offers the documented ids plus anything you pin by hand.
- A model list is cached on disk and only replaced by a non-empty live answer, so one failed fetch never empties the picker.
- Generation polls for minutes; cancelling the tool call stops the polling at once.

## Repository layout

```
index.js                  Host plugin: 13 same-origin routes, 4 tools, config defaults
client.js                 Browser bundle: card, gallery, settings page, workbench
cordis.patch.yml          The bundle row this package inserts
lib/catalog.js            Provider catalog: fields, tiers, capabilities, probe style
lib/providers.js          Nine adapters, each submit → poll → download
lib/probe.js              Read-only probes that answer "is this key accepted"
lib/state.js              Gallery, settings, and model cache on disk
lib/workbench.js          Storyboard domain: graph rules, timeline, prompts, staleness
lib/workbench-store.js    One JSON per storyboard, atomic writes, quarantined corrupt files
lib/workbench-runner.js   Sequential chain execution, retry, cancel, first-frame provenance
lib/workbench-http.js     Document CRUD, node actions, materials, jobs, composition
lib/ffmpeg.js             Probe, frame extraction, concat, crossfade, progress
test/                     Three offline suites, 168 checks total
docs/DETAIL.md            Reference: every route, every field, every rule
docs/WORKBENCH-PRD.md     The workbench specification it was built against
```

## Test

Three scripts, all offline and sending no external request:

```bash
node test/offline.mjs     # Host: registration, schemas, credentials, one full generation, all routes, cancellation
node test/workbench.mjs   # Workbench: graph rules, timeline, parameter alignment, staleness, export planning, routes, a whole chain
node test/client.mjs      # Client: slot registration, styles, and the card/gallery/settings/workbench interactions
```

`test/offline.mjs` points `DSH_HOME` at a temporary directory and deletes it afterwards, so a run never touches your real gallery. `test/workbench.mjs` swaps the provider call and the tail extraction for stubs, which is what makes ordering, first-frame provenance, and staleness observable instead of inferred. `test/client.mjs` ships a small React with working hook state plus a fetch stub for this plugin's own routes, then clicks through the settings page and the canvas.

## Adding a provider

1. Add an entry to `PROVIDER_CATALOG` in `lib/catalog.js`: brand, field names, default base URL and model, model suggestions, credential references, duration and aspect tiers, capabilities, probe style.
2. Add a `run<Name>` adapter in `lib/providers.js` and wire it into `runProvider`.
3. Add a probe branch in `lib/probe.js`.
4. Add its field defaults to `CONFIG_DEFAULTS` in `index.js`.

The client needs no change: every card, field, dropdown, and chip is rendered from the catalog payload.

## License

MIT. The icon in `icon.svg` was drawn for this package.

## Contributing

Issues and pull requests are welcome. What helps most:

- **A provider adapter that broke.** Vendors change their submit/poll shapes. Include the request that failed and the response body (redact the key).
- **A workbench rule that got in your way.** The graph is one-in/one-out by design, so a branch or a cycle is refused; if you needed one, say what you were building.
- **A test that does not reproduce.** All three suites are offline and deterministic, so a failure is a real one — paste the check name.

Before opening a pull request:

```bash
npm test    # offline, workbench, client — no network, no ffmpeg needed
```

The suites stub the provider calls and the tail extraction, so ordering, first-frame provenance, and staleness are asserted rather than inferred. A change to those rules needs a check that fails without it.
