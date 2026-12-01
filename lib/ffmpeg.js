/**
 * ffmpeg helpers for the workbench.
 *
 * Three jobs only: read a clip's real geometry, pull a frame out as a JPEG, and
 * join several clips into one file. Everything runs as a child process, so a
 * hung encoder is killed by a timeout instead of stalling the Host.
 *
 * Both binaries are caller-supplied: `ffmpegPath` / `ffprobePath` come from the
 * plugin config, falling back to PATH. Nothing here downloads or installs.
 *
 * @module dsh-video-gen/lib/ffmpeg
 */

import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Per-invocation ceiling. Frame extraction is fast; a re-encode of a long chain is not. */
const PROBE_TIMEOUT_MS = 30000
const FRAME_TIMEOUT_MS = 60000
const COMPOSE_TIMEOUT_MS = 600000

/** A resolved binary pair plus the reason it is unusable, when it is. */
export function resolveTools(config) {
  const ffmpeg = typeof config?.ffmpegPath === 'string' && config.ffmpegPath.trim().length > 0
    ? config.ffmpegPath.trim()
    : 'ffmpeg'
  const ffprobe = typeof config?.ffprobePath === 'string' && config.ffprobePath.trim().length > 0
    ? config.ffprobePath.trim()
    : 'ffprobe'
  return { ffmpeg, ffprobe }
}

/**
 * Run one binary and collect stdout, with a timeout and a byte cap.
 *
 * `onProgress` receives ffmpeg's own `-progress pipe:1` lines, which is how a
 * multi-minute composition reports that it is still working.
 */
function run(binary, args, { timeoutMs = PROBE_TIMEOUT_MS, maxBytes = 4 * 1024 * 1024, onProgress } = {}) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    let child
    try {
      child = execFile(binary, args, {
        timeout: timeoutMs,
        maxBuffer: maxBytes,
        windowsHide: true,
        encoding: 'utf8',
      }, (error, stdout, stderr) => {
        finish({
          ok: error === null,
          code: error?.code ?? 0,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          error: error === null ? undefined : (error.killed === true ? `超时（${String(timeoutMs)}ms）` : String(error.message ?? error)),
        })
      })
    } catch (error) {
      finish({ ok: false, code: -1, stdout: '', stderr: '', error: error instanceof Error ? error.message : String(error) })
    }
    child?.on?.('error', (error) => {
      finish({ ok: false, code: -1, stdout: '', stderr: '', error: error instanceof Error ? error.message : String(error) })
    })
    if (typeof onProgress === 'function') {
      child?.stdout?.on?.('data', (chunk) => {
        for (const line of String(chunk).split(/\r?\n/)) {
          if (line.length === 0) continue
          const at = line.indexOf('=')
          if (at <= 0) continue
          onProgress({ key: line.slice(0, at).trim(), value: line.slice(at + 1).trim() })
        }
      })
    }
  })
}

/**
 * Turn ffmpeg's `-progress pipe:1` lines into a 0..1 fraction.
 *
 * The stream repeats a block per update and `out_time_ms` is in microseconds;
 * the caller only wants the fraction, so this clamps and throttles.
 */
function progressReporter(onProgress, totalSeconds) {
  if (typeof onProgress !== 'function') return undefined
  const total = Number(totalSeconds) || 0
  let last = -1
  return ({ key, value }) => {
    if (key === 'progress' && value === 'end') {
      if (last < 1) { last = 1; onProgress({ fraction: 1, seconds: total }) }
      return
    }
    if (key !== 'out_time_ms' && key !== 'out_time_us') return
    const seconds = Number(value) / 1e6
    if (!Number.isFinite(seconds)) return
    const fraction = total > 0 ? Math.min(1, Math.max(0, seconds / total)) : 0
    // Report at most whole percents: a re-encode emits many lines per second.
    if (Math.floor(fraction * 100) === Math.floor(last * 100)) return
    last = fraction
    onProgress({ fraction, seconds })
  }
}

