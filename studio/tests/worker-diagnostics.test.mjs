import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { constants, tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { createDiagnostics } from '../apps/worker/diagnostics/logger.mjs'
import { createRedactor } from '../apps/worker/diagnostics/redact.mjs'
import { heartbeatObserver } from '../apps/worker/diagnostics/heartbeat.mjs'
import { captureProcessLogs } from '../apps/worker/diagnostics/process-logs.mjs'
import { restartRequested, runWorker } from '../apps/worker/run.mjs'

const engine = 'b'.repeat(40)
const jobId = randomUUID()
const attemptId = randomUUID()

async function area(t) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'worker-diagnostics-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

async function files(directory) {
  return (await readdir(directory)).filter(name => /^worker-.*\.jsonl$/.test(name)).sort()
}

async function entries(directory) {
  const lines = await Promise.all((await files(directory)).map(name => readFile(join(directory, name), 'utf8')))
  return lines.join('').split('\n').filter(Boolean).map(line => JSON.parse(line))
}

test('JSONL is versioned, ordered and correlated, with unique IDs and level filtering', async t => {
  const directory = await area(t)
  const context = { job_id: jobId, attempt_id: attemptId, revision_id: 'absent' }
  const log = createDiagnostics({ directory, level: 'INFO', clock: () => new Date('2026-12-10T10:05:00Z') })
  log.setEngineRelease(engine)
  log.emit('DEBUG', 'workspace.created', { context })
  log.emit('INFO', 'job.accepted', { context })
  log.emit('ERROR', 'job.failed', { context, durationMs: 42.4, error: new Error('Video error') })
  assert.equal(await log.close(), true)
  log.emit('ERROR', 'worker.unhandled_error')
  const events = await entries(directory)
  assert.deepEqual(events.map(event => event.event), ['job.accepted', 'job.failed'])
  assert.deepEqual(events.map(event => event.sequence), [1, 2])
  assert.equal(new Set(events.map(event => event.event_id)).size, 2)
  assert.equal(new Set(events.map(event => event.session_id)).size, 1)
  assert.equal(events[1].duration_ms, 42)
  assert.equal(events[0].error, null)
  for (const event of events) {
    assert.match(event.event_id, /^[0-9a-f-]{36}$/)
    assert.equal(event.schema_version, 1)
    assert.equal(event.timestamp, '2026-12-10T10:05:00.000Z')
    assert.equal(event.component, 'worker')
    assert.equal(event.job_id, jobId)
    assert.equal(event.attempt_id, attemptId)
    assert.equal(event.engine_release, engine)
    assert.equal(event.trace_id, undefined)
    assert.equal(event.revision_id, undefined)
  }
  const [name] = await files(directory)
  const path = join(directory, name)
  assert.ok((await readFile(path, 'utf8')).endsWith('\n'))
  assert.equal((await stat(path)).mode & 0o777, 0o600)
})

test('daily and size rotation preserve independent sessions and the oldest files are pruned by size', async t => {
  const directory = await area(t)
  let now = '2026-12-09T23:59:59.000Z'
  const options = { directory, maxFileBytes: 630, maxTotalBytes: 1300, clock: () => new Date(now) }
  const first = createDiagnostics(options)
  for (let i = 0; i < 3; i++) first.emit('INFO', 'worker.started')
  await first.flush()
  assert.equal((await files(directory)).length, 2)
  now = '2026-12-10T00:00:01.000Z'
  first.emit('INFO', 'worker.ready')
  await first.close()
  const later = createDiagnostics(options)
  for (let i = 0; i < 3; i++) later.emit('INFO', 'worker.started')
  await later.close()
  const names = await files(directory)
  const sizes = await Promise.all(names.map(async name => (await stat(join(directory, name))).size))
  assert.ok(sizes.every(size => size <= 630))
  assert.ok(sizes.reduce((a, b) => a + b, 0) <= 1300)
  assert.equal(names.some(name => name.startsWith('worker-2026-12-09-')), false)
  const events = await entries(directory)
  assert.equal(new Set(events.map(event => event.session_id)).size, 2)
  assert.ok(events.some(event => event.event === 'worker.ready' && event.timestamp.startsWith('2026-12-10')))
})

test('startup retention removes expired owned logs and leaves foreign files and symlinks', async t => {
  const directory = await area(t)
  const old = 'worker-2026-11-10-' + randomUUID() + '-00000001.jsonl'
  const fresh = 'worker-2026-11-11-' + randomUUID() + '-00000001.jsonl'
  const link = 'worker-2026-11-10-' + randomUUID() + '-00000001.jsonl'
  const foreign = join(directory, 'legacy-worker.log')
  await Promise.all([writeFile(join(directory, old), '{}\n'), writeFile(join(directory, fresh), '{}\n'), writeFile(foreign, 'foreign')])
  await symlink(foreign, join(directory, link))
  const log = createDiagnostics({ directory, level: 'ERROR', clock: () => new Date('2026-12-10T12:00:00Z') })
  assert.equal(await log.close(), true)
  const remaining = await readdir(directory)
  assert.equal(remaining.includes(old), false)
  assert.equal(remaining.includes(fresh), true)
  assert.equal(remaining.includes(link), true)
  assert.equal(await readFile(foreign, 'utf8'), 'foreign')
})

test('a disk error is contained, backs off, and records the loss after recovery', async t => {
  const base = await area(t)
  const directory = join(base, 'logs')
  await writeFile(directory, 'not a directory')
  let warnings = 0
  let time = 0
  const log = createDiagnostics({ directory, monotonic: () => time, onError: () => { warnings++ } })
  log.emit('INFO', 'worker.started')
  assert.equal(await log.flush(), false)
  log.emit('ERROR', 'job.failed')
  assert.equal(warnings, 1)
  await rm(directory)
  time = 2500
  log.emit('INFO', 'worker.ready')
  assert.equal(await log.close(), true)
  const events = await entries(directory)
  assert.deepEqual(events.map(event => event.event), ['worker.ready', 'diagnostics.events_dropped'])
  assert.equal(events[1].attributes.write_dropped, 2)
})

test('overflow is bounded and preserves high-severity records and reports dropped events on close', async t => {
  const directory = await area(t)
  const log = createDiagnostics({ directory, queueCapacity: 2, level: 'TRACE' })
  for (let i = 0; i < 20; i++) log.emit('TRACE', 'job.claim.empty')
  log.emit('ERROR', 'job.failed')
  assert.equal(await log.close(), true)
  const events = await entries(directory)
  assert.deepEqual(events.map(event => event.event), ['job.claim.empty', 'job.failed', 'diagnostics.events_dropped'])
  assert.equal(events[2].attributes.queue_dropped, 19)
  assert.deepEqual(events.map(event => event.sequence), [2, 3, 4])
  assert.equal(await log.close(), true)
})

test('redaction projects allowlisted fields and scrubs nested exception messages and stack locations', async t => {
  const directory = await area(t)
  const secret = 'opaque-private-short-phrase'
  const email = 'person@example.invalid'
  const known = 'render failed'
  const log = createDiagnostics({ directory, secrets: [known] })
  const cause = new Error('Authorization: Bearer ' + secret)
  cause.code = 'ENOENT'
  cause.syscall = 'open'
  cause.cause = new Error('Cookie: profile=' + email)
  cause.cause.cause = new Error('Depth beyond limit')
  const error = new TypeError('Video ' + known + ' https://service.invalid/x?signature=' + secret, { cause })
  error.stack = 'TypeError: hidden\n    at read (/Users/' + email + '/run.mjs:12:4)\n    at somewhere (/etc/secret.json:1:1)'
  log.emit('ERROR', 'job.failed', {
    attributes: { bytes: 10, line: secret + ' permission denied', headers: [{ authorization: secret }], nested: { cookie: email }, profile: { url: secret } },
    error, retryable: true
  })
  await log.close()
  const [event] = await entries(directory)
  const raw = JSON.stringify(event)
  for (const forbidden of [secret, email, known, 'signature', 'authorization', 'secret.json', '/Users/', 'Depth']) {
    assert.equal(raw.includes(forbidden), false, forbidden)
  }
  assert.deepEqual(event.attributes, { bytes: 10, line: '[скрыто] permission denied' })
  assert.equal(event.error.name, 'TypeError')
  assert.equal(event.error.stack, 'at run.mjs:12:4')
  assert.equal(event.error.retryable, true)
  assert.equal(event.error.cause.code, 'ENOENT')
  assert.equal(event.error.cause.syscall, 'open')
  assert.equal(event.error.cause.cause.cause, undefined)
})

test('stdout and stderr are sanitized after byte framing, with oversized lines and total output bounded', async t => {
  const directory = await area(t)
  const log = createDiagnostics({ directory, secrets: ['render failed'] })
  const child = { stdout: new PassThrough(), stderr: new PassThrough() }
  const finish = captureProcessLogs(child, log, { job_id: jobId }, () => {})
  const closed = [once(child.stdout, 'end'), once(child.stderr, 'end')]
  child.stdout.write(Buffer.from('Video render fa'))
  child.stdout.write(Buffer.from('iled error\n'))
  child.stderr.write(Buffer.from('Authorization: Bea'))
  child.stderr.write(Buffer.from('rer made-up-auth\n'))
  const russian = Buffer.from('Исходник отсутствует\n')
  child.stderr.write(russian.subarray(0, 1))
  child.stderr.write(russian.subarray(1))
  child.stdout.write(Buffer.from('discarded-marker' + 'x'.repeat(4100) + ' hidden-body\n'))
  child.stdout.end(Buffer.alloc(600 * 1024, 0x78))
  child.stderr.end()
  await Promise.all(closed)
  finish()
  await log.close()
  const events = await entries(directory)
  const output = events.filter(event => event.event === 'render.process.output')
  assert.deepEqual(output.map(event => [event.attributes.stream, event.attributes.line]), [
    ['stdout', 'Video [скрыто] error'], ['stderr', '[скрыто]'], ['stderr', 'Исходник отсутствует']
  ])
  assert.equal(events.at(-1).event, 'render.process.output_truncated')
  assert.equal(events.at(-1).attributes.bytes, 512 * 1024)
  assert.equal(events.at(-1).attributes.oversized_lines, 2)
})

async function workerFixture(t, script) {
  const base = await area(t)
  const root = join(base, 'repo')
  const directory = join(base, 'logs')
  await mkdir(join(root, 'tools'), { recursive: true })
  await writeFile(join(root, 'tools', 'studio_render.py'), script)
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'Worker Fixture')
  git('config', 'user.email', 'worker@example.invalid')
  git('add', 'tools/studio_render.py')
  git('commit', '-qm', 'Initial fixture')
  const engineReleaseId = git('rev-parse', 'HEAD')
  const assetId = randomUUID()
  const env = {
    STUDIO_REPO_ROOT: root, STUDIO_MEDIA_ROOT: base, STUDIO_URL: 'https://studio.test.invalid',
    STUDIO_WORKER_TOKEN: 'worker-fixture-private', STUDIO_WORKER_ALLOW_OTHER_OS: '1',
    STUDIO_PYTHON: process.execPath, STUDIO_WORKER_LOG_DIR: directory, STUDIO_WORKER_LOG_LEVEL: 'TRACE'
  }
  const job = { id: randomUUID(), attemptId: randomUUID(), profile: 'preview', revision: {
    engineReleaseId, schemaVersion: 1, projectId: randomUUID(), parentRevisionId: null,
    compositionId: 'studio-demo', sourceAssetId: assetId, assets: [{ id: assetId, path: 'test.mp4', sha256: 'b'.repeat(64), size: 3 }],
    cut: { segments: [{ start: 0, end: 1 }] }, captions: [], inserts: [], audioCues: []
  } }
  return { root, directory, env, job }
}

