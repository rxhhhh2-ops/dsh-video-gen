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
Plugins → Add plugin → https://github.com/<you>/dsh-video-gen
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

Open **Video workbench** in the sidebar, add scenes, and link them by dragging from a node's right dot to another node's link button. Then:

- give each scene a background image and one or more `@name` materials;
- write its timed prompt (`0-2s: @角色甲 smiles`, `2-5s: @角色甲 turns`);
- set its duration and, if you want, override the storyboard parameters;
- press **Generate whole chain**.

Scenes run in order, and each joined scene starts from the previous scene's extracted tail frame — not from its own image. Editing any upstream scene marks everything after it **stale** while keeping the clips playable, so you can decide what to redo. **Compose video** joins the chain into one file, with an optional crossfade.

Two guard rails you will meet: a background that differs from the previous scene raises a suggestion with **Turn the join off** / **Keep the join** (it never blocks), and a scene that is marked as a continuation has its parameters aligned to its upstream — seed included — because the same first frame with a different seed reads as a cut.

### By hand

1. Generate shot 1 with `generate_video`, using your reference image as `first_frame_path`.
2. Extract its last frame: `ffmpeg -y -sseof -0.08 -i shot1.mp4 -update 1 -q:v 2 shot1-last.jpg`.
3. Generate shot 2 with that jpg as `first_frame_path`, and open the prompt with "the same subject, continuing from the previous frame".
4. Concatenate: `ffmpeg -f concat -safe 0 -i shots.txt -c copy long.mp4`, or crossfade with `xfade` when the two clips differ.

Keep one action per clip, and copy the style sentence verbatim into every shot so the look does not drift.

## ffmpeg

The workbench shells out to `ffmpeg` and `ffprobe` to extract join frames, probe clip geometry, and compose the final video. Set `ffmpegPath` and `ffprobePath` in the settings page if they are not on `PATH`; a missing binary makes tail extraction fail loudly rather than silently joining nothing.

## Limitations

- Duration tiers differ per provider (Kling/Seedance/Wan/Zhipu/Runway 5 and 10, MiniMax 6 and 10, Veo 4/6/8, Sora and relays 4/8/12). An unsupported value snaps to the nearest tier and the result reports it.
- Tail frames are accepted only by Kling (`image_tail`) and Seedance (`role: last_frame`).
- An audio track is rendered only by Zhipu CogVideoX 3 (`with_audio`).
- Download URLs from vendors expire; this plugin downloads the bytes immediately and keeps no remote URL.
- Provider model lists are enumerable only where the vendor publishes one (OpenAI-shaped `/models`, and Google `:listModels`). Elsewhere the dropdown offers the documented ids plus anything you pin by hand.
- A model list is cached on disk and only replaced by a non-empty live answer, so one failed fetch never empties the picker.
- Generation polls for minutes; cancelling the tool call stops the polling at once.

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
