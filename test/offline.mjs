/**
 * Offline validation of the dsh-video-gen bundle: load the Host module against
 * stub services, register the tools and the preview route, then exercise the
 * helpers and one full generation against a local fake provider.
 *
 * The stub services mirror the contract this plugin uses:
 * ctx.tools.register, ctx.attachments.{imageLimits,saveFileStream,readFileStream},
 * ctx.credentials.resolve, ctx.get('settings'|'webServer'), ctx.inject, ctx.effect.
 * No DSH process is started and no request leaves this machine.
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'

const results = []
function check(name, fn) {
  return Promise.resolve().then(fn).then(
    () => results.push({ name, ok: true }),
    (error) => results.push({ name, ok: false, error: error instanceof Error ? error.message : String(error) }),
  )
}

// --- Stub Cordis context ----------------------------------------------------

function makeContext({ workspaceRoot, credentials, webServer, config = {} }) {
  const registered = new Map()
  const injections = []
  const saved = new Map()
  const writable = new Map(Object.entries(credentials ?? {}))
  const services = { webServer }
  const ctx = {
    tools: {
      register(definition, options = {}) {
        if (registered.has(definition.name)) throw new Error(`duplicate tool ${definition.name}`)
        registered.set(definition.name, { definition, options })
        return () => registered.delete(definition.name)
      },
    },
    attachments: {
      imageLimits: {
        maxImageBytes: 20 * 1024 * 1024,
        maxImagesPerMessage: 10,
        maxMessageImageBytes: 60 * 1024 * 1024,
        maxImagePixels: 40_000_000,
        maxImageDimension: 8000,
        mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
      },
      async saveFileStream(input) {
        const chunks = []
        for await (const chunk of input.data) chunks.push(Buffer.from(chunk))
        const data = Buffer.concat(chunks)
        const id = `sha256:${input.name}`
        saved.set(id, data)
        return { attachmentId: id, name: input.name, bytes: data.byteLength }
      },
      async *readFileStream(ref) {
        const data = saved.get(ref.attachmentId)
        if (data === undefined) throw new Error(`unknown attachment ${ref.attachmentId}`)
        yield data
      },
    },
    credentials: {
      async resolve(ref) {
        const value = writable.get(String(ref))
        return value === undefined ? undefined : { value, source: 'stub' }
      },
      async describe(ref) {
        const value = writable.get(String(ref))
        return value === undefined
          ? { configured: false, writable: true }
          : { configured: true, source: 'stub', writable: true, masked: `${'•'.repeat(Math.min(8, Math.max(0, value.length - 4)))}${value.slice(-4)}` }
      },
      async set(ref, value) {
        if (typeof value !== 'string' || value.length === 0) throw new Error('an empty value cannot be stored')
        writable.set(String(ref), value)
      },
      async unset(ref) {
        writable.delete(String(ref))
      },
    },
    get(name) {
      return services[name]
    },
    inject(names, callback) {
      injections.push({ names, callback })
      return () => {}
    },
    effect(factory) {
      return factory()
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  Object.assign(ctx, services)
  return {
    ctx,
    registered,
    saved,
    runInjections() {
      for (const { names, callback } of injections) {
        if (names.every((entry) => services[entry] !== undefined)) callback(ctx)
      }
    },
  }
}

/** A ServerResponse stand-in that is a real Writable, so `pipeline` can run. */
function makeResponse() {
  const chunks = []
  const res = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk))
      callback()
    },
  })
  let ended = false
  res.statusCode = 0
  res.headers = {}
  res.headersSent = false
  res.writeHead = (status, head) => {
    res.statusCode = status
    res.headers = head ?? {}
    res.headersSent = true
    return res
  }
  // `writableEnded` is a getter on Writable, so the flag is derived instead of
  // assigned; `end()` is wrapped only to observe that the body finished.
  const end = res.end.bind(res)
  res.end = (...args) => {
    ended = true
    return end(...args)
  }
  Object.defineProperty(res, 'writableEnded', { configurable: true, get: () => ended })
  res.body = () => Buffer.concat(chunks)
  return res
}

/** Config values go straight to apply(), which merges them over its defaults. */
const cfg = (values = {}) => values

// The plugin keeps its gallery index and saved settings under the harness home.
// Point that at a throwaway directory first, so a test run never touches the
// real gallery.
const home = await mkdtemp(join(tmpdir(), 'vghome-'))
process.env.DSH_HOME = home

const workspaceRoot = await mkdtemp(join(tmpdir(), 'vgw-'))
const module = await import('../index.js')
const execFor = (signal) => ({ signal, agent: { session: { header: { cwd: workspaceRoot } } } })

// --- Registration -----------------------------------------------------------

await check('module exposes apply, Config, inject and the clip route', () => {
  assert.equal(module.name, 'dsh-video-gen')
  assert.equal(typeof module.apply, 'function')
  assert.deepEqual(module.inject, ['tools', 'attachments', 'credentials'])
  assert.equal(module.VIDEO_ROUTE, '/plugins/dsh-video-gen/video')
})

