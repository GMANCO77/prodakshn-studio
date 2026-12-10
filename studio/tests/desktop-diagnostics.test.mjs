import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDesktopDiagnostics, createDesktopLogWriter } from '../apps/desktop/diagnostics.mjs'

const session = 'e7d69404-b5d2-49bd-a126-3ed4279d00a7'
const record = i => JSON.stringify({ sequence: i }) + '\n'

async function temp(t) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-diagnostics-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('serializes concurrent writes, rotates whole records and retains only recent log files', async t => {
  const directory = await temp(t)
  await writeFile(join(directory, 'unrelated.txt'), 'keep')
  const writer = createDesktopLogWriter(directory, session, { maxFileBytes: Buffer.byteLength(record(1)) * 2, maxFiles: 2 })
  try {
    await Promise.all([1, 2, 3, 4, 5].map(i => writer.write(record(i))))
  } finally {
    await writer.close()
  }
  const files = (await readdir(directory)).sort()
  assert.deepEqual(files, ['desktop-' + session + '-2.jsonl', 'desktop-' + session + '-3.jsonl', 'unrelated.txt'])
  assert.equal(await readFile(join(directory, files[0]), 'utf8'), record(3) + record(4))
  assert.equal(await readFile(join(directory, files[1]), 'utf8'), record(5))
})

test('refuses an oversized record and drops excess writes while the sink is busy', async t => {
  const directory = await temp(t)
  const writer = createDesktopLogWriter(directory, session, { maxFileBytes: 40, maxPending: 1 })
  try {
    const first = writer.write(record(1))
    await assert.rejects(writer.write(record(2)), /limit/)
    await first
    await assert.rejects(writer.write('x'.repeat(41)), /limit/)
    await writer.write(record(3))
  } finally {
    await writer.close()
  }
  assert.equal(await readFile(join(directory, 'desktop-' + session + '-1.jsonl'), 'utf8'), record(1) + record(3))
})

test('keeps a stable installation identifier and omits paths and raw errors before writing', async t => {
  const profile = await temp(t)
  for (let i = 0; i < 2; i++) {
    const logger = await createDesktopDiagnostics(profile)
    try {
      assert.equal(await logger.record('WARN', 'source_import.failed', {
        error: new Error('C:/private/asset.mov'), attributes: { file: 'C:/private/asset.mov' }
      }), true)
    } finally {
      await logger.close()
    }
  }
  const directory = join(profile, 'diagnostics')
  const files = (await readdir(directory)).filter(name => name.endsWith('.jsonl'))
  assert.equal(files.length, 2)
  const entries = await Promise.all(files.map(async name => {
    const line = await readFile(join(directory, name), 'utf8')
    assert.doesNotMatch(line, /private|asset\.mov/)
    return JSON.parse(line)
  }))
  assert.equal(entries[0].device_id, entries[1].device_id)
  assert.notEqual(entries[0].session_id, entries[1].session_id)
})

test('a filesystem error leaves the desktop diagnostic logger usable by callers', async t => {
  const profile = await temp(t)
  await writeFile(join(profile, 'diagnostics'), 'fixture file blocks the directory')
  const logger = await createDesktopDiagnostics(profile)
  assert.equal(await logger.record('INFO', 'app.started'), false)
  await logger.close()
})
