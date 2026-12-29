import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { createDiagnostics } from '../apps/worker/diagnostics/logger.mjs'
import { checkSource, verifyPendingSource } from '../apps/worker/source-check.mjs'

const data = Buffer.from('synthetic source bytes')
const path = 'Fixture Clip.mp4'
const sha256 = value => createHash('sha256').update(value).digest('hex')
const systemError = (code, syscall) => Object.assign(new Error(code + ': /fixture/private.mov'), { code, syscall })
const localFiles = { realpath, stat, createReadStream }

async function fixture(t, overrides = {}) {
  const area = await mkdtemp(join(await realpath(tmpdir()), 'studio-source-diagnostics-'))
  const media = join(area, 'media')
  const directory = join(area, 'logs')
  const projectId = randomUUID()
  const asset = { id: randomUUID(), path, sha256: sha256(data), size: data.length, ...overrides }
  const log = createDiagnostics({ directory, level: 'TRACE' })
  t.after(async () => {
    await log.close()
    await rm(area, { recursive: true, force: true })
  })
  await mkdir(media)
  const reports = []
  const request = async (route, body) => {
    assert.equal(route, 'source-report')
    assert.deepEqual(Object.keys(body).sort(), ['attemptId', 'projectId', 'result', 'sourceId'])
    reports.push(body)
  }
  const attempt = ({ attemptId = randomUUID(), send = request, root = media, ...options } = {}) => verifyPendingSource(
    root, send, { asset, projectId, attemptId }, { log, ...options }
  )
  const events = async () => {
    await log.close()
    const files = (await readdir(directory)).filter(name => name.endsWith('.jsonl')).sort()
    const contents = await Promise.all(files.map(name => readFile(join(directory, name), 'utf8')))
    return contents.join('').trimEnd().split('\n').filter(Boolean).map(line => JSON.parse(line))
  }
  return { area, media, directory, file: join(media, path), asset, projectId, log, reports, request, attempt, events }
}

function event(events, name, step) {
  return events.find(item => item.event === name && (!step || step === item.attributes.source_step))
}

function reason(events, code, result) {
  const item = events.find(item => item.event === 'source.check.resolved' && item.attributes.source_reason === code)
  assert.ok(item, code)
  assert.equal(item.attributes.result, result)
  assert.ok(Number.isFinite(item.duration_ms) && item.duration_ms >= 0)
  return item
}

test('root diagnostics separates an unconfigured path from a missing directory', async t => {
  const f = await fixture(t)
  await f.attempt({ root: join(f.area, 'absent') })
  assert.equal(await checkSource(undefined, f.asset, undefined, undefined, { log: f.log }), 'unavailable')
  const events = await f.events()
  assert.deepEqual(f.reports.map(report => report.result), ['unavailable'])
  assert.equal(reason(events, 'MEDIA_ROOT_MISSING', 'unavailable').error.code, 'ENOENT')
  const root = events.filter(item => item.event === 'source.check.stage' && item.attributes.source_step === 'root_realpath')
  assert.deepEqual(root.map(item => [item.attributes.root_configured, item.attributes.outcome]), [
    [true, 'started'], [true, 'failed'], [false, 'started'], [false, 'failed']
  ])
})

test('a late heartbeat rejection cannot report lease loss after the final source report', async t => {
  const f = await fixture(t)
  const heartbeat = Promise.withResolvers()
  const send = async (route, body) => {
    await f.request(route, body)
    if (body.result === 'checking') return heartbeat.promise
    assert.equal(body.result, 'waiting')
    heartbeat.reject(Object.assign(new Error('Rejected heartbeat'), { status: 409 }))
    return { status: 'waiting' }
  }
  await f.attempt({ send, wait: async () => {} })
  assert.deepEqual(f.reports.map(report => report.result), ['checking', 'waiting'])
  const logged = await f.events()
  assert.ok(event(logged, 'source.report.completed'))
  assert.equal(event(logged, 'source.check.lease_lost'), undefined)
})