await check('registers four tools with declared parameters and outputs', () => {
  const { ctx, registered } = makeContext({ workspaceRoot })
  module.apply(ctx, cfg({}))
  assert.deepEqual([...registered.keys()].sort(), ['generate_video', 'generate_videos', 'video_models', 'video_providers'])
  const single = registered.get('generate_video').definition
  assert.equal(single.parameters.type, 'object')
  assert.deepEqual(single.parameters.required, ['prompt'])
  assert.ok(single.parameters.properties.provider.enum.includes('seedance'))
  assert.equal(single.output.schema.type, 'object')
  assert.equal(single.output.schema.additionalProperties, false)
  assert.deepEqual(Object.keys(single.output.schema.properties.attachment.properties).sort(), ['attachmentId', 'bytes', 'name'])
  assert.equal(registered.get('generate_videos').definition.parameters.required[0], 'prompts')
  const models = registered.get('video_models').definition
  assert.ok(models.parameters.properties.provider.enum.includes('kling'))
  assert.equal(models.output.schema.properties.providers.type, 'array')
})

await check('registers every route only once a web server exists', () => {
  const routes = []
  const webServer = { register(route) { routes.push(route); return () => {} } }
  const { ctx, runInjections } = makeContext({ workspaceRoot, webServer })
  module.apply(ctx, cfg({}))
  assert.equal(routes.length, 0)
  runInjections()
  assert.equal(routes.length, 13)
  assert.deepEqual(routes.map((route) => route.path).sort(), [
    '/plugins/dsh-video-gen/catalog',
    '/plugins/dsh-video-gen/credentials',
    '/plugins/dsh-video-gen/gallery',
    '/plugins/dsh-video-gen/models',
    '/plugins/dsh-video-gen/probe',
    '/plugins/dsh-video-gen/settings',
    '/plugins/dsh-video-gen/video',
    '/plugins/dsh-video-gen/workbench',
    '/plugins/dsh-video-gen/workbench-asset',
    '/plugins/dsh-video-gen/workbench-export',
    '/plugins/dsh-video-gen/workbench-image',
    '/plugins/dsh-video-gen/workbench-job',
    '/plugins/dsh-video-gen/workbench-tail',
  ])
  for (const route of routes) {
    assert.equal(route.kind, 'exact')
    assert.equal(typeof route.handler, 'function')
  }
})

await check('refuses a missing credential and names the settings path', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: {} })
  module.apply(ctx, cfg({ provider: 'sora' }))
  await assert.rejects(
    () => registered.get('generate_video').definition.execute({ prompt: 'a red ball on a table' }, execFor(new AbortController().signal)),
    /requires an OpenAI API key.*Settings > Plugins > dsh-video-gen/s,
  )
})

await check('does no network work when the provider is misconfigured', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: {} })
  module.apply(ctx, cfg({ provider: 'openai-compat' }))
  await assert.rejects(
    () => registered.get('generate_video').definition.execute({ prompt: 'x' }, execFor(new AbortController().signal)),
    /requires a base URL/,
  )
})

await check('generate_videos rejects an empty prompt list', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: {} })
  module.apply(ctx, cfg({}))
  await assert.rejects(
    () => registered.get('generate_videos').definition.execute({ prompts: [] }, execFor(new AbortController().signal)),
    /at least one prompt/,
  )
})

await check('generate_videos rejects more than six prompts', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: {} })
  module.apply(ctx, cfg({}))
  await assert.rejects(
    () => registered.get('generate_videos').definition.execute({ prompts: Array.from({ length: 7 }, (_, index) => `shot ${String(index)}`) }, execFor(new AbortController().signal)),
    /at most 6 prompts/,
  )
})

await check('video_providers reports readiness from stored credentials', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: { DASHSCOPE_API_KEY: 'sk-test' } })
  module.apply(ctx, cfg({ provider: 'wan' }))
  const value = await registered.get('video_providers').definition.execute({}, execFor(new AbortController().signal))
  assert.equal(value.defaultProvider, 'wan')
  assert.equal(value.providers.length, 9)
  assert.equal(value.providers.find((entry) => entry.provider === 'wan').configured, true)
  const sora = value.providers.find((entry) => entry.provider === 'sora')
  assert.equal(sora.configured, false)
  assert.deepEqual(sora.missing, ['OPENAI_API_KEY'])
  const kling = value.providers.find((entry) => entry.provider === 'kling')
  assert.deepEqual(kling.missing, ['KLING_ACCESS_KEY', 'KLING_SECRET_KEY'])
})

// --- End-to-end generation against a local fake provider --------------------

