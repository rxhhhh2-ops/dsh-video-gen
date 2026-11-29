/**
 * Durable storage for workbench documents and derived artefacts.
 *
 * One JSON file per workflow under the harness home, written with a temporary
 * file and a rename so a crash never leaves a half-written document. The gallery
 * index keeps its own file, so a workbench save never contends with a clip
 * record.
 *
 * @module dsh-video-gen/lib/workbench-store
 */

import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeWorkflow, newId } from './workbench.js'
import { stateDir } from './state.js'

/** Directory holding one document per workflow. */
export function workbenchDir() {
  return join(stateDir(), 'workbenches')
}

/** Directory holding extracted tail frames and composed exports. */
export function tailsDir() {
  return join(stateDir(), 'tails')
}

/** Directory holding rendered composite videos. */
export function exportsDir() {
  return join(stateDir(), 'exports')
}

/** Absolute path of one workflow document. */
export function documentPath(workflowId) {
  return join(workbenchDir(), `${workflowId}.json`)
}

/** Refuse an id that could escape the directory. */
function assertId(workflowId) {
  const text = String(workflowId ?? '')
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(text)) {
    throw new Error(`invalid workflow id "${text}"`)
  }
  return text
}

/** Write one document atomically. */
async function writeDocument(workflow) {
  const dir = workbenchDir()
  await mkdir(dir, { recursive: true })
  const path = documentPath(assertId(workflow.id))
  const body = JSON.stringify(workflow, null, 2)
  const staging = `${path}.${String(process.pid)}.${Date.now()}.tmp`
  await writeFile(staging, body, 'utf8')
  await rename(staging, path)
  return workflow
}

/** Read one workflow, or undefined when it does not exist. */
export async function readWorkflow(workflowId) {
  const path = documentPath(assertId(workflowId))
  try {
    const text = await readFile(path, 'utf8')
    return normalizeWorkflow(JSON.parse(text))
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined
    if (error instanceof SyntaxError) {
      // Keep the broken document for inspection instead of overwriting it.
      const quarantine = `${path}.corrupt-${Date.now()}`
      await rename(path, quarantine).catch(() => {})
      throw new Error(`工作流文件损坏，已改名保留：${quarantine}`)
    }
    throw error
  }
}

/** Save one workflow, returning the normalized document that was written. */
export async function saveWorkflow(workflow) {
  const normalized = normalizeWorkflow(workflow)
  normalized.updatedAt = new Date().toISOString()
  await writeDocument(normalized)
  return normalized
}

/** Every workflow, newest first, as a compact index row. */
export async function listWorkflows() {
  const dir = workbenchDir()
  let names = []
  try {
    names = await readdir(dir)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const rows = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const id = name.slice(0, -'.json'.length)
    try {
      const workflow = await readWorkflow(id)
      if (workflow === undefined) continue
      rows.push({
        id: workflow.id,
        name: workflow.name,
        nodeCount: workflow.nodes.length,
        chainCount: workflow.nodes.filter((node) => workflow.edges.every((edge) => edge.to !== node.id)).length,
        updatedAt: workflow.updatedAt,
        createdAt: workflow.createdAt,
      })
    } catch {
      rows.push({ id, name: `${id}（无法读取）`, nodeCount: 0, chainCount: 0, updatedAt: '', createdAt: '', broken: true })
    }
  }
  rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  return rows
}

/** Create a workflow and persist it. */
export async function createWorkflow(workflow) {
  const document = { ...workflow, id: workflow.id ?? newId('wf') }
  return saveWorkflow(document)
}

/** Delete one workflow document. */
export async function deleteWorkflow(workflowId) {
  const path = documentPath(assertId(workflowId))
  try {
    await stat(path)
  } catch {
    return false
  }
  await rm(path, { force: true })
  return true
}

// ---------------------------------------------------------------------------
// Tail frames
// ---------------------------------------------------------------------------

/** Stable path for one run's extracted tail frame. */
export function tailPathOf(nodeId, runId) {
  return join(tailsDir(), `${assertId(nodeId)}-${assertId(runId)}.jpg`)
}

/** Ensure the tail directory exists and return it. */
export async function ensureTailsDir() {
  const dir = tailsDir()
  await mkdir(dir, { recursive: true })
  return dir
}

/** Ensure the export directory exists and return it. */
export async function ensureExportsDir() {
  const dir = exportsDir()
  await mkdir(dir, { recursive: true })
  return dir
}

/**
 * Drop the oldest tail frames once the cache grows past its budget.
 *
 * Best effort: a maintenance failure never fails the generation that triggered
 * it, so the caller ignores the returned error and keeps the new frame.
 */
export async function pruneTails({ maxFiles = 500, maxBytes = 200 * 1024 * 1024 } = {}) {
  const dir = tailsDir()
  let names = []
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.jpg'))
  } catch (error) {
    if (error?.code === 'ENOENT') return { removed: 0, files: 0, bytes: 0 }
    throw error
  }
  const entries = []
  let totalBytes = 0
  for (const name of names) {
    const path = join(dir, name)
    try {
      const info = await stat(path)
      entries.push({ path, mtime: info.mtimeMs, bytes: info.size })
      totalBytes += info.size
    } catch {
      // A frame removed by a concurrent prune is simply gone.
    }
  }
  let files = entries.length
  let removed = 0
  if (files <= maxFiles && totalBytes <= maxBytes) return { removed, files, bytes: totalBytes }
  entries.sort((a, b) => a.mtime - b.mtime)
  for (const entry of entries) {
    if (files <= maxFiles && totalBytes <= maxBytes) break
    await rm(entry.path, { force: true }).catch(() => {})
    files -= 1
    totalBytes -= entry.bytes
    removed += 1
  }
  return { removed, files, bytes: Math.max(0, totalBytes) }
}

/**
 * Remove the tail frames belonging to one run.
 *
 * Called when a node is regenerated or deleted, so the cache does not keep
 * frames nothing will read.
 */
export async function forgetTail(nodeId, runId) {
  await rm(tailPathOf(nodeId, runId), { force: true }).catch(() => {})
}

/** Path of one composed export. */
export function exportPathOf(workflowId, suffix = 'full') {
  return join(exportsDir(), `${assertId(workflowId)}-${suffix}.mp4`)
}