test('a source that appears later is correlated by source and project across distinct attempts', async t => {
  const f = await fixture(t)
  const first = randomUUID()
  const second = randomUUID()
  await f.attempt({ attemptId: first })
  await writeFile(f.file, data)
  await f.attempt({ attemptId: second })
  const events = await f.events()
  assert.deepEqual(f.reports.map(report => [report.attemptId, report.result]), [[first, 'waiting'], [second, 'ready']])
  const missing = reason(events, 'SOURCE_NOT_FOUND', 'waiting')
  assert.equal(missing.attempt_id, first)
  assert.equal(missing.error.code, 'ENOENT')
  assert.equal(missing.attributes.source_step, 'source_realpath')
  for (const item of events) {
    assert.equal(item.source_id, f.asset.id)
    assert.equal(item.project_id, f.projectId)
    assert.ok(item.attempt_id === first || item.attempt_id === second)
  }
  assert.equal(reason(events, 'SOURCE_CHECK_READY', 'ready').attempt_id, second)
  const hash = event(events, 'source.hash.compared')
  assert.equal(hash.attributes.expected_sha256, f.asset.sha256)
  assert.equal(hash.attributes.actual_sha256, sha256(data))
  assert.equal(hash.attributes.hash_matches, true)
  assert.ok(hash.duration_ms >= 0)
  assert.equal(event(events, 'source.read.completed').attributes.read_bytes, data.length)
  assert.equal(event(events, 'source.check.stage', 'root_stat').attributes.root_is_directory, true)
  assert.equal(event(events.filter(item => item.attempt_id === second), 'source.check.stage', 'source_realpath').attributes.inside_media_root, true)
  assert.deepEqual(events.filter(item => item.event === 'source.report.completed').map(item => item.attributes.result), ['waiting', 'ready'])
  assert.equal(JSON.stringify(events).includes(path), false)
})

test('smaller, larger and same-size corrupt files yield the existing status and distinct evidence', async t => {
  const cases = [
    { content: data.subarray(0, 5), result: 'waiting', code: 'SOURCE_SIZE_INCOMPLETE', comparison: 'smaller' },
    { content: Buffer.concat([data, Buffer.from('x')]), result: 'changed', code: 'SOURCE_SIZE_MISMATCH', comparison: 'larger' },
    { content: Buffer.alloc(data.length, 'x'), result: 'changed', code: 'SOURCE_HASH_MISMATCH', comparison: 'equal' }
  ]
  for (const { content, result, code, comparison } of cases) {
    await t.test(code, async child => {
      const f = await fixture(child)
      await writeFile(f.file, content)
      await f.attempt()
      const events = await f.events()
      reason(events, code, result)
      assert.deepEqual(f.reports.map(report => report.result), [result])
      const before = event(events, 'source.check.stage', 'source_stat_before')
      assert.equal(before.attributes.expected_bytes, data.length)
      assert.equal(before.attributes.actual_bytes, content.length)
      assert.equal(before.attributes.comparison, comparison)
      assert.ok(before.duration_ms >= 0)
      assert.equal(event(events, 'source.check.started').attributes.expected_sha256, f.asset.sha256)
      const hash = event(events, 'source.hash.compared')
      if (comparison === 'equal') {
        assert.equal(hash.attributes.actual_sha256, sha256(content))
        assert.equal(hash.attributes.hash_matches, false)
      } else {
        assert.equal(hash, undefined)
        assert.equal(event(events, 'source.read.started'), undefined)
      }
    })
  }
})

test('a directory and an escaping symlink are rejected before any stream is opened', async t => {
  for (const external of [false, true]) {
    await t.test(external ? 'symlink outside the root' : 'directory masquerading as a file', { skip: external && process.platform === 'win32' && 'ссылки требуют прав администратора' }, async child => {
      const f = await fixture(child)
      if (external) {
        const outside = join(f.area, 'outside.mp4')
        await writeFile(outside, data)
        await symlink(outside, f.file)
      } else {
        await mkdir(f.file)
      }
      const noRead = { ...localFiles, createReadStream: () => assert.fail('Opened an invalid source') }
      await f.attempt({ files: noRead })
      const events = await f.events()
      reason(events, external ? 'SOURCE_OUTSIDE_MEDIA_ROOT' : 'SOURCE_NOT_REGULAR_FILE', 'unavailable')
      assert.deepEqual(f.reports.map(report => report.result), ['unavailable'])
      assert.equal(event(events, 'source.read.started'), undefined)
      if (external) assert.equal(event(events, 'source.check.stage', 'source_realpath').attributes.inside_media_root, false)
      else assert.equal(event(events, 'source.check.stage', 'source_stat_before').attributes.is_regular_file, false)
    })
  }
})