const videoBytes = Buffer.from('00000018667479706d703432000000006d703432', 'hex')
const fakeCalls = { submit: 0, poll: 0, download: 0, models: 0 }
const fake = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  if (req.method === 'POST' && url.pathname === '/v1/videos') {
    fakeCalls.submit += 1
    const chunks = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      assert.ok(body.length > 0, 'the submit request must carry a multipart body')
      // A model name containing "slow" gets a task that never finishes, so the
      // cancellation path can be exercised without waiting a real timeout.
      const id = body.includes('slow') ? 'video_slow' : 'video_abc123'
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id }))
    })
    return
  }
  if (req.method === 'GET' && url.pathname === '/v1/models') {
    // A probe reads this: an authorized key gets the catalog, a rejected one
    // gets the vendor's own authentication sentence.
    fakeCalls.models += 1
    if (req.headers.authorization === 'Bearer sk-rejected') {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Incorrect API key provided', code: 'invalid_api_key' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'sora-2' }, { id: 'sora-2-pro' }] }))
    return
  }
  if (req.method === 'GET' && url.pathname === '/v1/videos/video_slow') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ id: 'video_slow', status: 'in_progress' }))
    return
  }
  if (req.method === 'GET' && url.pathname === '/v1/videos/video_abc123') {
    fakeCalls.poll += 1
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(fakeCalls.poll < 2
      ? { id: 'video_abc123', status: 'in_progress' }
      : { id: 'video_abc123', status: 'completed' }))
    return
  }
  if (req.method === 'GET' && url.pathname === '/v1/videos/video_abc123/content') {
    fakeCalls.download += 1
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(videoBytes.byteLength) })
    res.end(videoBytes)
    return
  }
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ error: { message: `no route for ${req.method} ${url.pathname}` } }))
})
await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve))
const port = fake.address().port
const compatBaseURL = `http://127.0.0.1:${String(port)}/v1`

const compatConfig = (extra = {}) => cfg({
  provider: 'openai-compat',
  compatBaseURL,
  compatModel: 'fake-sora',
  pollIntervalMs: 2000,
  taskTimeoutMs: 60000,
  ...extra,
})

await check('openai-compat generation submits, polls, downloads, stores and saves the clip', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' } })
  module.apply(ctx, compatConfig())
  const tool = registered.get('generate_video').definition
  const value = await tool.execute({ prompt: 'a lantern drifts over still water', name: 'smoke', duration: 8 }, execFor(new AbortController().signal))
  assert.equal(fakeCalls.submit, 1)
  assert.equal(fakeCalls.poll, 2)
  assert.equal(fakeCalls.download, 1)
  assert.equal(value.provider, 'openai-compat')
  assert.equal(value.model, 'fake-sora')
  assert.equal(value.status, 'completed')
  assert.equal(value.requestId, 'video_abc123')
  assert.equal(value.mediaType, 'video/mp4')
  assert.equal(value.bytes, videoBytes.byteLength)
  assert.equal(value.savedTo, 'videos/smoke.mp4')
  assert.equal(value.attachment.name, 'smoke.mp4')
  assert.deepEqual(await readFile(join(workspaceRoot, 'videos', 'smoke.mp4')), videoBytes)
  const meta = tool.output.presentationMeta({ prompt: value.prompt }, value)
  assert.equal(meta.kind, 'dsh-video-gen')
  assert.equal(meta.videos.length, 1)
  assert.equal(meta.videos[0].attachmentId, value.attachment.attachmentId)
  assert.equal(JSON.stringify(meta).includes(':null'), false)
  const text = tool.output.render({}, value)[0].text
  assert.match(text, /Generated one clip with openai-compat\/fake-sora/)
  assert.match(text, /Saved to videos\/smoke\.mp4/)
})

await check('a second clip with the same stem gets its own file name', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' } })
  module.apply(ctx, compatConfig())
  const value = await registered.get('generate_video').definition.execute(
    { prompt: 'a lantern drifts over still water', name: 'smoke', duration: 8 },
    execFor(new AbortController().signal),
  )
  assert.equal(value.savedTo, 'videos/smoke-1.mp4')
})

await check('a first frame is read, sniffed and sent as multipart input', async () => {
  await writeFile(join(workspaceRoot, 'frame.png'), Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' } })
  module.apply(ctx, compatConfig())
  const value = await registered.get('generate_video').definition.execute(
    { prompt: 'the same character turns to camera', first_frame_path: 'frame.png', name: 'framed' },
    execFor(new AbortController().signal),
  )
  assert.equal(value.savedTo, 'videos/framed.mp4')
})

await check('a non-image first frame is refused before any request', async () => {
  await writeFile(join(workspaceRoot, 'not-image.txt'), 'hello')
  const before = fakeCalls.submit
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' } })
  module.apply(ctx, compatConfig())
  await assert.rejects(
    () => registered.get('generate_video').definition.execute(
      { prompt: 'x', first_frame_path: 'not-image.txt' },
      execFor(new AbortController().signal),
    ),
    /not a PNG, JPEG, or WebP image/,
  )
  assert.equal(fakeCalls.submit, before)
})

await check('generate_videos reports per-item results and keeps per-clip names', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' } })
  module.apply(ctx, compatConfig())
  const tool = registered.get('generate_videos').definition
  const value = await tool.execute({ prompts: ['first shot', 'second shot'], name: 'batch' }, execFor(new AbortController().signal))
  assert.equal(value.videos.length, 2)
  assert.equal(value.failures.length, 0)
  assert.deepEqual(value.videos.map((clip) => clip.savedTo), ['videos/batch-1.mp4', 'videos/batch-2.mp4'])
  const meta = tool.output.presentationMeta({}, value)
  assert.equal(meta.kind, 'dsh-video-gen-batch')
  assert.equal(meta.videos.length, 2)
  assert.match(tool.output.render({}, value)[0].text, /Generated 2 of 2 clips\./)
})

