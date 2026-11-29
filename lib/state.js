/**
 * Local state for dsh-video-gen: the clip gallery index, the provider settings
 * snapshot, and the cached model lists.
 *
 * All three live in one JSON document under the harness home, so a gallery
 * survives a restart, the settings page reads the same merged values the tools
 * use, and a model list fetched once stays selectable after a reload.
 * Nothing here is a secret: API keys stay in the DSH credential store and only
 * their reference names appear in this file.
 *
 * @module dsh-video-gen/lib/state
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Directory this plugin owns under the harness home. */
export function stateDir() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim().length > 0
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return join(home, 'video-gen')
}

/** Absolute path of the index document. */
export function statePath() {
  return join(stateDir(), 'state.json')
}

/** One provider's cached model list, normalized; a malformed entry reads as absent. */
function normalizeModelCache(raw) {
  const out = {}
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out
  for (const [provider, entry] of Object.entries(raw)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const models = Array.isArray(entry.models)
      ? entry.models.filter((model) => typeof model === 'string' && model.trim().length > 0).map((model) => model.trim())
      : []
    if (models.length === 0) continue
    out[provider] = {
      models,
      fetchedAt: typeof entry.fetchedAt === 'string' ? entry.fetchedAt : new Date(0).toISOString(),
      ...typeof entry.source === 'string' ? { source: entry.source } : {},
    }
  }
  return out
}

/** Read the index, or an empty document when none exists yet. */
export async function readState() {
  try {
    const text = await readFile(statePath(), 'utf8')
    const parsed = JSON.parse(text)
    const clips = Array.isArray(parsed?.clips) ? parsed.clips.filter((clip) => typeof clip === 'object' && clip !== null) : []
    const settings = typeof parsed?.settings === 'object' && parsed.settings !== null && !Array.isArray(parsed.settings) ? parsed.settings : {}
    return { clips, settings, models: normalizeModelCache(parsed?.models) }
  } catch (error) {
    if (error?.code === 'ENOENT') return { clips: [], settings: {}, models: {} }
    if (error instanceof SyntaxError) return { clips: [], settings: {}, models: {} }
    throw error
  }
}

/**
 * The state document's operations, grouped for a caller that injects one
 * store rather than individual functions.
 */
export const store = {
  readState,
  writeState,
  recordClip,
  removeClip,
  saveSettings,
  mergeSettings,
  clipKeyOf,
  saveModelList,
  readModelList,
  readModelCache,
  clearModelList,
}

/** Write the index atomically so a crash never leaves a half-written document. */
export async function writeState(state) {
  const path = statePath()
  await mkdir(dirname(path), { recursive: true })
  const body = JSON.stringify({
    version: 1,
    clips: state.clips ?? [],
    settings: state.settings ?? {},
    models: state.models ?? {},
  }, null, 2)
  const staging = `${path}.${String(process.pid)}.tmp`
  await writeFile(staging, body, 'utf8')
  await rename(staging, path)
}

/** Stable identity for one clip, used by the gallery UI and the delete route. */
export function clipKeyOf(clip) {
  return typeof clip.attachmentId === 'string' && clip.attachmentId.length > 0
    ? clip.attachmentId
    : `${String(clip.name ?? 'clip')}#${String(clip.createdAt ?? '')}`
}

/** Prepend one finished clip and keep the newest entries. */
export async function recordClip(clip, limit = 400) {
  const state = await readState()
  const key = clipKeyOf(clip)
  const clips = state.clips.filter((entry) => clipKeyOf(entry) !== key)
  clips.unshift({ ...clip, key })
  const trimmed = clips.slice(0, limit)
  await writeState({ ...state, clips: trimmed })
  return { key, clips: trimmed }
}

/** Drop one clip from the index; returns the removed entry, if any. */
export async function removeClip(key) {
  const state = await readState()
  const found = state.clips.find((entry) => clipKeyOf(entry) === key)
  if (found === undefined) return undefined
  await writeState({ ...state, clips: state.clips.filter((entry) => clipKeyOf(entry) !== key) })
  return found
}

/** Remember the settings page's last saved values so tools can read them without a reload. */
export async function saveSettings(settings) {
  const state = await readState()
  await writeState({ ...state, settings })
  return settings
}

/** Merge saved settings under the patch config, so an edited value wins. */
export function mergeSettings(patchConfig, saved) {
  const merged = { ...patchConfig }
  for (const [key, value] of Object.entries(saved ?? {})) {
    if (value === undefined || value === null) continue
    merged[key] = value
  }
  return merged
}

/**
 * Remember one provider's model list so the picker stays populated without a
 * network round trip. A list with no usable ids clears the entry instead.
 */
export async function saveModelList(provider, models, { source = 'live' } = {}) {
  const state = await readState()
  const normalized = Array.isArray(models)
    ? [...new Set(models.filter((model) => typeof model === 'string' && model.trim().length > 0).map((model) => model.trim()))]
    : []
  const cache = { ...state.models }
  if (normalized.length === 0) delete cache[provider]
  else cache[provider] = { models: normalized, fetchedAt: new Date().toISOString(), source }
  await writeState({ ...state, models: cache })
  return cache[provider]
}

/** One provider's cached model list, or undefined when none was ever fetched. */
export async function readModelList(provider) {
  const state = await readState()
  return state.models[provider]
}

/** Every cached model list, keyed by provider. */
export async function readModelCache() {
  const state = await readState()
  return state.models
}

/** Forget one provider's cached list, so the next read fetches again. */
export async function clearModelList(provider) {
  const state = await readState()
  if (state.models[provider] === undefined) return false
  const cache = { ...state.models }
  delete cache[provider]
  await writeState({ ...state, models: cache })
  return true
}