test('a changed descriptor identity is reported before reading or hashing source bytes', async t => {
  const f = await fixture(t)
  await writeFile(f.file, data)
  await f.attempt({ files: {
    async stat(pathname) {
      const current = await stat(pathname)
      if (pathname === f.file) current.ino = 1 // «+1» на Windows теряется: номера файлов там больше 2^53
      return current
    }
  } })
  const events = await f.events()
  assert.equal(reason(events, 'SOURCE_CHANGED_DURING_READ', 'waiting').error.code, 'EAGAIN')
  assert.equal(event(events, 'source.read.failed').attributes.read_bytes, 0)
  assert.equal(event(events, 'source.hash.compared'), undefined)
  assert.deepEqual(f.reports.map(report => report.result), ['waiting'])
})

test('a real read detects mtime and inode changes without replacing the waiting status', { skip: process.platform === 'win32' && 'Windows не даёт подменить открытый файл' }, async t => {
  const f = await fixture(t)
  await writeFile(f.file, data)
  const replacement = join(f.media, 'replacement.mp4')
  await writeFile(replacement, data)
  await utimes(replacement, new Date(1000), new Date(1000))
  const files = {
    ...localFiles,
    async *createReadStream(file, options) {
      let first = true
      for await (const chunk of createReadStream(file, { ...options, highWaterMark: 3 })) {
        if (first) {
          first = false
          await rename(replacement, file)
        }
        yield chunk
      }
    }
  }
  await f.attempt({ files })
  const events = await f.events()
  const changed = reason(events, 'SOURCE_CHANGED_DURING_READ', 'waiting')
  assert.equal(changed.attributes.mtime_changed, true)
  assert.equal(changed.attributes.file_id_changed, true)
  assert.equal(changed.attributes.size_changed, false)
  assert.equal(event(events, 'source.hash.compared').attributes.hash_matches, true)
  assert.deepEqual(f.reports.map(report => report.result), ['waiting'])
})

test('a synthetic early EOF preserves waiting and records the actual number of bytes', async t => {
  const f = await fixture(t)
  await writeFile(f.file, data)
  const files = { ...localFiles, async *createReadStream() { yield data.subarray(0, 4) } }
  await f.attempt({ files })
  const events = await f.events()
  assert.equal(reason(events, 'SOURCE_READ_INCOMPLETE', 'waiting').attributes.read_bytes, 4)
  assert.equal(event(events, 'source.read.completed').attributes.read_incomplete, true)
  assert.equal(event(events, 'source.hash.compared'), undefined)
})

test('simulated OS errors retain errno, the failing read stage and progress', async t => {
  const cases = [
    ['EIO', 'unavailable', 'SOURCE_READ_FAILED'],
    ['EACCES', 'unavailable', 'SOURCE_ACCESS_DENIED'],
    ['EPERM', 'unavailable', 'SOURCE_ACCESS_DENIED'],
    ['EAGAIN', 'waiting', 'SOURCE_READ_FAILED'],
    ['ETIMEDOUT', 'waiting', 'SOURCE_READ_TIMEOUT']
  ]
  for (const [code, status, cause] of cases) {
    await t.test(code, async child => {
      const f = await fixture(child)
      await writeFile(f.file, data)
      const files = { ...localFiles, async *createReadStream() {
        yield data.subarray(0, 5)
        throw systemError(code, 'read')
      } }
      await f.attempt({ files })
      const events = await f.events()
      const failure = reason(events, cause, status)
      assert.equal(failure.attributes.source_step, 'source_read')
      assert.equal(failure.error.code, code)
      assert.equal(failure.error.syscall, 'read')
      const read = event(events, 'source.read.failed')
      assert.equal(read.attributes.read_bytes, 5)
      assert.equal(read.attributes.read_incomplete, true)
      assert.equal(read.attributes.read_aborted, false)
      assert.equal(read.error.code, code)
      assert.ok(read.duration_ms >= 0)
      assert.doesNotMatch(JSON.stringify(events), /private\.mov/)
      assert.deepEqual(f.reports.map(report => report.result), [status])
    })
  }
})