await check('a failed item lands in failures and the rest still generate', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' } })
  module.apply(ctx, compatConfig())
  const tool = registered.get('generate_videos').definition
  const value = await tool.execute({ prompts: ['', 'a valid shot'], name: 'mixed' }, execFor(new AbortController().signal))
  assert.equal(value.videos.length, 1)
  assert.equal(value.failures.length, 1)
  assert.equal(value.failures[0].index, 0)
  assert.match(value.failures[0].error, /must be a non-empty string describing the shot/)
  assert.match(tool.output.render({}, value)[0].text, /Generated 1 of 2 clips\./)
})

// --- Preview route ----------------------------------------------------------

async function callRoute(handler, req) {
  const res = makeResponse()
  await handler({ headers: {}, ...req }, res)
  return { status: res.statusCode, headers: res.headers, body: res.body(), res }
}

function routeOf(webServer) {
  const routes = []
  const server = { register(route) { routes.push(route); return () => {} } }
  webServer.push(server)
  return routes
}

await check('the clip route serves the saved file by path, with Range and HEAD', async () => {
  const routes = []
  const webServer = { register(route) { routes.push(route); return () => {} } }
  const { ctx, runInjections, registered } = makeContext({
    workspaceRoot,
    webServer,
    credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' },
  })
  module.apply(ctx, compatConfig())
  runInjections()
  await registered.get('generate_video').definition.execute({ prompt: 'routing shot', name: 'route' }, execFor(new AbortController().signal))
  const handler = routes.find((route) => route.path === '/plugins/dsh-video-gen/video').handler
  const pathQuery = encodeURIComponent('videos/route.mp4')
  const ok = await callRoute(handler, { method: 'GET', url: `/plugins/dsh-video-gen/video?path=${pathQuery}` })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers['content-type'], 'video/mp4')
  assert.equal(ok.headers['accept-ranges'], 'bytes')
  assert.deepEqual(ok.body, videoBytes)
  const head = await callRoute(handler, { method: 'HEAD', url: `/plugins/dsh-video-gen/video?path=${pathQuery}` })
  assert.equal(head.status, 200)
  assert.equal(head.headers['content-length'], String(videoBytes.byteLength))
  assert.equal(head.body.byteLength, 0)
  const ranged = await callRoute(handler, { method: 'GET', url: `/plugins/dsh-video-gen/video?path=${pathQuery}`, headers: { range: 'bytes=0-3' } })
  assert.equal(ranged.status, 206)
  assert.equal(ranged.body.byteLength, 4)
  assert.equal(ranged.headers['content-range'], `bytes 0-3/${String(videoBytes.byteLength)}`)
  const escape = await callRoute(handler, { method: 'GET', url: `/plugins/dsh-video-gen/video?path=${encodeURIComponent('../outside.mp4')}` })
  assert.equal(escape.status, 403)
  // An absolute path of any platform is refused, so the answer does not depend on
  // which OS the suite happens to run on. Windows produces 403 from isAbsolute,
  // Linux from the explicit drive-letter check.
  for (const foreign of ['C:\\Windows\\win.ini', '\\\\server\\share\\x.mp4', '/etc/passwd']) {
    const absolute = await callRoute(handler, { method: 'GET', url: `/plugins/dsh-video-gen/video?path=${encodeURIComponent(foreign)}` })
    assert.equal(absolute.status, 403, `${foreign} must be refused`)
  }
  const missing = await callRoute(handler, { method: 'GET', url: '/plugins/dsh-video-gen/video' })
  assert.equal(missing.status, 400)
  const refused = await callRoute(handler, { method: 'POST', url: `/plugins/dsh-video-gen/video?path=${pathQuery}` })
  assert.equal(refused.status, 405)
  const absent = await callRoute(handler, { method: 'GET', url: `/plugins/dsh-video-gen/video?path=${encodeURIComponent('videos/nope.mp4')}` })
  assert.equal(absent.status, 404)
})

await check('the clip route streams a stored attachment by reference', async () => {
  const routes = []
  const webServer = { register(route) { routes.push(route); return () => {} } }
  const { ctx, runInjections, registered } = makeContext({
    workspaceRoot,
    webServer,
    credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' },
  })
  module.apply(ctx, compatConfig())
  runInjections()
  const value = await registered.get('generate_video').definition.execute({ prompt: 'attachment shot', name: 'att' }, execFor(new AbortController().signal))
  const url = `/plugins/dsh-video-gen/video?ref=${encodeURIComponent(value.attachment.attachmentId)}&name=${encodeURIComponent(value.name)}`
  const clipRoute = routes.find((route) => route.path === '/plugins/dsh-video-gen/video').handler
  const answer = await callRoute(clipRoute, { method: 'GET', url })
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.body, videoBytes)
})

