import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, chmod, link, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDiagnosticBundler } from '../apps/worker/diagnostics/diagnostic-bundle.mjs'
import { createDiagnostics } from '../apps/worker/diagnostics/logger.mjs'
import { collectSystemHealth } from '../apps/worker/diagnostics/system-health.mjs'

// Сборщик собирает эти сведения только на Mac: права файлов, unzip и службы macOS на Windows другие.
const macTest = process.platform === 'win32' ? test.skip : test

const ts = '2026-12-10T12:00:00.000Z'
const clock = () => new Date(ts)
const from = '2026-12-10T11:00:00Z'
const to = '2026-12-10T13:00:00Z'
const uuid = n => '12340000-0000-4000-8000-' + n.toString(16).padStart(12, '0')
const project = uuid(1)
const job = uuid(2)
const attempt = uuid(3)
const session = uuid(4)
const engine = '1'.repeat(40)
const secretDigest = 'f'.repeat(64)
const zipRead = (path, entry) => execFileSync('/usr/bin/unzip', ['-p', path, entry])
const zipNames = path => execFileSync('/usr/bin/unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n')
const parsed = (path, entry) => JSON.parse(zipRead(path, entry))
const timeline = path => zipRead(path, 'timeline.jsonl').toString('utf8').trim().split('\n').map(JSON.parse)
const namedLog = (root, number = 1) => join(root, 'worker-2026-12-10-' + session + '-' + String(number).padStart(8, '0') + '.jsonl')
const line = obj => JSON.stringify(obj) + '\n'

function event(n, fields = {}) {
  return { schema_version: 1, component: 'worker', event_id: uuid(1000 + n), sequence: n,
    session_id: session, engine_release: engine, project_id: project, job_id: job, attempt_id: attempt,
    timestamp: ts, level: 'INFO', event: 'job.accepted', error: null, attributes: {}, ...fields }
}

async function fixture(t, options = {}) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'diagnostic-bundle-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const diagnosticsRoot = join(root, 'logs')
  const outputRoot = join(root, 'out')
  await mkdir(diagnosticsRoot, { mode: 0o700 })
  await mkdir(outputRoot, { mode: 0o700 })
  const directory = { diagnosticsRoot, outputRoot, secrets: ['only-secret-this-test', secretDigest] }
  const exportBundle = createDiagnosticBundler(directory, { now: clock, collectHealth: options.collectHealth })
  const run = (input = {}) => exportBundle({ outputPath: 'result.zip', from, to, ...input })
  const log = namedLog(diagnosticsRoot)
  const write = (...events) => writeFile(log, events.map(line).join(''))
  return { root, diagnosticsRoot, outputRoot, directory, write, run, log }
}

function verifyArchive(result) {
  const { outputPath, manifest, sizeBytes } = result
  execFileSync('/usr/bin/unzip', ['-tqq', outputPath])
  assert.deepEqual(parsed(outputPath, 'manifest.json'), manifest)
  assert.deepEqual(zipNames(outputPath).sort(), ['manifest.json', ...manifest.files.map(file => file.path)].sort())
  for (const file of manifest.files) {
    assert.ok(!file.path.startsWith('/') && !file.path.includes('..'))
    const buffer = zipRead(outputPath, file.path)
    assert.equal(file.size_bytes, buffer.length)
    assert.equal(file.sha256, createHash('sha256').update(buffer).digest('hex'))
  }
  assert.ok(sizeBytes > 0 && sizeBytes <= manifest.limits.max_archive_bytes)
}