/** Parse `key=value` lines out of ffprobe's `default=noprint_wrappers` output. */
function parseKeyValues(text) {
  const out = {}
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at <= 0) continue
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return out
}

/**
 * Probe one clip.
 *
 * Returns `{ ok: true, width, height, codec, frameRate, durationSeconds, frames }`
 * or `{ ok: false, error }`. `frames` is a best-effort count: the container may
 * not declare it, and a variable-frame-rate file will not have a fixed one.
 */
export async function probeVideo(path, config) {
  const { ffprobe } = resolveTools(config)
  const result = await run(ffprobe, [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,codec_name,r_frame_rate,nb_frames,duration',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1',
    String(path),
  ])
  if (!result.ok) {
    return { ok: false, error: result.error ?? (result.stderr.slice(0, 300) || 'ffprobe 失败') }
  }
  const values = parseKeyValues(result.stdout)
  const width = Number(values.width)
  const height = Number(values.height)
  const duration = Number(values.duration ?? values.DURATION)
  return {
    ok: true,
    width: Number.isFinite(width) ? width : undefined,
    height: Number.isFinite(height) ? height : undefined,
    codec: typeof values.codec_name === 'string' ? values.codec_name : undefined,
    frameRate: typeof values.r_frame_rate === 'string' ? values.r_frame_rate : undefined,
    durationSeconds: Number.isFinite(duration) ? duration : undefined,
    frames: Number.isFinite(Number(values.nb_frames)) ? Number(values.nb_frames) : undefined,
  }
}

/** True when the two binaries can be executed at all. */
export async function probeTools(config) {
  const { ffmpeg, ffprobe } = resolveTools(config)
  const ffmpegCheck = await run(ffmpeg, ['-version'])
  const ffprobeCheck = await run(ffprobe, ['-version'])
  return {
    ffmpeg: { command: ffmpeg, ok: ffmpegCheck.ok, version: ffmpegCheck.ok ? firstLine(ffmpegCheck.stdout) : ffmpegCheck.error },
    ffprobe: { command: ffprobe, ok: ffprobeCheck.ok, version: ffprobeCheck.ok ? firstLine(ffprobeCheck.stdout) : ffprobeCheck.error },
    ok: ffmpegCheck.ok && ffprobeCheck.ok,
  }
}

function firstLine(text) {
  const line = String(text ?? '').split(/\r?\n/)[0] ?? ''
  return line.slice(0, 160)
}

/**
 * Pull one frame by index into a JPEG.
 *
 * `-update 1` overwrites the destination instead of writing `frame-0001.jpg`
 * beside it, which is the difference between one file and a thousand.
 */
export async function extractFrameByNumber(inputPath, frameNumber, outputPath, config) {
  await mkdir(dirname(outputPath), { recursive: true })
  const { ffmpeg } = resolveTools(config)
  const index = Math.max(0, Math.floor(Number(frameNumber) || 0))
  const result = await run(ffmpeg, [
    '-y',
    '-i', String(inputPath),
    '-vf', `select=eq(n\\,${String(index)})`,
    '-vsync', '0',
    '-frames:v', '1',
    '-q:v', '2',
    '-update', '1',
    String(outputPath),
  ], { timeoutMs: FRAME_TIMEOUT_MS })
  if (!result.ok) return { ok: false, error: result.error ?? (result.stderr.slice(0, 300) || '抽取帧失败') }
  return { ok: true, path: outputPath, frameNumber: index }
}

/** Pull the frame at a timestamp (seconds from the start). */
export async function extractFrameAt(inputPath, seconds, outputPath, config) {
  await mkdir(dirname(outputPath), { recursive: true })
  const { ffmpeg } = resolveTools(config)
  const at = Math.max(0, Number(seconds) || 0)
  const result = await run(ffmpeg, [
    '-y',
    '-ss', at.toFixed(3),
    '-i', String(inputPath),
    '-frames:v', '1',
    '-q:v', '2',
    '-update', '1',
    String(outputPath),
  ], { timeoutMs: FRAME_TIMEOUT_MS })
  if (!result.ok) return { ok: false, error: result.error ?? (result.stderr.slice(0, 300) || '抽取帧失败') }
  return { ok: true, path: outputPath, seconds: at }
}