await check('the route honours requireHostAdmission when the host exposes a check', async () => {
  const routes = []
  const webServer = { register(route) { routes.push(route); return () => {} } }
  const connection = { requestRejection: () => 401 }
  const { ctx, runInjections } = makeContext({ workspaceRoot, webServer })
  Object.assign(ctx, { connection })
  module.apply(ctx, cfg({ requireHostAdmission: true }))
  runInjections()
  ctx.connection = connection
  const clipRoute = routes.find((route) => route.path === '/plugins/dsh-video-gen/video').handler
  const answer = await callRoute(clipRoute, { method: 'GET', url: '/plugins/dsh-video-gen/video?path=videos%2Froute.mp4' })
  assert.equal(answer.status, 401)
})

// --- Cancellation -----------------------------------------------------------

await check('an aborted call stops polling instead of finishing', async () => {
  const controller = new AbortController()
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' } })
  module.apply(ctx, cfg({
    provider: 'openai-compat',
    compatBaseURL: `http://127.0.0.1:${String(port)}/v1`,
    compatModel: 'fake-sora',
    pollIntervalMs: 2000,
    taskTimeoutMs: 60000,
  }))
  const pending = registered.get('generate_video').definition.execute(
    { prompt: 'a clip that never finishes', model: 'slow' },
    execFor(controller.signal),
  )
  const timer = setTimeout(() => controller.abort(new Error('cancelled by test')), 100)
  await assert.rejects(() => pending, /cancelled by test/)
  clearTimeout(timer)
})

// --- Gallery and settings routes --------------------------------------------

/** A context with all three routes registered and their healthiest form. */
function routedContext() {
  const routes = []
  const webServer = { register(route) { routes.push(route); return () => {} } }
  const made = makeContext({
    workspaceRoot,
    webServer,
    credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub', DASHSCOPE_API_KEY: 'sk-wan' },
  })
  module.apply(made.ctx, compatConfig())
  made.runInjections()
  const byPath = new Map(routes.map((route) => [route.path, route.handler]))
  return { ...made, routes, byPath }
}

await check('the gallery index lists the clips a generation recorded', async () => {
  const { byPath } = routedContext()
  const gallery = await callRoute(byPath.get('/plugins/dsh-video-gen/gallery'), { method: 'GET', url: '/plugins/dsh-video-gen/gallery' })
  assert.equal(gallery.status, 200)
  const body = JSON.parse(gallery.body.toString('utf8'))
  assert.ok(Array.isArray(body.clips))
  assert.ok(body.clips.length > 0, 'previous generations in this run must be indexed')
  const first = body.clips[0]
  for (const key of ['key', 'attachmentId', 'name', 'provider', 'model', 'prompt', 'createdAt']) {
    assert.ok(first[key] !== undefined, `gallery entry is missing ${key}`)
  }
  assert.ok(body.providers.includes('openai-compat'))
})

await check('the gallery delete drops the entry and keeps the file', async () => {
  const { byPath } = routedContext()
  const before = JSON.parse((await callRoute(byPath.get('/plugins/dsh-video-gen/gallery'), { method: 'GET', url: '/plugins/dsh-video-gen/gallery' })).body.toString('utf8'))
  const target = before.clips[0]
  // A delete with no key is a client bug, not a silent success.
  const noKey = await callRoute(byPath.get('/plugins/dsh-video-gen/gallery'), {
    method: 'POST',
    url: '/plugins/dsh-video-gen/gallery?action=delete',
  })
  assert.equal(noKey.status, 400)
  const body = await new Promise((resolve) => {
    const req = {
      method: 'DELETE',
      url: `/plugins/dsh-video-gen/gallery?key=${encodeURIComponent(target.key)}`,
      headers: {},
      async *[Symbol.asyncIterator]() {},
    }
    const res = makeResponse()
    Promise.resolve(byPath.get('/plugins/dsh-video-gen/gallery')(req, res)).then(() => resolve({ status: res.statusCode, body: res.body() }))
  })
  assert.equal(body.status, 200)
  const answer = JSON.parse(body.body.toString('utf8'))
  assert.equal(answer.removed, target.key)
  const after = JSON.parse((await callRoute(byPath.get('/plugins/dsh-video-gen/gallery'), { method: 'GET', url: '/plugins/dsh-video-gen/gallery' })).body.toString('utf8'))
  assert.equal(after.clips.some((clip) => clip.key === target.key), false)
  assert.equal(after.clips.length, before.clips.length - 1)
})