test('root and source path access failures preserve their distinct stages and system codes', async t => {
  const cases = [[true, 'MEDIA_ROOT_INACCESSIBLE', 'root_realpath'], [false, 'SOURCE_ACCESS_DENIED', 'source_realpath']]
  for (const [root, diagnostic, step] of cases) {
    await t.test(step, async child => {
      const f = await fixture(child)
      await writeFile(f.file, data)
      const files = { ...localFiles, async realpath(input) {
        if (root || input === f.file) throw systemError('EACCES', 'realpath')
        return realpath(input)
      } }
      await f.attempt({ files })
      const result = reason(await f.events(), diagnostic, 'unavailable')
      assert.equal(result.attributes.source_step, step)
      assert.equal(result.error.code, 'EACCES')
    })
  }
})

test('AbortSignal cancels an actual read and prevents a report', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  await writeFile(f.file, data)
  const stop = new AbortController()
  const files = {
    ...localFiles,
    async *createReadStream(file, options) {
      for await (const chunk of createReadStream(file, { ...options, highWaterMark: 3 })) {
        yield chunk
        stop.abort()
      }
    }
  }
  await f.attempt({ files, shutdown: stop.signal })
  const events = await f.events()
  assert.deepEqual(f.reports, [])
  const read = event(events, 'source.read.failed')
  assert.equal(read.attributes.read_bytes, 3)
  assert.equal(read.attributes.read_aborted, true)
  assert.equal(read.attributes.source_reason, 'SOURCE_CHECK_ABORTED')
  assert.equal(read.error.code, 'ABORT_ERR')
  assert.equal(event(events, 'source.check.aborted').attributes.source_reason, 'SOURCE_CHECK_ABORTED')
})

test('a rejected heartbeat aborts reading while a rejected final report distinguishes the local result', { timeout: 5000 }, async t => {
  await t.test('heartbeat rejects attempt', async child => {
    const f = await fixture(child)
    await writeFile(f.file, data)
    const opened = Promise.withResolvers()
    const files = { ...localFiles, async *createReadStream(file, { signal }) {
      opened.resolve()
      await delay(4000, undefined, { signal })
      yield data
    } }
    const wait = async () => opened.promise
    const send = async (route, body) => {
      await f.request(route, body)
      assert.equal(body.result, 'checking')
      throw Object.assign(new Error('Attempt expired'), { status: 409, code: 'HTTP_ERROR' })
    }
    await assert.rejects(f.attempt({ files, wait, send }), { code: 'ABORT_ERR' })
    const events = await f.events()
    const lease = event(events, 'source.check.lease_lost')
    assert.equal(lease.attributes.http_status, 409)
    assert.equal(lease.attributes.source_step, 'source_heartbeat')
    assert.equal(event(events, 'source.check.aborted').attributes.source_reason, 'SOURCE_LEASE_LOST')
    assert.equal(event(events, 'source.read.failed').attributes.read_aborted, true)
    assert.equal(event(events, 'source.report.started'), undefined)
    assert.deepEqual(f.reports.map(report => report.result), ['checking'])
  })
  await t.test('server rejects a locally successful result', async child => {
    const f = await fixture(child)
    await writeFile(f.file, data)
    const send = async (route, body) => {
      await f.request(route, body)
      throw Object.assign(new Error('Attempt expired'), { status: 409, code: 'HTTP_ERROR' })
    }
    await assert.rejects(f.attempt({ send }), { status: 409 })
    const events = await f.events()
    reason(events, 'SOURCE_CHECK_READY', 'ready')
    assert.equal(event(events, 'source.report.failed').attributes.result, 'ready')
    assert.equal(event(events, 'source.report.failed').attributes.http_status, 409)
    assert.equal(event(events, 'source.check.lease_lost').attributes.source_step, 'source_report')
    assert.equal(event(events, 'source.report.completed'), undefined)
  })
})