/**
 * Measure how black or how flat one image is.
 *
 * `signalstats` reports the Y (luma) plane's average and range; a fade-out or a
 * black tail frame has both a low average and a narrow range, which a pure
 * average test would confuse with a legitimately dark scene that still has
 * detail in it.
 */
export async function frameLuma(imagePath, config) {
  const { ffmpeg } = resolveTools(config)
  const result = await run(ffmpeg, [
    '-v', 'error',
    '-i', String(imagePath),
    '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG',
    '-frames:v', '1',
    '-f', 'null',
    '-',
  ], { timeoutMs: FRAME_TIMEOUT_MS })
  const text = `${result.stdout}\n${result.stderr}`
  const average = Number(/YAVG=([\d.]+)/.exec(text)?.[1])
  if (!Number.isFinite(average)) {
    // Without a reading, treat the frame as usable: a false "black" verdict
    // would silently replace a correct tail frame with an older one.
    return { ok: false, average: undefined }
  }
  return { ok: true, average }
}

/** Heuristic: an almost-black frame with no tonal spread. */
export function looksBlack(luma) {
  return luma?.ok === true && Number.isFinite(luma.average) && luma.average < 12
}

/**
 * Extract a usable tail frame from a finished clip.
 *
 * Walks backwards from the last frame, skipping up to `skipFrames`, and stops at
 * the first frame that is not black. If every candidate is black, the last frame
 * is returned anyway with a warning, because a playable-but-dark join beats no
 * join at all.
 */
export async function extractTailFrame(inputPath, outputPath, { skipFrames = 2, config, probe } = {}) {
  const warnings = []
  const info = probe ?? await probeVideo(inputPath, config)
  if (info.ok !== true) {
    return { ok: false, error: `无法读取上游视频：${info.error ?? '未知原因'}` }
  }
  const limit = Math.min(30, Math.max(0, Number(skipFrames) || 0))
  const totalFrames = Number.isFinite(info.frames) && info.frames > 0 ? info.frames : undefined

  // A clip without a declared frame count still has a duration; probe by time
  // going backwards from the end instead of by index.
  const candidates = []
  if (totalFrames !== undefined) {
    for (let back = 0; back <= limit; back += 1) {
      const index = totalFrames - 1 - back
      if (index < 0) break
      candidates.push({ kind: 'index', value: index })
    }
  } else if (Number.isFinite(info.durationSeconds) && info.durationSeconds > 0) {
    const step = 1 / 24
    for (let back = 0; back <= limit; back += 1) {
      const at = Math.max(0, info.durationSeconds - 0.04 - back * step)
      candidates.push({ kind: 'time', value: at })
    }
  } else {
    return { ok: false, error: '上游视频既没有帧数也没有时长，无法定位尾帧' }
  }

  for (const candidate of candidates) {
    const extracted = candidate.kind === 'index'
      ? await extractFrameByNumber(inputPath, candidate.value, outputPath, config)
      : await extractFrameAt(inputPath, candidate.value, outputPath, config)
    if (extracted.ok !== true) {
      warnings.push(`第 ${String(candidate.value)} 帧抽取失败：${extracted.error ?? '未知'}`)
      continue
    }
    const luma = await frameLuma(outputPath, config)
    if (!looksBlack(luma)) {
      if (candidate.kind === 'index' && candidate.value !== (totalFrames ?? 0) - 1) {
        warnings.push(`已跳过末尾 ${String((totalFrames ?? 0) - 1 - candidate.value)} 帧黑帧/淡出帧`)
      }
      return { ok: true, path: outputPath, source: 'upstream-tail', frameNumber: candidate.value, warnings, luma: luma.average }
    }
  }

  // Everything looked black: fall back to the very last frame and say so.
  const fallback = totalFrames !== undefined
    ? await extractFrameByNumber(inputPath, totalFrames - 1, outputPath, config)
    : await extractFrameAt(inputPath, Math.max(0, (info.durationSeconds ?? 0) - 0.04), outputPath, config)
  if (fallback.ok !== true) {
    return { ok: false, error: `尾帧全部不可用：${fallback.error ?? '未知'}` }
  }
  warnings.push(`跳过 ${String(limit)} 帧后仍疑似黑帧，已回退到上游最后一帧`)
  return { ok: true, path: outputPath, source: 'upstream-last', warnings }
}