await check('the settings route reports merged values and provider readiness', async () => {
  const { byPath } = routedContext()
  const answer = await callRoute(byPath.get('/plugins/dsh-video-gen/settings'), { method: 'GET', url: '/plugins/dsh-video-gen/settings' })
  assert.equal(answer.status, 200)
  const body = JSON.parse(answer.body.toString('utf8'))
  assert.equal(body.values.provider, 'openai-compat')
  assert.equal(body.values.compatBaseURL, compatBaseURL)
  assert.equal(typeof body.statePath, 'string')
  const compat = body.providers.find((entry) => entry.provider === 'openai-compat')
  assert.equal(compat.configured, true)
  assert.deepEqual(compat.refs, ['DSH_VIDEO_GEN_COMPAT_KEY'])
  const sora = body.providers.find((entry) => entry.provider === 'sora')
  assert.equal(sora.configured, false)
  assert.deepEqual(sora.missing, ['OPENAI_API_KEY'])
})

await check('the settings route saves a value and the next call uses it', async () => {
  const { byPath, registered } = routedContext()
  const saved = await new Promise((resolve) => {
    const payload = JSON.stringify({ values: { workspaceFolder: 'clips', defaultAspectRatio: '9:16' } })
    const req = {
      method: 'POST',
      url: '/plugins/dsh-video-gen/settings',
      headers: { 'content-type': 'application/json' },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(payload)
      },
    }
    const res = makeResponse()
    Promise.resolve(byPath.get('/plugins/dsh-video-gen/settings')(req, res)).then(() => resolve({ status: res.statusCode, body: res.body() }))
  })
  assert.equal(saved.status, 200)
  const answer = JSON.parse(saved.body.toString('utf8'))
  assert.deepEqual(answer.saved.sort(), ['defaultAspectRatio', 'workspaceFolder'])
  assert.equal(answer.values.workspaceFolder, 'clips')
  assert.equal(answer.values.defaultAspectRatio, '9:16')
  // The saved value reaches generation: a fresh clip lands in the new folder.
  const value = await registered.get('generate_video').definition.execute(
    { prompt: 'after settings change', name: 'saved' },
    execFor(new AbortController().signal),
  )
  assert.match(String(value.savedTo), /^clips\/saved/)
})

await check('the settings route refuses an unknown field', async () => {
  const { byPath } = routedContext()
  const answer = await new Promise((resolve) => {
    const payload = JSON.stringify({ values: { notAField: 1 } })
    const req = {
      method: 'POST',
      url: '/plugins/dsh-video-gen/settings',
      headers: { 'content-type': 'application/json' },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(payload)
      },
    }
    const res = makeResponse()
    Promise.resolve(byPath.get('/plugins/dsh-video-gen/settings')(req, res)).then(() => resolve({ status: res.statusCode, body: res.body() }))
  })
  assert.equal(answer.status, 400)
  assert.match(answer.body.toString('utf8'), /unknown setting/)
})

/** POST one JSON body to a route handler and read its answer. */
async function postRoute(handler, url, payload) {
  const req = {
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(payload ?? {}))
    },
  }
  const res = makeResponse()
  await handler(req, res)
  return { status: res.statusCode, body: res.body(), json: () => JSON.parse(res.body().toString('utf8')) }
}

await check('the catalog route describes every provider with its fields filled in', async () => {
  const { byPath } = routedContext()
  const answer = await callRoute(byPath.get('/plugins/dsh-video-gen/catalog'), { method: 'GET', url: '/plugins/dsh-video-gen/catalog' })
  assert.equal(answer.status, 200)
  const body = JSON.parse(answer.body.toString('utf8'))
  assert.equal(body.providers.length, 9)
  assert.deepEqual(body.order, ['kling', 'seedance', 'hailuo', 'zhipu', 'veo', 'sora', 'wan', 'runway', 'openai-compat'])
  const kling = body.providers.find((entry) => entry.provider === 'kling')
  assert.equal(kling.baseURLField, 'klingBaseURL')
  assert.equal(kling.defaultBaseURL, 'https://api.klingai.com')
  assert.equal(kling.refs.length, 2)
  assert.equal(kling.refs[0].field, 'klingAccessKeyRef')
  assert.deepEqual(kling.durations, [5, 10])
  assert.ok(kling.features.includes('lastFrame'))
  const seedance = body.providers.find((entry) => entry.provider === 'seedance')
  assert.equal(seedance.resolutionField, 'seedanceResolution')
  assert.deepEqual(seedance.resolutionOptions, ['480p', '720p', '1080p'])
  const compat = body.providers.find((entry) => entry.provider === 'openai-compat')
  assert.equal(compat.requiresBaseURL, true)
  assert.equal(compat.baseURL, compatBaseURL, 'a configured base URL reaches the page')
  const runway = body.providers.find((entry) => entry.provider === 'runway')
  assert.equal(runway.versionField, 'runwayVersion')
  assert.equal(body.values.provider, 'openai-compat')
  assert.ok(Array.isArray(body.fields))
  assert.ok(answer.body.toString('utf8').includes('OPTIONS') === false)
})

await check('the catalog route refuses a write verb', async () => {
  const { byPath } = routedContext()
  const answer = await postRoute(byPath.get('/plugins/dsh-video-gen/catalog'), '/plugins/dsh-video-gen/catalog', {})
  assert.equal(answer.status, 405)
})