const fakeRender = [
  "const fs = require('node:fs')",
  "const path = require('node:path')",
  'const folder = process.argv[4]',
  "fs.writeFileSync(path.join(process.cwd(), 'workspace'), folder)",
  "fs.writeSync(3, JSON.stringify({process:'remotion',index:1,phase:'started'})+'\\n')",
  "fs.writeFileSync(path.join(folder, 'result.mp4'), 'mp4')",
  "fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify({size:3,durationMs:1000,sha256:'a'.repeat(64)}))",
  "console.log('Render process finished')",
  "fs.writeSync(3, JSON.stringify({process:'remotion',index:1,phase:'exited',exit_code:0,duration_ms:4})+'\\n')"
].join('\n')

test('on Mac the update request is found by itself and never outlives an interrupted update', async t => {
  const home = await mkdtemp(join(tmpdir(), 'studio-request-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const asked = (platform, now) => restartRequested({}, { platform, home, now })
  assert.equal(asked('darwin'), false)
  await mkdir(join(home, '.prodakshn-studio'))
  await writeFile(join(home, '.prodakshn-studio', 'restart-requested'), '')
  assert.equal(asked('darwin'), true)
  assert.equal(asked('win32'), false)
  assert.equal(asked('darwin', Date.now() + 3_700_000), false)
})

test('Worker leaves for an update only after finishing its job', { timeout: 8000 }, async t => {
  const { root, env, job } = await workerFixture(t, fakeRender)
  const request = join(root, '..', 'restart-requested')
  const actions = []
  await runWorker({ env: { ...env, STUDIO_RESTART_REQUEST: request }, fetcher: async (url, options) => {
    const action = new URL(url).pathname.split('/').at(-1)
    if (options.method === 'PUT') for await (const _ of options.body);
    actions.push(action)
    if (action === 'claim') {
      await writeFile(request, '') // просьба пришла, когда задание уже взято
      return Response.json({ job })
    }
    return Response.json(action === 'upload' ? { signed: 'https://storage.test.invalid/preview' } : {})
  } })
  assert.deepEqual(actions, ['claim', 'upload', 'preview', 'complete'])
})

test('Worker preserves preview protocol and diagnostics after deleting the workspace', { timeout: 8000 }, async t => {
  const { root, directory, env, job } = await workerFixture(t, fakeRender)
  const controller = new AbortController()
  const requests = []
  async function fetcher(url, options) {
    const endpoint = new URL(url)
    if (endpoint.hostname === 'storage.test.invalid') {
      assert.equal(options.method, 'PUT')
      let bytes = 0
      for await (const chunk of options.body) bytes += chunk.length
      assert.equal(bytes, 3)
      requests.push('storage.put')
      return new Response(null, { status: 200 })
    }
    assert.equal(endpoint.hostname, 'studio.test.invalid')
    assert.equal(options.headers.authorization, 'Bearer ' + env.STUDIO_WORKER_TOKEN)
    const action = endpoint.pathname.split('/').at(-1)
    requests.push(action)
    if (action === 'claim') {
      if (requests.length === 1) return Response.json({ job })
      controller.abort()
      return Response.json({})
    }
    if (action === 'upload') {
      assert.deepEqual(JSON.parse(options.body), { attemptId: job.attemptId })
      return Response.json({ signed: 'https://storage.test.invalid/preview?signature=leaked-credential' })
    }
    if (action === 'complete') {
      assert.deepEqual(JSON.parse(options.body), { attemptId: job.attemptId, sha256: 'a'.repeat(64), durationMs: 1000, size: 3 })
      return Response.json({})
    }
    assert.fail('Unexpected operation ' + action)
  }
  await runWorker({ env, fetcher, shutdown: controller.signal })
  assert.deepEqual(requests, ['claim', 'upload', 'storage.put', 'complete', 'claim'])
  const workspace = await readFile(join(root, 'workspace'), 'utf8')
  await assert.rejects(stat(workspace), { code: 'ENOENT' })
  const events = await entries(directory)
  for (const name of ['job.accepted', 'render.completed', 'artifact.upload.completed', 'artifact.report.completed',
    'job.completed', 'workspace.cleanup.completed']) {
    const event = events.find(event => event.event === name)
    assert.equal(event?.job_id, job.id, name)
    assert.equal(event?.attempt_id, job.attemptId, name)
    assert.equal(event?.project_id, job.revision.projectId, name)
  }
  assert.ok(events.some(event => event.event === 'render.process.output' && event.attributes.line === 'Render process finished'))
  assert.ok(events.some(event => event.event === 'render.process.exited' && event.attributes.process === 'remotion' && event.attributes.exit_code === 0))
  assert.ok(events.some(event => event.event === 'api.request.completed' && event.attributes.http_status === 200))
  assert.equal(events.at(-1).event, 'worker.shutdown.completed')
  for (const forbidden of [env.STUDIO_WORKER_TOKEN, 'signature=', 'storage.test.invalid', workspace, job.revision.assets[0].sha256]) {
    assert.equal(JSON.stringify(events).includes(forbidden), false, forbidden)
  }
})

test('failed child retains the exit code, scrubbed output and the original failure report', { timeout: 8000 }, async t => {
  const script = [
    "console.error('permission denied; client_secret=never-store-this')",
    "console.error('Исходник отсутствует, ещё не скачан или изменён: private-file.mp4')",
    'process.exit(7)'
  ].join('\n')
  const { directory, env, job } = await workerFixture(t, script)
  const controller = new AbortController()
  let claim = true
  let failure
  async function fetcher(url, options) {
    const action = new URL(url).pathname.split('/').at(-1)
    if (action === 'claim') {
      if (claim) { claim = false; return Response.json({ job }) }
      controller.abort()
      return Response.json({})
    }
    assert.equal(action, 'fail')
    failure = JSON.parse(options.body)
    return Response.json({})
  }
  await runWorker({ env, fetcher, shutdown: controller.signal })
  assert.equal(failure.attemptId, job.attemptId)
  assert.match(failure.explanation, /^Исходник отсутствует.*private-file\.mp4$/)
  const events = await entries(directory)
  assert.ok(events.some(event => event.event === 'render.process.exited' && event.attributes.exit_code === 7))
  assert.ok(events.some(event => event.event === 'render.validation.failed' && event.error.code === 'RENDER_VALIDATION'))
  assert.ok(events.some(event => event.event === 'job.failed' && event.error.code === 'RENDER_EXIT'))
  assert.doesNotMatch(JSON.stringify(events), /never-store-this|private-file\.mp4/)
})

function alive(pid) {
  try { return process.kill(pid, 0) } catch { return false }
}

test('lease rejection kills the process group without sending fail, upload or completion', { timeout: 8000 }, async t => {
  // The renderer starts its own child, as Python does with FFmpeg and Remotion. On Windows Node ends its children
  // itself and Python does not, so there the child is detached to behave like Python's.
  const script = "const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true, detached: process.platform === 'win32' }); " +
    "require('node:fs').writeFileSync('renderer-child', String(child.pid)); " +
    "require('node:fs').writeFileSync('renderer-ready', '1'); setInterval(() => {}, 1000)"
  const { root, directory, env, job } = await workerFixture(t, script)
  const controller = new AbortController()
  const requests = []
  let ready
  async function wait(ms, _, { signal }) {
    assert.equal(ms, 15000)
    while (!ready) {
      ready = await stat(join(root, 'renderer-ready')).catch(() => null)
      if (!ready) await delay(10, undefined, { signal })
    }
  }
  async function fetcher(url, options) {
    const action = new URL(url).pathname.split('/').at(-1)
    requests.push(action)
    if (action === 'heartbeat') {
      assert.deepEqual(JSON.parse(options.body), { attemptId: job.attemptId, stage: 'rendering', percent: 1 })
      return Response.json({ error: 'Задание уже завершено или попытка истекла.' }, { status: 409 })
    }
    assert.equal(action, 'claim')
    if (requests.length === 1) return Response.json({ job })
    controller.abort()
    return Response.json({})
  }
  await runWorker({ env, fetcher, wait, shutdown: controller.signal })
  assert.deepEqual(requests, ['claim', 'heartbeat', 'claim'])
  const events = await entries(directory)
  for (const name of ['heartbeat.failed', 'heartbeat.lease_rejected', 'heartbeat.aborted', 'job.lease.lost', 'job.aborted']) {
    assert.ok(events.some(event => event.event === name && event.job_id === job.id), name)
  }
  const exited = events.find(event => event.event === 'render.process.exited')
  assert.equal(exited.attributes.process_outcome, 'cancelled')
  if (process.platform !== 'win32') assert.equal(exited.attributes.signal, 'SIGTERM')
  const child = Number(await readFile(join(root, 'renderer-child'), 'utf8'))
  t.after(() => { if (alive(child)) process.kill(child) })
  for (let checks = 0; alive(child) && checks < 50; checks++) await delay(20)
  assert.equal(alive(child), false, 'the renderer child is stopped too')
})

test('failed mock API calls record timeout and retry policy before the Worker polls again', { timeout: 8000 }, async t => {
  const { directory, env } = await workerFixture(t, '')
  const controller = new AbortController()
  const waits = []
  let claims = 0
  async function fetcher(url) {
    assert.match(url, /studio\.test\.invalid\/api\/v1\/worker\/jobs\/claim$/)
    if (++claims === 1) throw new DOMException('The operation timed out', 'TimeoutError')
    if (claims === 2) return Response.json({ error: 'Network unavailable' }, { status: 503 })
    controller.abort()
    return Response.json({})
  }
  const wait = async ms => { waits.push(ms) }
  await runWorker({ env, fetcher, wait, shutdown: controller.signal })
  assert.deepEqual(waits, [10_000, 10_000])
  const events = await entries(directory)
  const requests = events.filter(event => event.event === 'api.request.failed')
  assert.equal(requests.length, 2)
  assert.equal(requests[0].attributes.timed_out, true)
  assert.equal(requests[0].attributes.timeout_ms, 12000)
  assert.equal(requests[1].error.code, 'HTTP_ERROR')
  assert.equal(requests[1].attributes.http_status, 503)
  assert.equal(requests[1].attributes.retry_delay_ms, 10_000)
  assert.equal(events.filter(event => event.event === 'job.claim.failed').length, 2)
})

test('an invalid log directory does not stop the final upload or completion report', { timeout: 8000 }, async t => {
  const { directory, env, job } = await workerFixture(t, fakeRender)
  await writeFile(directory, 'keep this file')
  Object.assign(env, {
    STUDIO_DRIVE_CLIENT_ID: 'fake-id', STUDIO_DRIVE_CLIENT_SECRET: 'fake-client-private',
    STUDIO_DRIVE_REFRESH_TOKEN: 'fake-refresh-private', STUDIO_DRIVE_FOLDER_ID: 'fake-folder-id'
  })
  job.profile = 'final'
  const controller = new AbortController()
  const requests = []
  async function fetcher(url, options) {
    const endpoint = new URL(url)
    if (endpoint.hostname === 'oauth2.googleapis.com') {
      requests.push('drive.oauth')
      assert.equal(options.body.get('refresh_token'), 'fake-refresh-private')
      return Response.json({ access_token: 'fake-access-private' })
    }
    if (endpoint.hostname === 'www.googleapis.com' && options.method === 'POST') {
      requests.push('drive.start')
      assert.equal(options.headers.authorization, 'Bearer fake-access-private')
      return new Response(null, { headers: { location: 'https://www.googleapis.com/mock-upload?key=private' } })
    }
    if (endpoint.hostname === 'www.googleapis.com' && options.method === 'PUT') {
      requests.push('drive.put')
      for await (const chunk of options.body) assert.equal(chunk.toString(), 'mp4')
      return Response.json({ size: 3, id: 'test-drive-file' })
    }
    assert.equal(endpoint.hostname, 'studio.test.invalid')
    const action = endpoint.pathname.split('/').at(-1)
    requests.push(action)
    if (action === 'claim') {
      if (requests.length === 1) return Response.json({ job })
      controller.abort()
      return Response.json({})
    }
    assert.equal(action, 'complete')
    assert.equal(JSON.parse(options.body).driveId, 'test-drive-file')
    return Response.json({})
  }
  await runWorker({ env, fetcher, shutdown: controller.signal })
  assert.deepEqual(requests, ['claim', 'drive.oauth', 'drive.start', 'drive.put', 'complete', 'claim'])
  assert.equal(await readFile(directory, 'utf8'), 'keep this file')
})

const dropped = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) })