test('mock API recovery is visible at heartbeat and a failed final report is not retried locally', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  await writeFile(f.file, data)
  const opened = Promise.withResolvers()
  const recovered = Promise.withResolvers()
  let beats = 0
  const files = { ...localFiles, async *createReadStream() {
    opened.resolve()
    await recovered.promise
    yield data
  } }
  const wait = async (ms, _, { signal }) => {
    assert.equal(ms, 15000)
    await opened.promise
    if (beats >= 2) await delay(4000, undefined, { signal })
  }
  const send = async (route, body) => {
    await f.request(route, body)
    if (body.result === 'checking') {
      if (++beats === 1) throw systemError('ECONNRESET', 'connect')
      recovered.resolve()
      return
    }
    throw systemError('ETIMEDOUT', 'connect')
  }
  const first = randomUUID()
  const second = randomUUID()
  await assert.rejects(f.attempt({ files, wait, send, attemptId: first }), { code: 'ETIMEDOUT' })
  await f.attempt({ attemptId: second })
  const events = await f.events()
  assert.equal(event(events, 'heartbeat.failed').error.code, 'ECONNRESET')
  assert.equal(event(events, 'heartbeat.recovered').attributes.consecutive_failures, 1)
  assert.equal(event(events, 'source.report.failed').error.code, 'ETIMEDOUT')
  assert.equal(event(events, 'source.report.failed').attempt_id, first)
  assert.equal(event(events, 'source.report.completed').attempt_id, second)
  assert.deepEqual(f.reports.map(report => [report.attemptId, report.result]), [
    [first, 'checking'], [first, 'checking'], [first, 'ready'], [second, 'ready']
  ])
})

test('read progress is aggregated at five-second intervals', async t => {
  const f = await fixture(t)
  await writeFile(f.file, data)
  let clock = 0
  const files = { ...localFiles, async *createReadStream() {
    for (let i = 0; i < data.length; i++) {
      clock += 1000
      yield data.subarray(i, i + 1)
    }
  } }
  await f.attempt({ files, now: () => clock })
  const events = await f.events()
  assert.deepEqual(events.filter(item => item.event === 'source.read.progress').map(item => item.attributes.read_bytes), [5, 10, 15, 20])
  assert.equal(event(events, 'source.read.completed').attributes.read_bytes, data.length)
  assert.equal(event(events, 'source.read.completed').duration_ms, data.length * 1000)
})

test('a broken diagnostics directory does not affect source validation or API reporting', async t => {
  const f = await fixture(t)
  const broken = join(f.area, 'existing-file')
  await writeFile(f.file, data)
  await writeFile(broken, 'unrelated fixture')
  let failures = 0
  const log = createDiagnostics({ directory: broken, onError: () => { failures++ } })
  try {
    await f.attempt({ log })
    assert.deepEqual(f.reports.map(report => report.result), ['ready'])
    assert.equal(await log.close(), false)
    assert.equal(failures, 1)
    assert.equal(await readFile(broken, 'utf8'), 'unrelated fixture')
  } finally {
    await log.close()
  }
})


test('a file that grows after EOF records the post-read size and stays waiting', async t => {
  const f = await fixture(t)
  await writeFile(f.file, data)
  const files = {
    ...localFiles,
    async *createReadStream(file, options) {
      yield* createReadStream(file, options)
      await appendFile(file, 'x')
    }
  }
  await f.attempt({ files })
  const events = await f.events()
  const changed = reason(events, 'SOURCE_CHANGED_DURING_READ', 'waiting')
  assert.equal(changed.attributes.size_changed, true)
  assert.equal(event(events, 'source.check.stage', 'source_stat_after').attributes.actual_bytes, data.length + 1)
  assert.equal(event(events, 'source.read.completed').attributes.read_bytes, data.length)
})

test('a resolved root that is not a directory retains the original unavailable status', async t => {
  const f = await fixture(t)
  const fileRoot = join(f.area, 'file-root')
  await writeFile(fileRoot, 'file')
  await f.attempt({ root: fileRoot })
  const events = await f.events()
  assert.equal(reason(events, 'MEDIA_ROOT_NOT_DIRECTORY', 'unavailable').error.code, process.platform === 'win32' ? 'ENOENT' : 'ENOTDIR')
  assert.equal(event(events, 'source.check.stage', 'root_stat').attributes.root_is_directory, false)
  assert.deepEqual(f.reports.map(report => report.result), ['unavailable'])
})

test('source digest fields only accept hashes and still suppress known secrets', async t => {
  const f = await fixture(t)
  const directory = join(f.area, 'privacy')
  const secret = 'a'.repeat(64)
  const log = createDiagnostics({ directory, secrets: [secret] })
  log.emit('DEBUG', 'source.hash.compared', { attributes: {
    expected_sha256: secret, actual_sha256: 'https://example.invalid/?key=secret', hash_matches: false
  } })
  assert.equal(await log.close(), true)
  const [file] = await readdir(directory)
  const entry = JSON.parse(await readFile(join(directory, file), 'utf8'))
  assert.deepEqual(entry.attributes, { hash_matches: false })
})