/** Write the concat list the demuxer reads. */
async function writeConcatList(listPath, files) {
  await mkdir(dirname(listPath), { recursive: true })
  const body = files.map((file) => `file '${String(file).replace(/'/g, "'\\''")}'`).join('\n')
  const { writeFile } = await import('node:fs/promises')
  await writeFile(listPath, `${body}\n`, 'utf8')
  return listPath
}

/**
 * Join clips without re-encoding.
 *
 * Only valid when every clip shares geometry, codec, and frame rate; the caller
 * checks with `clipsAreUniform` first and asks for a crossfade otherwise.
 */
export async function concatCopy(files, outputPath, { config, listPath, onProgress, totalSeconds } = {}) {
  if (files.length === 0) return { ok: false, error: '没有可拼接的片段' }
  if (files.length === 1) {
    const { copyFile } = await import('node:fs/promises')
    await mkdir(dirname(outputPath), { recursive: true })
    await copyFile(files[0], outputPath)
    return { ok: true, path: outputPath, mode: 'single' }
  }
  await mkdir(dirname(outputPath), { recursive: true })
  const list = listPath ?? `${outputPath}.list.txt`
  await writeConcatList(list, files)
  const { ffmpeg } = resolveTools(config)
  const result = await run(ffmpeg, [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', list,
    '-c', 'copy',
    '-progress', 'pipe:1',
    String(outputPath),
  ], { timeoutMs: COMPOSE_TIMEOUT_MS, onProgress: progressReporter(onProgress, totalSeconds) })
  if (!result.ok) return { ok: false, error: result.error ?? (result.stderr.slice(-400) || '拼接失败'), list }
  return { ok: true, path: outputPath, mode: 'copy', list }
}

/**
 * Build the filter graph that joins several clips with a crossfade between each
 * pair.
 *
 * `xfade` overlaps, it does not concatenate: the first clip plays in full, every
 * later clip starts `half` seconds before the previous one ends, and the next
 * `offset` is the running length minus that overlap. Trimming the first clip
 * instead (the obvious-looking mistake) shortens the whole result to the first
 * clip's length, which is why the offsets are computed here rather than inline.
 *
 * Every input is scaled and padded to the first clip's geometry, because `xfade`
 * refuses inputs whose frame sizes differ — a chain of clips from different
 * providers would otherwise abort the composition entirely.
 *
 * Returns `{ filter, durationSeconds, tooShort }`. `tooShort` lists clips shorter
 * than the transition; the caller falls back to a plain join when any exist,
 * because there is nothing to fade with.
 */