// Runs one preview job. `put` and `sign` receive the attempt number and answer or throw.
async function previewUpload(t, { put, sign = () => undefined, heartbeat = () => Response.json({}), pause }) {
  const { directory, env, job } = await workerFixture(t, fakeRender)
  const controller = new AbortController()
  const requests = []
  const waits = []
  let failure
  const count = name => requests.filter(item => item === name).length
  async function fetcher(url, options) {
    const endpoint = new URL(url)
    if (endpoint.hostname === 'storage.test.invalid') {
      requests.push('storage.put')
      let bytes = 0
      for await (const chunk of options.body) bytes += chunk.length
      assert.equal(bytes, 3, 'every attempt sends the whole file')
      return put(count('storage.put'))
    }
    const action = endpoint.pathname.split('/').at(-1)
    if (action === 'heartbeat') return heartbeat()
    requests.push(action)
    if (action === 'claim') {
      if (count('claim') === 1) return Response.json({ job })
      controller.abort()
      return Response.json({})
    }
    if (action === 'upload') {
      return sign(count('upload')) ?? Response.json({ signed: 'https://storage.test.invalid/preview?signature=leaked-credential' })
    }
    if (action === 'fail') failure = JSON.parse(options.body).explanation
    return Response.json({})
  }
  let beat
  const wait = async (ms, value, options) => {
    if (ms === 15_000) return new Promise((resolve, reject) => {
      beat = resolve
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
    })
    waits.push(ms)
    await pause?.({ beat: () => beat(), signal: options?.signal })
  }
  await runWorker({ env, fetcher, wait, shutdown: controller.signal })
  return { requests, waits, failure, events: await entries(directory) }
}

