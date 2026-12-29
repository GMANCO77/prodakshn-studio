import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { finalName, folderReady, readDriveId, saveToDriveFolder } from '../apps/worker/drive-folder.mjs'
import { canExport, createTransport } from '../apps/worker/transport.mjs'
import { dispatch } from '../apps/web/server/dispatch.mjs'

const now = new Date(2026, 11, 24, 9, 5)
const signal = new AbortController().signal
const realId = '12h-HV9my0CbI6ZvPa0c8boNZC3ZZs6rg'

async function area(t) {
  const media = await mkdtemp(join(tmpdir(), 'studio-final-'))
  t.after(() => rm(media, { recursive: true, force: true }))
  const file = join(media, 'result.mp4')
  await writeFile(file, 'готовый ролик')
  return { media, file, size: Buffer.byteLength('готовый ролик') }
}

test('the final is named after the project and stays a valid Windows file name', () => {
  assert.equal(finalName('Рилс: осень?', now), 'Рилс осень — 2026-12-24 09-05')
  assert.equal(finalName('../..\\секрет.', now), '.. .. секрет — 2026-12-24 09-05')
  assert.equal(finalName(null, now), 'Ролик — 2026-12-24 09-05')
  assert.equal(finalName(' ... ', now), 'Ролик — 2026-12-24 09-05')
})

test('the final waits for Google Drive and never replaces a file that is already there', async t => {
  const { media, file, size } = await area(t)
  const folder = join(media, 'Финалы')
  const first = 'Рилс — 2026-12-24 09-05.mp4'
  await mkdir(folder)
  await writeFile(join(folder, first), 'чужой')
  const answers = [null, 'local-123456789012', realId]
  const waits = []
  const id = await saveToDriveFolder({ media, title: 'Рилс', file, size, signal, now, driveId: async () => answers.shift(), wait: async ms => { waits.push(ms) } })
  assert.equal(id, realId)
  assert.deepEqual(waits, [2000, 2000])
  assert.equal(await readFile(join(folder, first), 'utf8'), 'чужой')
  assert.equal(await readFile(join(folder, 'Рилс — 2026-12-24 09-05 (2).mp4'), 'utf8'), 'готовый ролик')
})

test('an unsent final stays in the folder and the reason is clear', async t => {
  const { media, file, size } = await area(t)
  let time = 0
  await assert.rejects(saveToDriveFolder({ media, title: 'Рилс', file, size, signal, now, limitMs: 4000, driveId: async () => 'local-1', wait: async ms => { time += ms }, clock: () => time }), /ещё не отправил/)
  assert.deepEqual(await readdir(join(media, 'Финалы')), ['Рилс — 2026-12-24 09-05.mp4'])
  await assert.rejects(saveToDriveFolder({ media, title: 'Рилс', file, size: 1e18, signal, now, driveId: async () => realId, wait: async () => {} }), /не хватает места/)
})

test('a cancelled copy leaves no half-written final', async t => {
  const { media, file, size } = await area(t)
  await assert.rejects(saveToDriveFolder({ media, title: 'Рилс', file, size, signal: AbortSignal.abort(), now, driveId: async () => realId, wait: async () => {} }))
  assert.deepEqual(await readdir(join(media, 'Финалы')), [])
})

test('a builder takes finals only with keys or a running Google Drive', async t => {
  const { media, file, size } = await area(t)
  const env = { STUDIO_MEDIA_ROOT: media }
  assert.equal(await canExport(env, async () => realId), true)
  assert.equal(await canExport(env, async () => null), false)
  assert.equal(await canExport({}, async () => realId), false)
  assert.equal(await folderReady(media, async () => 'local-123456789012'), false)
  const keys = Object.fromEntries(['CLIENT_ID', 'CLIENT_SECRET', 'REFRESH_TOKEN', 'FOLDER_ID'].map(key => ['STUDIO_DRIVE_' + key, 'x']))
  assert.equal(await canExport(keys, async () => null), true)

  const events = []
  const log = { emit: (level, event, data) => events.push({ event, ...data }) }
  const offline = () => { throw new Error('no network calls expected') }
  const job = { id: 'job', attemptId: 'attempt', title: 'Рилс' }
  const make = driveId => createTransport({ env, media }, log, offline, { driveId, wait: async () => {} })
  assert.equal(await make(async () => realId).publishDrive({}, job, file, size, signal), realId)
  assert.equal(events[0].attributes.operation, 'drive.folder')
  await assert.rejects(make(async () => null).publishDrive({}, job, file, size, signal), /не запущен/)
})