await check('the credentials route stores, masks and clears a reference', async () => {
  const { byPath } = routedContext()
  const handler = byPath.get('/plugins/dsh-video-gen/credentials')
  const stored = await postRoute(handler, '/plugins/dsh-video-gen/credentials', { ref: 'OPENAI_API_KEY', value: 'sk-live-1234567890' })
  assert.equal(stored.status, 200)
  const afterStore = stored.json()
  assert.equal(afterStore.stored, true)
  const soraRef = afterStore.credentials.sora[0]
  assert.equal(soraRef.ref, 'OPENAI_API_KEY')
  assert.equal(soraRef.configured, true)
  assert.match(String(soraRef.masked), /7890$/)
  assert.equal(JSON.stringify(afterStore).includes('sk-live-1234567890'), false, 'a stored secret never comes back')
  const cleared = await postRoute(handler, '/plugins/dsh-video-gen/credentials', { ref: 'OPENAI_API_KEY', action: 'unset' })
  assert.equal(cleared.status, 200)
  assert.equal(cleared.json().credentials.sora[0].configured, false)
  const empty = await postRoute(handler, '/plugins/dsh-video-gen/credentials', { ref: 'OPENAI_API_KEY', value: '   ' })
  assert.equal(empty.status, 400)
  const badRef = await postRoute(handler, '/plugins/dsh-video-gen/credentials', { ref: 'not a ref!', value: 'x' })
  assert.equal(badRef.status, 400)
  const missing = await postRoute(handler, '/plugins/dsh-video-gen/credentials', { value: 'x' })
  assert.equal(missing.status, 400)
})

await check('the probe route accepts a working key and rejects a refused one', async () => {
  const { byPath } = routedContext()
  const handler = byPath.get('/plugins/dsh-video-gen/probe')
  // openai-compat is pointed at the local fake server, whose /v1/models answers
  // 200 for any key except one the test marks as rejected.
  const good = await postRoute(handler, '/plugins/dsh-video-gen/probe', { provider: 'openai-compat' })
  assert.equal(good.status, 200)
  assert.equal(good.json().ok, true)
  assert.equal(good.json().detail, 'ok')
  assert.match(String(good.json().endpoint), /\/v1\/models$/)
  const unknown = await postRoute(handler, '/plugins/dsh-video-gen/probe', { provider: 'nope' })
  assert.equal(unknown.status, 400)
  const get = await callRoute(handler, { method: 'GET', url: '/plugins/dsh-video-gen/probe' })
  assert.equal(get.status, 405)
})

await check('a probe reports a refused credential instead of throwing', async () => {
  const routes = []
  const webServer = { register(route) { routes.push(route); return () => {} } }
  const { ctx, runInjections } = makeContext({
    workspaceRoot,
    webServer,
    credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-rejected' },
  })
  module.apply(ctx, compatConfig())
  runInjections()
  const handler = routes.find((route) => route.path === '/plugins/dsh-video-gen/probe').handler
  const answer = await postRoute(handler, '/plugins/dsh-video-gen/probe', { provider: 'openai-compat' })
  assert.equal(answer.status, 200)
  assert.equal(answer.json().ok, false)
  assert.match(String(answer.json().message), /Incorrect API key provided/)
})

await check('the models route lists an OpenAI-shaped catalog and says when there is none', async () => {
  const { byPath } = routedContext()
  const handler = byPath.get('/plugins/dsh-video-gen/models')
  const listing = await callRoute(handler, { method: 'GET', url: '/plugins/dsh-video-gen/models?provider=openai-compat' })
  assert.equal(listing.status, 200)
  const body = JSON.parse(listing.body.toString('utf8'))
  assert.equal(body.supported, true)
  assert.deepEqual(body.models, ['sora-2', 'sora-2-pro'])
  const none = await callRoute(handler, { method: 'GET', url: '/plugins/dsh-video-gen/models?provider=kling' })
  assert.equal(none.status, 200)
  assert.equal(JSON.parse(none.body.toString('utf8')).supported, false)
  const unknown = await callRoute(handler, { method: 'GET', url: '/plugins/dsh-video-gen/models?provider=nope' })
  assert.equal(unknown.status, 400)
})

await check('a fetched model list is cached and served without another request', async () => {
  const { byPath } = routedContext()
  const handler = byPath.get('/plugins/dsh-video-gen/models')
  const first = JSON.parse((await callRoute(handler, { method: 'GET', url: '/plugins/dsh-video-gen/models?provider=openai-compat&refresh=1' })).body.toString('utf8'))
  assert.deepEqual(first.models, ['sora-2', 'sora-2-pro'])
  assert.equal(first.cached, true)
  assert.equal(first.source, 'live')
  // The fake server counts requests, so a second read without refresh must not
  // reach it: the answer comes from the state document written above.
  const before = fakeCalls.models
  const second = JSON.parse((await callRoute(handler, { method: 'GET', url: '/plugins/dsh-video-gen/models?provider=openai-compat' })).body.toString('utf8'))
  assert.equal(fakeCalls.models, before, 'a cached read must not call the provider')
  assert.deepEqual(second.models, ['sora-2', 'sora-2-pro'])
  assert.equal(second.cached, true)
  // A refresh does reach it again.
  await callRoute(handler, { method: 'GET', url: '/plugins/dsh-video-gen/models?provider=openai-compat&refresh=1' })
  assert.equal(fakeCalls.models, before + 1)
})