test('a dropped preview upload is repeated without rendering again', { timeout: 8000 }, async t => {
  const { requests, waits, events } = await previewUpload(t, {
    put: attempt => { if (attempt < 3) throw dropped(); return new Response(null, { status: 200 }) }
  })
  assert.deepEqual(requests, ['claim', 'upload', 'storage.put', 'storage.put', 'storage.put', 'complete', 'claim'])
  assert.deepEqual(waits, [3000, 10_000])
  assert.equal(events.filter(event => event.event === 'render.completed').length, 1)
  const retries = events.filter(event => event.event === 'artifact.upload.retrying')
  assert.deepEqual(retries.map(event => event.attributes.retry_delay_ms), [3000, 10_000])
  assert.equal(retries[0].level, 'WARN')
  assert.ok(events.some(event => event.event === 'job.completed'))
  assert.equal(JSON.stringify(events).includes('signature='), false)
})

test('a preview that landed before the connection dropped is accepted on repeat', { timeout: 8000 }, async t => {
  const { requests, events } = await previewUpload(t, {
    put: attempt => {
      if (attempt === 1) throw dropped()
      return Response.json({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, { status: 400 })
    }
  })
  assert.deepEqual(requests, ['claim', 'upload', 'storage.put', 'storage.put', 'complete', 'claim'])
  assert.ok(events.some(event => event.event === 'job.completed'))
})

test('an existing preview on the first attempt stays an error', { timeout: 8000 }, async t => {
  const { requests } = await previewUpload(t, {
    put: () => Response.json({ statusCode: '409', error: 'Duplicate' }, { status: 400 })
  })
  assert.deepEqual(requests, ['claim', 'upload', 'storage.put', 'fail', 'claim'])
})

test('preview upload retries are limited and the original failure is reported once', { timeout: 8000 }, async t => {
  const { requests, waits, failure } = await previewUpload(t, { put: () => { throw dropped() } })
  assert.equal(requests.filter(item => item === 'storage.put').length, 5)
  assert.deepEqual(waits, [3000, 10_000, 30_000, 60_000])
  assert.deepEqual(requests.slice(-2), ['fail', 'claim'])
  assert.equal(failure, 'fetch failed')
})

test('slow timeouts do not hold the queue for longer than the retry window', { timeout: 8000 }, async t => {
  const now = performance.now.bind(performance)
  let passed = 0
  t.mock.method(performance, 'now', () => now() + passed)
  const { requests } = await previewUpload(t, {
    put: () => { passed += 301_000; throw new DOMException('The operation timed out', 'TimeoutError') }
  })
  assert.deepEqual(requests, ['claim', 'upload', 'storage.put', 'storage.put', 'fail', 'claim'])
})

test('a refused preview upload is not repeated', { timeout: 8000 }, async t => {
  const { requests, waits } = await previewUpload(t, { put: () => new Response(null, { status: 403 }) })
  assert.deepEqual(requests, ['claim', 'upload', 'storage.put', 'fail', 'claim'])
  assert.deepEqual(waits, [])
})

test('a temporary failure to sign the upload is repeated', { timeout: 8000 }, async t => {
  const { requests } = await previewUpload(t, {
    sign: attempt => attempt === 1 ? Response.json({ error: 'Временный сбой' }, { status: 503 }) : undefined,
    put: () => new Response(null, { status: 200 })
  })
  assert.deepEqual(requests, ['claim', 'upload', 'upload', 'storage.put', 'complete', 'claim'])
})

test('losing the lease between attempts stops the repeats', { timeout: 8000 }, async t => {
  const { requests, events } = await previewUpload(t, {
    put: () => { throw dropped() },
    heartbeat: () => Response.json({ error: 'Задание занято' }, { status: 409 }),
    pause: ({ beat, signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      beat()
    })
  })
  assert.deepEqual(requests, ['claim', 'upload', 'storage.put', 'claim'])
  assert.ok(events.some(event => event.event === 'job.aborted'))
})

// Прокручивает часы сборщика на `minutes` за каждый пустой опрос очереди.
async function idleWorker(t, { polls, minutes, cleanup }) {
  const { directory, env } = await workerFixture(t, '')
  const controller = new AbortController()
  const now = performance.now.bind(performance)
  let passed = 0
  t.mock.method(performance, 'now', () => now() + passed)
  const requests = []
  const count = name => requests.filter(item => item === name).length
  await runWorker({ env, shutdown: controller.signal,
    fetcher: async url => {
      const action = new URL(url).pathname.split('/').at(-1)
      requests.push(action)
      return action === 'cleanup' ? cleanup(count('cleanup')) : Response.json({})
    },
    wait: async () => { passed += minutes * 60_000; if (count('claim') >= polls) controller.abort() } })
  return { requests, events: (await entries(directory)).filter(event => event.event.startsWith('previews.')) }
}

test('an idle worker clears previews of deleted projects until the queue is empty, then once an hour', { timeout: 8000 }, async t => {
  const { requests, events } = await idleWorker(t, { polls: 5, minutes: 20,
    cleanup: number => Response.json(number < 3 ? { status: 'pending', pending: 3 - number, removed: true } : { status: 'waiting', pending: 1, removed: false }) })
  assert.deepEqual(requests, ['claim', 'claim', 'cleanup', 'cleanup', 'cleanup', 'claim', 'claim', 'claim', 'cleanup'])
  assert.deepEqual(events.map(event => [event.event, event.attributes.count]), [['previews.cleanup.completed', 2]])
})

test('a failed cleanup does not stop the queue and waits for the next hour', { timeout: 8000 }, async t => {
  const { requests, events } = await idleWorker(t, { polls: 4, minutes: 20, cleanup: () => Response.json({ error: 'нет' }, { status: 404 }) })
  assert.deepEqual(requests, ['claim', 'claim', 'cleanup', 'claim', 'claim'])
  assert.deepEqual(events.map(event => event.event), ['previews.cleanup.failed'])
})

test('source diagnostics reports a missing file at the path resolution stage', { timeout: 8000 }, async t => {
  const { directory, env, job } = await workerFixture(t, '')
  const controller = new AbortController()
  const requests = []
  const asset = job.revision.assets[0]
  async function fetcher(url, options) {
    const action = new URL(url).pathname.split('/').at(-1)
    requests.push(action)
    if (action === 'claim') {
      if (requests.length === 1) return Response.json({
        sourceCheck: { projectId: job.revision.projectId, attemptId: job.attemptId, asset }
      })
      controller.abort()
      return Response.json({})
    }
    assert.equal(action, 'source-report')
    assert.deepEqual(JSON.parse(options.body), { projectId: job.revision.projectId, attemptId: job.attemptId,
      result: 'waiting', sourceId: asset.id })
    return Response.json({})
  }
  await runWorker({ env, fetcher, shutdown: controller.signal })
  const events = await entries(directory)
  const source = events.find(event => event.event === 'source.check.observed')
  assert.equal(source.source_id, asset.id)
  assert.equal(source.attempt_id, job.attemptId)
  assert.equal(source.attributes.result, 'waiting')
  assert.equal(source.attributes.reason, 'resolve_source')
  assert.equal(source.error.code, 'ENOENT')
  assert.doesNotMatch(JSON.stringify(events), /test\.mp4/)
})

test('a new session writes valid records without appending to a truncated old log', async t => {
  const directory = await area(t)
  const old = join(directory, 'worker-2026-12-09-' + randomUUID() + '-00000001.jsonl')
  const truncated = '{"event":"interrupted'
  await writeFile(old, truncated)
  const log = createDiagnostics({ directory, clock: () => new Date('2026-12-09T23:00:00Z') })
  log.emit('INFO', 'worker.ready')
  await log.close()
  assert.equal(await readFile(old, 'utf8'), truncated)
  const [fresh] = (await files(directory)).map(name => join(directory, name)).filter(path => path !== old)
  assert.equal(JSON.parse(await readFile(fresh, 'utf8')).event, 'worker.ready')
})


test('heartbeats emit a single recovery and stay quiet while healthy', async t => {
  const directory = await area(t)
  const log = createDiagnostics({ directory })
  const watched = heartbeatObserver(log, { job_id: jobId, attempt_id: attemptId })
  watched.recovered('rendering')
  watched.failed(Object.assign(new Error('Network timeout'), { code: 'ETIMEDOUT' }), 'rendering')
  watched.recovered('rendering')
  watched.recovered('rendering')
  await log.close()
  const events = await entries(directory)
  assert.deepEqual(events.map(event => event.event), ['heartbeat.failed', 'heartbeat.recovered'])
  assert.equal(events[0].attributes.retry_delay_ms, 15000)
  assert.equal(events[1].attributes.consecutive_failures, 1)
})

test('a system error without a Node name keeps its macOS name in the journal', () => {
  const { error } = createRedactor()
  const number = constants.errno.EDEADLK
  assert.equal(error(Object.assign(new Error('read'), { code: `Unknown system error -${number}` })).code, 'EDEADLK')
  assert.equal(error(Object.assign(new Error('read'), { code: 'Unknown system error -9999' })).code, -9999)
  assert.equal(error(Object.assign(new Error('read'), { code: 'Unknown system error /private/path' })).code, undefined)
})

test('the Mac service may download cloud files, and an installed one gets the same permission', async () => {
  const agent = await readFile(new URL('../apps/worker/launch-agent.mjs', import.meta.url), 'utf8')
  assert.match(agent, /<key>MaterializeDatalessFiles<\/key><true\/>/)
  const update = await readFile(new URL('../../tools/Обновить сборщик.command', import.meta.url), 'utf8')
  assert.match(update, /plutil -insert MaterializeDatalessFiles -bool true/)
  assert.match(update, /^ {2}allow_cloud_files\n {2}launchctl kickstart/m)
})
