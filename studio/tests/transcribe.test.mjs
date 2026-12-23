import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { transcriptPath } from '../packages/contracts/transcript.mjs'
import { prepareTranscript, whisperSettings } from '../apps/worker/transcribe.mjs'
import { verifyPendingSource } from '../apps/worker/source-check.mjs'
import { createHash } from 'node:crypto'

const projectId = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const attemptId = '0d6f5a2e-9c1b-4f7e-8a3d-6b2c1e9f4a70'
const bytes = Buffer.from('видео')
const asset = { id: '791ef3fa-e37d-4b22-a206-b645c7560c70', path: 'ролик.mp4', size: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex') }
const words = [{ word: 'Привет', start: 0, end: 0.4, probability: 0.9 }]
const signal = new AbortController().signal

async function media(t) {
  const folder = await mkdtemp(join(tmpdir(), 'studio-transcribe-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  await writeFile(join(folder, asset.path), bytes)
  return folder
}
const config = folder => ({ media: folder, root: '/repo', whisper: { python: 'python' },
  env: { STUDIO_WORKER_TOKEN: 'secret', STUDIO_DRIVE_CLIENT_SECRET: 'secret', PATH: 'x' } })
const heard = result => async (_settings, args) => writeFile(args[args.indexOf('--out') + 1], JSON.stringify(result))

test('the transcript is written once next to the project sources, without builder secrets', async t => {
  const folder = await media(t)
  let calls = 0
  const run = async (settings, args, options) => {
    calls++
    assert.deepEqual(options.env, { PATH: 'x' })
    await heard({ language: 'ru', duration: 1, text: 'Привет', words })(settings, args)
  }
  assert.equal(await prepareTranscript(config(folder), { projectId, asset }, { signal, run }), 'ready')
  const file = join(folder, ...transcriptPath(projectId, asset.id).split('/'))
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')),
    { schemaVersion: 1, sourceSha256: asset.sha256, language: 'ru', duration: 1, words })
  assert.equal(await prepareTranscript(config(folder), { projectId, asset }, { signal, run }), 'exists')
  assert.equal(calls, 1)
  assert.deepEqual(await readdir(join(file, '..')), [asset.id + '.json'])
})

test('a broken result leaves no file, and without faster-whisper nothing runs', async t => {
  const folder = await media(t)
  await assert.rejects(prepareTranscript(config(folder), { projectId, asset }, { signal, run: heard({ words: [{ word: 'а' }] }) }))
  assert.deepEqual(await readdir(folder), [asset.path])
  assert.equal(await prepareTranscript({ ...config(folder), whisper: null }, { projectId, asset }, { signal }), 'off')
})

test('the source stays in checking while speech is transcribed, and a failure still leaves it ready', async t => {
  const folder = await media(t)
  const reports = []
  const request = async (_path, body) => { reports.push(body.result) }
  let beats = 0
  const wait = async () => { if (++beats > 2) await new Promise(resolve => setTimeout(resolve, 5)) }
  await verifyPendingSource(folder, request, { projectId, attemptId, asset }, { wait, onReady: async source => {
    assert.deepEqual(source, { projectId, asset })
    assert.ok(!reports.includes('ready'))
    await new Promise(resolve => setTimeout(resolve, 20))
    throw new Error('нет модели')
  } })
  assert.equal(reports.at(-1), 'ready')
  assert.ok(reports.filter(item => item === 'checking').length >= 2)
})

test('faster-whisper is found beside the builder settings on Windows and in tools/venv on Mac', () => {
  const find = (env, platform, exists) => whisperSettings(env, 'tools-python', { platform, home: '/home', exists: () => exists })
  assert.equal(find({}, 'win32', false), null)
  assert.match(find({}, 'win32', true).python, /whisper[\\/]venv[\\/]Scripts[\\/]python\.exe$/)
  assert.equal(find({}, 'darwin', false).python, 'tools-python')
  assert.equal(find({ STUDIO_WHISPER_PYTHON: 'own' }, 'win32', false).python, 'own')
  assert.equal(find({ STUDIO_TRANSCRIBE: '0' }, 'darwin', true), null)
})