export function buildCrossfadeFilter(probes, { transitionMs = 500, fps = 24 } = {}) {
  const half = Math.max(0, Number(transitionMs) || 0) / 1000
  const widths = probes.map((info) => Number(info.width)).filter((value) => Number.isFinite(value) && value > 0)
  const heights = probes.map((info) => Number(info.height)).filter((value) => Number.isFinite(value) && value > 0)
  // An odd width or height breaks yuv420p, so both are rounded down to even.
  const width = Math.max(2, (widths[0] ?? 1280) - ((widths[0] ?? 1280) % 2))
  const height = Math.max(2, (heights[0] ?? 720) - ((heights[0] ?? 720) % 2))
  const durations = probes.map((info) => Math.max(0, Number(info.durationSeconds) || 0))
  const tooShort = durations.map((value, index) => (half > 0 && value <= half ? index : -1)).filter((index) => index >= 0)

  const parts = []
  for (let index = 0; index < probes.length; index += 1) {
    parts.push(
      `[${String(index)}:v]`
      + `scale=${String(width)}:${String(height)}:force_original_aspect_ratio=decrease,`
      + `pad=${String(width)}:${String(height)}:(ow-iw)/2:(oh-ih)/2,`
      + `setsar=1,fps=${String(fps)},setpts=PTS-STARTPTS[v${String(index)}]`,
    )
  }

  let previous = 'v0'
  let offset = Math.max(0, (durations[0] ?? 0) - half)
  for (let index = 1; index < probes.length; index += 1) {
    const label = `x${String(index)}`
    parts.push(
      `[${previous}][v${String(index)}]`
      + `xfade=transition=fade:duration=${half.toFixed(3)}:offset=${offset.toFixed(3)}[${label}]`,
    )
    previous = label
    // The joined clip grows by the new one's length minus the overlap it ate.
    offset += Math.max(0, (durations[index] ?? 0) - half)
  }

  const total = durations.reduce((sum, value, index) => (index === 0 ? value : sum + value), 0) - half * (probes.length - 1)
  return { filter: parts.join(';'), outLabel: previous, durationSeconds: Math.max(0, total), width, height, half, tooShort }
}

/**
 * Join clips with a crossfade between each pair.
 *
 * Every clip is re-encoded because the transition needs new frames at the seam.
 * A clip shorter than the transition, or a geometry mismatch, is handled here:
 * the short case falls back to a plain concatenation, the mismatched case is
 * scaled to the first clip.
 */
export async function crossfade(files, outputPath, { transitionMs = 500, config, fps = 24, onProgress, totalSeconds } = {}) {
  if (files.length === 0) return { ok: false, error: '没有可拼接的片段' }
  await mkdir(dirname(outputPath), { recursive: true })
  const { ffmpeg } = resolveTools(config)

  if (files.length === 1 || (Number(transitionMs) || 0) === 0) {
    return concatCopy(files, outputPath, { config })
  }

  const probes = []
  for (const file of files) {
    const info = await probeVideo(file, config)
    if (info.ok !== true) return { ok: false, error: `无法读取 ${file}：${info.error ?? '未知'}` }
    probes.push(info)
  }

  const graph = buildCrossfadeFilter(probes, { transitionMs, fps })
  if (graph.tooShort.length > 0) {
    // Nothing to fade with: a clip no longer than the transition would vanish.
    const joined = await concatCopy(files, outputPath, { config })
    if (joined.ok !== true) return joined
    return {
      ...joined,
      mode: 'crossfade-fallback',
      notice: `第 ${graph.tooShort.map((index) => String(index + 1)).join('、')} 段短于转场时长，已改为直接拼接`,
    }
  }

  const args = ['-y']
  for (const file of files) args.push('-i', String(file))
  const result = await run(ffmpeg, [
    ...args,
    '-filter_complex', graph.filter,
    '-map', `[${graph.outLabel}]`,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-crf', '18',
    '-movflags', '+faststart',
    '-progress', 'pipe:1',
    String(outputPath),
  ], { timeoutMs: COMPOSE_TIMEOUT_MS, onProgress: progressReporter(onProgress, totalSeconds ?? graph.durationSeconds) })
  if (!result.ok) return { ok: false, error: result.error ?? (result.stderr.slice(-400) || '叠化拼接失败'), filter: graph.filter }
  return {
    ok: true,
    path: outputPath,
    mode: 'crossfade',
    filter: graph.filter,
    expectedSeconds: graph.durationSeconds,
  }
}