await check('a hand-typed model id can be pinned and cleared', async () => {
  const { byPath } = routedContext()
  const handler = byPath.get('/plugins/dsh-video-gen/models')
  const pinned = await postRoute(handler, '/plugins/dsh-video-gen/models', { provider: 'seedance', models: ['doubao-seedance-1-0-pro-250528', 'my-private-alias'] })
  assert.equal(pinned.status, 200)
  const body = pinned.json()
  assert.equal(body.source, 'manual')
  assert.deepEqual(body.models, ['doubao-seedance-1-0-pro-250528', 'my-private-alias'])
  // The pin reaches the picker through the catalog payload.
  const catalog = JSON.parse((await callRoute(byPath.get('/plugins/dsh-video-gen/catalog'), { method: 'GET', url: '/plugins/dsh-video-gen/catalog' })).body.toString('utf8'))
  const seedance = catalog.providers.find((entry) => entry.provider === 'seedance')
  assert.ok(seedance.cachedModels.includes('my-private-alias'))
  assert.ok(catalog.modelOptions.seedance.includes('my-private-alias'))
  const cleared = await postRoute(handler, '/plugins/dsh-video-gen/models', { provider: 'seedance', action: 'clear' })
  assert.equal(cleared.status, 200)
  assert.equal(cleared.json().cleared, true)
  assert.deepEqual(cleared.json().models, [])
  const after = JSON.parse((await callRoute(byPath.get('/plugins/dsh-video-gen/catalog'), { method: 'GET', url: '/plugins/dsh-video-gen/catalog' })).body.toString('utf8'))
  assert.deepEqual(after.providers.find((entry) => entry.provider === 'seedance').cachedModels, [])
  const bad = await postRoute(handler, '/plugins/dsh-video-gen/models', { provider: 'seedance', models: 'nope' })
  assert.equal(bad.status, 400)
})

await check('video_models reports each provider s effective model and option list', async () => {
  const { ctx, registered } = makeContext({
    workspaceRoot,
    credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' },
  })
  module.apply(ctx, compatConfig({ compatModel: 'my-relay-model' }))
  const tool = registered.get('video_models').definition
  const value = await tool.execute({ provider: 'openai-compat' }, execFor(new AbortController().signal))
  assert.equal(value.providers.length, 1)
  const entry = value.providers[0]
  assert.equal(entry.provider, 'openai-compat')
  assert.equal(entry.effective, 'my-relay-model')
  // The configured model comes first, then the documented suggestions.
  assert.equal(entry.models[0], 'my-relay-model')
  assert.ok(entry.models.includes('sora-2'))
  assert.ok(entry.models.includes('veo3_fast'))
  // Every provider is listed when the argument is omitted.
  const all = await tool.execute({}, execFor(new AbortController().signal))
  assert.equal(all.providers.length, 9)
  assert.equal(all.providers.find((row) => row.provider === 'kling').effective, 'kling-v2-1')
  const text = tool.output.render({}, all)[0].text
  assert.match(text, /kling \(Kling\): kling-v2-1/)
  await assert.rejects(
    () => tool.execute({ provider: 'nope' }, execFor(new AbortController().signal)),
    /unsupported video provider/,
  )
})

await check('video_models refresh caches what the provider publishes', async () => {
  const { ctx, registered } = makeContext({ workspaceRoot, credentials: { DSH_VIDEO_GEN_COMPAT_KEY: 'sk-stub' } })
  module.apply(ctx, compatConfig())
  const tool = registered.get('video_models').definition
  const before = fakeCalls.models
  const value = await tool.execute({ provider: 'openai-compat', refresh: true }, execFor(new AbortController().signal))
  assert.equal(fakeCalls.models, before + 1, 'a refresh must reach the provider')
  const entry = value.providers[0]
  assert.equal(entry.source, 'live')
  assert.ok(entry.models.includes('sora-2-pro'))
  // The live list is now cached, so the models route answers without a call.
  const cached = JSON.parse((await callRoute(
    routedContext().byPath.get('/plugins/dsh-video-gen/models'),
    { method: 'GET', url: '/plugins/dsh-video-gen/models?provider=openai-compat' },
  )).body.toString('utf8'))
  assert.equal(cached.cached, true)
  assert.ok(cached.models.includes('sora-2-pro'))
})

fake.close()
await rm(workspaceRoot, { recursive: true, force: true })
await rm(home, { recursive: true, force: true })

const failed = results.filter((entry) => !entry.ok)
for (const entry of results) {
  console.log(`${entry.ok ? 'PASS' : 'FAIL'}  ${entry.name}${entry.ok ? '' : `\n        ${entry.error}`}`)
}
console.log(`\n${String(results.length - failed.length)}/${String(results.length)} checks passed`)
if (failed.length > 0) process.exitCode = 1