macTest('rotated IL-01 logger records produce a valid ZIP with verified hashes and related streams', async t => {
  const { diagnosticsRoot, run, outputRoot } = await fixture(t)
  const producer = createDiagnostics({ directory: diagnosticsRoot, clock, maxFileBytes: 2048 })
  producer.setEngineRelease(engine)
  const context = { project_id: project, job_id: job, attempt_id: attempt }
  producer.emit('INFO', 'job.accepted', { context })
  producer.emit('DEBUG', 'render.process.output', { context, attributes: { process: 'python', stream: 'stderr', line: 'ffmpeg error' } })
  producer.emit('ERROR', 'render.process.failed', { context, error: Object.assign(new Error('output error'), { code: 'RENDER_EXIT' }) })
  for (let i = 0; i < 4; i++) producer.emit('INFO', 'job.completed', { context })
  assert.equal(await producer.close(), true)
  assert.ok((await readdir(diagnosticsRoot)).length > 1)

  const result = await run()
  verifyArchive(result)
  assert.equal(result.manifest.engine_release, engine)
  assert.equal(result.manifest.event_counts.included, 7)
  assert.equal(result.manifest.event_counts.included_by_level.ERROR, 1)
  assert.deepEqual(timeline(result.outputPath).map(item => item.sequence), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(parsed(result.outputPath, 'errors.json')[0].error.code, 'RENDER_EXIT')
  assert.equal(parsed(result.outputPath, 'logs/processes/python.log').stream, 'stderr')
  assert.equal(parsed(result.outputPath, 'versions.json').event_engine_releases[0].sha, engine)
  assert.ok(!zipNames(result.outputPath).includes('system-health.json'))
  assert.ok(!zipNames(result.outputPath).includes('logs/processes/ffmpeg.log'))
  assert.deepEqual(await readdir(outputRoot), ['result.zip'])
})

macTest('filters project, job, attempt and both inclusive UTC bounds', async t => {
  const { write, run } = await fixture(t)
  await write(event(1), event(2, { project_id: uuid(8) }), event(3, { job_id: uuid(9) }),
    event(4, { attempt_id: uuid(10) }), event(5, { timestamp: '2026-12-10T10:59:59.999Z' }),
    event(6, { timestamp: '2026-12-10T13:00:00.001Z' }),
    event(7, { timestamp: '2026-12-10T11:00:00.000Z' }), event(8, { timestamp: '2026-12-10T13:00:00.000Z' }))
  const result = await run({ projectId: project, jobId: job, attemptId: attempt })
  assert.deepEqual(timeline(result.outputPath).map(row => row.sequence), [7, 1, 8])
  assert.deepEqual(result.manifest.scope, { from: '2026-12-10T11:00:00.000Z', to: '2026-12-10T13:00:00.000Z',
    project_id: project, job_id: job, attempt_id: attempt })
  await assert.rejects(run({ from: '2026-02-30T12:00:00Z' }), RangeError)
})

macTest('deduplicates UUIDs, preserves timestamps and sequences, and reports malformed JSONL', async t => {
  const { write, log, diagnosticsRoot, run } = await fixture(t)
  await write(event(3), event(1), event(2), event(5, { session_id: uuid(5) }))
  await writeFile(namedLog(diagnosticsRoot, 2), line(event(2)) + 'broken\n' +
    line(event(6, { timestamp: '2026-12-10T11:59:00.000Z' })) + line(event(8, { event: 'source.private.unapproved' })))
  await appendFile(log, '{"event":')
  const before = await readFile(log)
  const { manifest, outputPath } = await run()
  assert.deepEqual(timeline(outputPath).map(row => row.sequence), [6, 1, 2, 3, 5])
  assert.equal(timeline(outputPath)[0].timestamp, '2026-12-10T11:59:00.000Z')
  assert.equal(manifest.scan.clock_disagreement, true)
  assert.equal(manifest.scan.duplicates, 1)
  assert.equal(manifest.scan.malformed_lines, 1)
  assert.equal(manifest.scan.unsupported_events, 1)
  assert.equal(manifest.scan.incomplete_final_lines, 1)
  assert.equal(manifest.truncated, true)
  assert.deepEqual(await readFile(log), before)
})

macTest('reports absent logs and an unavailable requested snapshot without dummy files', async t => {
  const { diagnosticsRoot, run } = await fixture(t, { collectHealth: async () => { throw new Error('/Users/private/token') } })
  await rm(diagnosticsRoot, { recursive: true })
  const result = await run({ includeSystemHealth: true })
  verifyArchive(result)
  assert.deepEqual(zipNames(result.outputPath).sort(), ['SUMMARY.md', 'manifest.json'])
  assert.deepEqual(result.manifest.missing_sources.find(item => item.id === 'worker-jsonl'),
    { id: 'worker-jsonl', reason: 'missing_directory' })
  assert.deepEqual(result.manifest.collection_errors, [{ source: 'system-health', code: 'snapshot_failed' }])
  assert.doesNotMatch(zipRead(result.outputPath, 'SUMMARY.md').toString(), /Users|token/)
})

macTest('reports an empty selected scope independently from a missing worker source', async t => {
  const { write, run } = await fixture(t)
  await write(event(1))
  const result = await run({ jobId: uuid(9) })
  assert.equal(result.manifest.event_counts.matched, 0)
  assert.equal(result.manifest.sources.find(item => item.id === 'worker-jsonl').status, 'read')
  assert.equal(result.manifest.missing_sources.find(item => item.id === 'worker').reason, 'no_matching_events')
  assert.ok(!zipNames(result.outputPath).includes('timeline.jsonl'))
})

macTest('an active journal publishes only complete lines captured for the export', async t => {
  const ready = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const { write, log, run } = await fixture(t, { collectHealth: () => { ready.resolve(); return resume.promise } })
  await write(event(1))
  const second = line(event(2))
  await appendFile(log, second.slice(0, -3))
  const collecting = run({ includeSystemHealth: true })
  await ready.promise
  await appendFile(log, second.slice(-3) + line(event(3)))
  resume.resolve(null)
  const first = await collecting
  assert.deepEqual(timeline(first.outputPath).map(row => row.sequence), [1])
  assert.equal(first.manifest.scan.incomplete_final_lines, 1)
  assert.deepEqual(timeline((await run({ outputPath: 'second.zip' })).outputPath).map(row => row.sequence), [1, 2, 3])
})

macTest('strict size cap preserves WARN, ERROR and nearby events ahead of unrelated DEBUG', async t => {
  const { write, run } = await fixture(t)
  await write(...Array.from({ length: 60 }, (_, i) => event(i + 10, { level: 'DEBUG', attempt_id: uuid(75),
    attributes: { line: 'frame=100 time=0:00:05 '.repeat(30) } })),
    event(1), event(2, { event: 'source.check.observed', level: 'WARN', attributes: { reason: 'read_hash' } }),
    event(3, { event: 'job.failed', level: 'ERROR', error: { code: 'EIO', message: 'read error' } }))
  const result = await run({ maxBytes: 8192 })
  verifyArchive(result)
  assert.equal(result.manifest.truncated, true)
  const rows = timeline(result.outputPath)
  assert.ok(rows.some(row => row.sequence === 1), 'diagnostic context retained')
  assert.ok(rows.some(row => row.level === 'ERROR'))
  assert.ok(rows.some(row => row.level === 'WARN'))
  assert.ok(rows.length < 63)
})

macTest('the requested snapshot runs the IL-05 API against synthetic providers only', async t => {
  let calls = 0
  const collectHealth = options => {
    calls++
    assert.equal(options.includeLaunchAgent, false)
    const absent = async () => { throw Object.assign(new Error('no fixture file'), { code: 'ENOENT' }) }
    return collectSystemHealth(options, {
      now: () => clock().getTime(),
      process: { pid: 44, platform: 'darwin', arch: 'arm64', versions: { node: '22.12.0' },
        env: {}, uptime: () => 2, memoryUsage: () => ({ rss: 500, heapUsed: 200, heapTotal: 250 }) },
      os: { machine: () => 'arm64', release: () => '25.1.0', uptime: () => 123, cpus: () => [{ model: 'Apple M2' }],
        availableParallelism: () => 1, loadavg: () => [0, 0, 0], totalmem: () => 8 * 1024 ** 3,
        freemem: () => 12, tmpdir: () => '/synthetic', homedir: () => '/synthetic' },
      fs: { stat: absent, statfs: absent },
      command: async executable => {
        if (executable.endsWith('/sw_vers')) return { exitCode: 0, stdout: '26.1\n', stderr: '' }
        if (executable.endsWith('/sysctl')) return { exitCode: 0, stdout: '1\n', stderr: '' }
        return { failure: 'command_spawn_failed', systemCode: 'ENOENT' }
      }
    })
  }
  const { write, run } = await fixture(t, { collectHealth })
  await write(event(1))
  await run()
  assert.equal(calls, 0)
  const result = await run({ outputPath: 'health.zip', includeSystemHealth: true })
  verifyArchive(result)
  assert.equal(calls, 1)
  const health = parsed(result.outputPath, 'system-health.json')
  assert.equal(health.system.macos_version, '26.1')
  assert.equal(health.memory.pressure, 'normal')
  assert.equal(health.collected_at, ts)
  assert.equal(health.process.pid, 44)
  assert.equal(parsed(result.outputPath, 'versions.json').system_health_engine_release, null)
  assert.doesNotMatch(JSON.stringify(health), /synthetic|fixture file/)
})

macTest('re-cleans messages, process output, fields and unknown labels before packaging', async t => {
  const { write, run, diagnosticsRoot } = await fixture(t)
  await write(event(1, { event: 'render.process.output', attributes: {
    process: 'python', stream: 'stderr', line: 'Authorization: Bearer signed-secret',
    environment: 'ONLY_IN_ENV', private: 'private-group', actual_sha256: secretDigest
  } }), event(2, { level: 'ERROR', event: 'job.failed', error: { code: 'EACCES',
    message: 'failed /Users/private/person.txt https://example.invalid/object?sig=private-url only-secret-this-test',
    cause: { message: 'cookie=yes-cookie' } } }), event(3, { event: 'render.props.private-branch' }))
  await writeFile(join(diagnosticsRoot, '.env'), 'ONLY_IN_ENV=private-secret')
  await writeFile(join(diagnosticsRoot, 'extra.jsonl'), line(event(4, { error: { message: 'unapproved-file' } })))
  const result = await run()
  const text = zipNames(result.outputPath).map(name => zipRead(result.outputPath, name).toString()).join('\n')
  assert.doesNotMatch(text, /Authorization|Bearer|signed-secret|ONLY_IN_ENV|\/Users|person\.txt|https:|private-url|only-secret-this-test|yes-cookie|private-branch|unapproved-file|private-group/)
  assert.match(text, /EACCES/)
  assert.ok(!text.includes(secretDigest))
  assert.equal(result.manifest.event_counts.matched, 2)
})

macTest('fences export paths and refuses existing outputs, symlinks and hard-linked logs', async t => {
  const { write, root, diagnosticsRoot, outputRoot, run } = await fixture(t)
  await write(event(1))
  const external = join(root, 'read-nothing.jsonl')
  await writeFile(external, line(event(2)))
  await symlink(external, namedLog(diagnosticsRoot, 2))
  await link(external, namedLog(diagnosticsRoot, 3))
  await assert.rejects(run({ outputPath: '../escaped.zip' }), TypeError)
  await assert.rejects(run({ outputPath: join(root, 'escaped.zip') }), TypeError)
  await symlink(external, join(outputRoot, 'existing.zip'))
  await assert.rejects(run({ outputPath: 'existing.zip' }), { code: 'EEXIST' })
  const result = await run()
  assert.equal(result.manifest.scan.skipped_files, 2)
  assert.deepEqual(timeline(result.outputPath).map(event => event.sequence), [1])
  assert.match(await readFile(external, 'utf8'), new RegExp(uuid(1002)))
  await assert.rejects(run(), { code: 'EEXIST' })
})

test('an inaccessible or unsafe destination fails before collection', async t => {
  const { outputRoot, run } = await fixture(t, { collectHealth: assert.fail })
  await chmod(outputRoot, 0o777)
  await assert.rejects(run({ includeSystemHealth: true }), { code: 'UNSAFE_DIRECTORY' })
  await rm(outputRoot, { recursive: true })
  await assert.rejects(run({ includeSystemHealth: true }), { code: 'ENOENT' })
})

macTest('cancellation before work and during a requested snapshot publishes nothing', async t => {
  const collecting = Promise.withResolvers()
  const { write, run, outputRoot } = await fixture(t, { collectHealth: ({ signal }) => {
    collecting.resolve()
    return new Promise(resolve => signal.addEventListener('abort', () => resolve(null), { once: true }))
  } })
  await write(event(1))
  const pre = new AbortController()
  pre.abort('private reason')
  await assert.rejects(run({ signal: pre.signal }), { name: 'AbortError' })
  const active = new AbortController()
  const result = run({ signal: active.signal, includeSystemHealth: true })
  await collecting.promise
  active.abort('private reason')
  await assert.rejects(result, { name: 'AbortError' })
  assert.deepEqual(await readdir(outputRoot), [])
})

macTest('a symlinked input root is recorded as unavailable and is never read', async t => {
  const { root, diagnosticsRoot, outputRoot } = await fixture(t)
  const alias = join(root, 'alias')
  await symlink(diagnosticsRoot, alias)
  await writeFile(namedLog(diagnosticsRoot), line(event(1)))
  const run = createDiagnosticBundler({ diagnosticsRoot: alias, outputRoot }, { now: clock })
  const result = await run({ outputPath: 'fenced.zip', from, to })
  assert.equal(result.manifest.event_counts.matched, 0)
  assert.equal(result.manifest.missing_sources.find(item => item.id === 'worker-jsonl').reason, 'unsafe_directory')
})

macTest('oversized input lines cannot crowd out later well-formed records', async t => {
  const { log, run } = await fixture(t)
  await writeFile(log, 'x'.repeat(130_000) + '\n' + line(event(1)))
  const result = await run()
  assert.equal(result.manifest.scan.oversized_lines, 1)
  assert.equal(result.manifest.truncated, true)
  assert.deepEqual(timeline(result.outputPath).map(row => row.sequence), [1])
})

macTest('concurrent exports to the same target publish only one complete archive', async t => {
  const { write, run, outputRoot } = await fixture(t)
  await write(event(1))
  const results = await Promise.allSettled([run(), run()])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'EEXIST')
  const result = results.find(result => result.status === 'fulfilled').value
  verifyArchive(result)
  assert.deepEqual(await readdir(outputRoot), ['result.zip'])
})

macTest('render measurements and process correlation survive secondary redaction', async t => {
  const { write, run } = await fixture(t)
  const asset = uuid(43)
  await write(event(1, { event: 'render.media.probed', asset_id: asset,
    attributes: { media_duration_ms: 2090, duration_source: 'container', unapproved_field: 'private' } }),
  event(2, { event: 'render.timeline.calculated',
    attributes: { requested_duration_ms: 2001, calculated_duration_ms: 2000, duration_delta_ms: -1 } }),
  event(3, { event: 'render.process.failed', level: 'WARN',
    attributes: { emitter_pid: 123, process_index: 2, process_outcome: 'cancelled' },
    error: { code: 'RENDER_CANCELLED', message: 'process terminated' } }))
  const rows = timeline((await run()).outputPath)
  assert.deepEqual(rows[0].attributes, { duration_source: 'container', media_duration_ms: 2090 })
  assert.equal(rows[0].asset_id, asset)
  assert.equal(rows[1].attributes.duration_delta_ms, -1)
  assert.equal(rows[2].attributes.emitter_pid, 123)
  assert.equal(rows[2].attributes.process_index, 2)
  assert.equal(rows[2].error.code, 'RENDER_CANCELLED')
})