test('the Mac reads the Google Drive number from the file attribute', async () => {
  const read = stdout => readDriveId('/Диск/Финалы', 'darwin', async path => { assert.equal(path, '/Диск/Финалы'); return { stdout } })
  assert.equal(await read(realId + '\n'), realId)
  assert.equal(await read('\n'), null)
  assert.equal(await readDriveId('/x', 'darwin', async () => { throw new Error('No such xattr') }), null)
  assert.equal(await readDriveId('/x', 'linux', async () => ({ stdout: realId })), null)
})

test('a builder with keys prefers the shared folder and uses the keys only when the folder fails', async t => {
  const { media, file, size } = await area(t)
  const env = Object.fromEntries(['CLIENT_ID', 'CLIENT_SECRET', 'REFRESH_TOKEN', 'FOLDER_ID'].map(key => ['STUDIO_DRIVE_' + key, 'x']))
  const job = { id: 'job', attemptId: 'attempt', title: 'Рилс' }
  const calls = []
  const google = async (url, options) => {
    const host = new URL(url).hostname
    calls.push(host === 'oauth2.googleapis.com' ? 'oauth' : options.method)
    if (host === 'oauth2.googleapis.com') return Response.json({ access_token: 'x' })
    if (options.method === 'POST') return new Response(null, { headers: { location: 'https://www.googleapis.com/upload' } })
    for await (const chunk of options.body) assert.ok(chunk.length)
    return Response.json({ size, id: 'by-keys' })
  }
  let time = 0
  const publish = (driveId, sign = signal, wait = async ms => { time += ms }) =>
    createTransport({ env, media }, { emit() {} }, google, { driveId, wait, clock: () => time }).publishDrive({}, job, file, size, sign)
  const finals = () => readdir(join(media, 'Финалы')).catch(() => [])

  assert.equal(await publish(async () => realId), realId)
  assert.deepEqual(calls, [])
  assert.equal((await finals()).length, 1)

  assert.equal(await publish(async () => null), 'by-keys')
  assert.deepEqual(calls, ['oauth', 'POST', 'PUT'])
  assert.equal((await finals()).length, 1)

  calls.length = 0
  time = 0
  // Номер каждый раз читается 5 секунд, но всё ожидание вместе — не дольше 10 минут и последней попытки.
  const slow = async path => { if (path === media) return realId; time += 5000; return null }
  assert.equal(await publish(slow), 'by-keys')
  assert.ok(time >= 10 * 60_000 && time <= 10 * 60_000 + 7000, String(time))
  assert.deepEqual(calls, ['oauth', 'POST', 'PUT'])
  assert.equal((await finals()).length, 2)

  calls.length = 0
  const stopped = new AbortController()
  await assert.rejects(publish(async path => { if (path !== media) stopped.abort(); return path === media ? realId : null }, stopped.signal,
    async () => stopped.signal.throwIfAborted()))
  assert.deepEqual(calls, [])
})

test('the server adds the project title only to finals, and a missing title does not block one', async () => {
  const engineReleaseId = 'c'.repeat(40)
  const claim = async (profile, projectTitle) => {
    const store = { worker: async () => ({ id: 'w' }), projectTitle, rpc: async () => ({ job: { id: 'j', profile, revision: { projectId: 'p' } } }) }
    const response = await dispatch(new Request('https://studio.example/api/v1/worker/jobs/claim', {
      method: 'POST', headers: { authorization: 'Bearer fixture' }, body: JSON.stringify({ engineReleaseId, sourceChecks: true, canExport: true })
    }), store)
    assert.equal(response.status, 200)
    return (await response.json()).job.title
  }
  assert.equal(await claim('final', async id => 'Проект ' + id), 'Проект p')
  assert.equal(await claim('final', async () => { throw new Error('down') }), null)
  assert.equal(await claim('preview', async () => 'лишнее'), undefined)
})
