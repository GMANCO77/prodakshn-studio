import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { CommandError, createCommands, NotSignedIn, readObject, writeObject } from '../apps/desktop/commands.mjs'
import { transcriptFolder } from '../packages/contracts/transcript.mjs'
import { durationFile, sourceTimingFile } from '../apps/desktop/duration.mjs'

const projectId = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const sourceId = '791ef3fa-e37d-4b22-a206-b645c7560c70'
const revisionId = '0d6f5a2e-9c1b-4f7e-8a3d-6b2c1e9f4a70'
const draft = {
  schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId: 'a'.repeat(40),
  compositionId: 'studio-vox', styleId: 'vox', sourceAssetId: sourceId,
  assets: [{ id: sourceId, path: 'Исходники/служебный.mp4', sha256: 'd'.repeat(64), size: 120 }],
  cut: { segments: [{ start: 0, end: 2 }] }, captions: [], inserts: [], audioCues: []
}
const workers = [
  { engineReleaseId: 'c'.repeat(40), lastSeen: '2026-12-01T10:00:00Z' },
  { engineReleaseId: 'b'.repeat(40), lastSeen: '2026-12-02T10:00:00Z' }
]

async function setup({ card = draft, brief = 'Субтитры снизу, стиль VOX', api } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'studio-commands-'))
  const draftDir = join(root, 'draft')
  const mediaRoot = join(root, 'media')
  await mkdir(draftDir)
  await mkdir(join(mediaRoot, 'Клиенты', 'анна'), { recursive: true })
  await writeFile(join(draftDir, 'studio-revision.json'), typeof card === 'string' ? card : JSON.stringify(card))
  const posts = []
  const state = { projects: [{ id: projectId, title: 'Замер', brief }], workers,
    revisions: [{ id: revisionId, project_id: projectId }, { id: 'old', project_id: projectId }] }
  const fakeApi = api ?? (async (path, init = {}) => {
    if (path === 'state') return state
    if (path === 'projects/' + projectId + '/revisions' && init.method === 'POST') {
      posts.push(init.body)
      return { revisionId }
    }
    throw new Error('unexpected ' + path)
  })
  const run = createCommands({ draftDir, mediaRoot, projectId, api: fakeApi })
  const readDraft = async () => JSON.parse(await readFile(join(draftDir, 'studio-revision.json'), 'utf8'))
  return { root, draftDir, mediaRoot, run, posts, readDraft, done: () => rm(root, { recursive: true, force: true }) }
}

const transcriptPath = name => transcriptFolder(projectId) + '/' + name + '.json'
async function speak(mediaRoot, change, name = 'first') {
  const file = join(mediaRoot, ...transcriptPath(name).split('/'))
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ schemaVersion: 1, sourceSha256: 'd'.repeat(64), language: 'ru', duration: 13, words: [
    { word: 'Привет', start: 0, end: 0.4 }, { word: 'это', start: 0.5, end: 0.7 }, { word: 'Москва', start: 12.25, end: 12.9 }], ...change }))
}

test('checks draft reads and writes against the canonical directory behind a filesystem alias', async t => {
  const s = await setup()
  try {
    const alias = join(s.root, 'alias')
    try { await symlink(s.draftDir, alias, process.platform === 'win32' ? 'junction' : 'dir') }
    catch (error) {
      if (error.code === 'EPERM' || error.code === 'EACCES') return t.skip('Filesystem aliases unavailable')
      throw error
    }
    assert.deepEqual(await readObject(alias, 'studio-revision.json'), draft)
    await writeObject(alias, 'timing.json', { durationMs: 4200 })
    assert.deepEqual(await readObject(s.draftDir, 'timing.json'), { durationMs: 4200 })
    await assert.rejects(writeObject(alias, '../outside.json', { durationMs: 4200 }), /выходит за пределы/)
  } finally { await s.done() }
})

test('add-file refuses paths outside the shared folder, wrong types and oversized images', async () => {
  const s = await setup()
  try {
    await writeFile(join(s.root, 'x.jpg'), 'outside')
    await writeFile(join(s.mediaRoot, 'a.exe'), 'binary')
    await writeFile(join(s.mediaRoot, 'big.jpg'), '')
    await truncate(join(s.mediaRoot, 'big.jpg'), 50 * 1024 ** 2 + 1)
    const attempts = [['../x.jpg'], [join(s.root, 'x.jpg')], ['a.exe'], ['big.jpg'], ['нет.jpg']]
    try {
      await symlink(join(s.root, 'x.jpg'), join(s.mediaRoot, 'link.jpg'))
      attempts.push(['link.jpg'])
    } catch {}
    for (const args of attempts) await assert.rejects(s.run('add-file', args), CommandError, args.join(' '))
    assert.deepEqual(await s.readDraft(), draft)
  } finally { await s.done() }
})

test('add-file takes Cyrillic paths with spaces and is idempotent', async () => {
  const s = await setup()
  try {
    const bytes = 'фото клиента'
    await writeFile(join(s.mediaRoot, 'Клиенты', 'анна', 'фото 1.jpg'), bytes)
    const first = await s.run('add-file', ['Клиенты/анна/фото 1.jpg'])
    const match = /^Добавлено: ([0-9a-f-]{36}) · Клиенты\/анна\/фото 1\.jpg$/.exec(first)
    assert.ok(match, first)
    const saved = (await s.readDraft()).assets.find(asset => asset.id === match[1])
    assert.equal(saved.sha256, createHash('sha256').update(bytes).digest('hex'))
    assert.equal(saved.size, Buffer.byteLength(bytes))
    const again = await s.run('add-file', ['Клиенты/анна/фото', '1.jpg'])
    assert.equal(again, first)
    assert.equal((await s.readDraft()).assets.length, 2)
  } finally { await s.done() }
})

test('a broken draft is reported, not thrown as a parser crash', async () => {
  const s = await setup({ card: '{не json' })
  try {
    await assert.rejects(s.run('check', []), error => error instanceof CommandError && error.message.startsWith('Карта не читается:'))
  } finally { await s.done() }
})

test('check explains the card', async () => {
  const s = await setup()
  try {
    assert.match(await s.run('check', []), /^Карта в порядке\. Длительность монтажа 2,0 с/)
  } finally { await s.done() }
})

test('build without a signed-in Studio says exactly what to do', async () => {
  const s = await setup({ api: async () => { throw new NotSignedIn() } })
  try {
    await assert.rejects(s.run('build', []), error => error.message === 'Открой Продакшн Студио и войди, затем повтори команду.')
  } finally { await s.done() }
})

test('build uses the latest Mac engine and keeps one operation id per card', async () => {
  const s = await setup()
  try {
    assert.equal(await s.run('build', []), 'Сохранено как «Версия 2». Сборка в очереди.')
    await s.run('build', [])
    assert.equal(s.posts.length, 2)
    assert.equal(s.posts[0].revision.engineReleaseId, 'b'.repeat(40))
    assert.equal(s.posts[0].revision.projectId, projectId)
    assert.equal(s.posts[0].enqueuePreview, true)
    assert.equal(s.posts[0].operationId, s.posts[1].operationId)
    const card = await s.readDraft()
    await writeFile(join(s.draftDir, 'studio-revision.json'), JSON.stringify({ ...card, captions: [{ startMs: 0, endMs: 900, text: 'Привет' }] }))
    await s.run('build', [])
    assert.notEqual(s.posts[2].operationId, s.posts[0].operationId)
  } finally { await s.done() }
})

test('build refuses a card that fails the check and sends nothing', async () => {
  const s = await setup({ card: { ...draft, inserts: [{ startMs: 0, endMs: 9000, text: 'x' }] } })
  try {
    await assert.rejects(s.run('build', []), error => error instanceof CommandError && /Вставка №1/.test(error.message))
    assert.equal(s.posts.length, 0)
  } finally { await s.done() }
})

test('transcript prints timed lines or says it is not there yet', async () => {
  const s = await setup()
  try {
    assert.match(await s.run('transcript', []), /^Расшифровки пока нет/)
  } finally { await s.done() }
  const t = await setup()
  try {
    await speak(t.mediaRoot)
    assert.equal(await t.run('transcript', []), '1 [0.00–0.70] Привет это\n2 [12.25–12.90] Москва')
    assert.equal(await t.run('transcript', ['10', '20']), '2 [12.25–12.90] Москва')
    assert.equal(await t.run('transcript', ['0', '1', 'слова']), '[0.00–0.40] Привет\n[0.50–0.70] это')
    await assert.rejects(t.run('transcript', ['20', '10']), CommandError)
  } finally { await t.done() }
})

test('the transcript joins the draft once, and switched off subtitles stay off', async () => {
  const s = await setup()
  try {
    await s.run('check')
    assert.deepEqual(await s.readDraft(), draft) // пока расшифровки нет, черновик не меняется
    await speak(s.mediaRoot, { sourceSha256: 'e'.repeat(64) })
    await s.run('check')
    assert.deepEqual(await s.readDraft(), draft) // расшифровка другого файла не подходит
    await speak(s.mediaRoot)
    assert.match(await s.run('check'), /Субтитры сборщик поставит сам/)
    const card = await s.readDraft()
    assert.equal(card.assets.length, 2)
    assert.equal(card.assets[1].id, card.transcriptAssetId)
    assert.equal(card.assets[1].path, transcriptPath('first'))
    assert.match(await s.run('brief'), /слов 3\. Субтитры сборщик поставит сам/)
    await writeFile(join(s.draftDir, 'studio-revision.json'), JSON.stringify({ ...card, transcriptAssetId: null }))
    assert.match(await s.run('brief'), /Субтитры выключены/)
    assert.equal((await s.readDraft()).transcriptAssetId, null)
    await s.run('build')
    assert.equal(s.posts[0].revision.assets.length, 2)
  } finally { await s.done() }
})

test('a transcript made again with names replaces the old one, unless subtitles are off', async () => {
  const s = await setup()
  try {
    await speak(s.mediaRoot, { createdAt: '2026-12-23T10:00:00Z' })
    await s.run('check')
    const first = await s.readDraft()
    await speak(s.mediaRoot, { createdAt: '2026-12-23T11:00:00Z', names: 'Москва' }, 'second')
    await s.run('check')
    const second = await s.readDraft()
    assert.deepEqual(second.assets.map(item => item.path).slice(1), [transcriptPath('second')])
    assert.equal(second.transcriptAssetId, second.assets[1].id)
    assert.notEqual(second.transcriptAssetId, first.transcriptAssetId)
    await writeFile(join(s.draftDir, 'studio-revision.json'), JSON.stringify({ ...first, transcriptAssetId: null }))
    await s.run('check')
    assert.deepEqual(await s.readDraft(), { ...first, transcriptAssetId: null })
  } finally { await s.done() }
})

test('a file record damaged while Claude rewrote the card is put back', async () => {
  const s = await setup()
  try {
    await writeFile(join(s.mediaRoot, 'фото.jpg'), 'фото')
    await s.run('add-file', ['фото.jpg'])
    const card = await s.readDraft()
    const [source, photo] = card.assets
    const damaged = { ...card, cut: { segments: [{ start: 0, end: 1 }] }, assets: [
      { ...source, sha256: 'e' + source.sha256.slice(1) }, { ...photo, id: photo.id.slice(0, -1) + (photo.id.endsWith('0') ? '1' : '0') }] }
    await writeFile(join(s.draftDir, 'studio-revision.json'), JSON.stringify(damaged))
    await s.run('check')
    assert.deepEqual(await s.readDraft(), { ...damaged, assets: card.assets })
  } finally { await s.done() }
})

test('notes bring the comments of the newest version with source seconds', async () => {
  const cut = { segments: [{ start: 5, end: 7 }, { start: 20, end: 24 }] }
  const state = { projects: [{ id: projectId, title: 'Замер', brief: 'x' }], workers,
    revisions: [{ id: revisionId, project_id: projectId }, { id: 'old', project_id: projectId }],
    comments: [{ revision_id: revisionId, time_ms: 3500, text: 'Убери паузу', author_name: 'Редактор' },
      { revision_id: revisionId, time_ms: 1000, text: 'Крупнее цифру', author_name: 'Автор' },
      { revision_id: 'old', time_ms: 0, text: 'Старая правка' }] }
  const s = await setup({ api: async path => path === 'state' ? state : { revision: { cut } } })
  try {
    assert.equal(await s.run('notes'), 'Версия 2, правки по секундам готового ролика:\n' +
      '- 1 с (в исходнике 6 с), Автор: Крупнее цифру\n- 3,5 с (в исходнике 21,5 с), Редактор: Убери паузу')
    assert.match(await s.run('brief'), /Правки: 2, Версия 2\. Прочитай их командой notes/)
    state.comments = []
    assert.equal(await s.run('notes'), 'Правок к последней версии нет.')
  } finally { await s.done() }
})

test('frames shows the source and the newest preview as one picture', async t => {
  if (spawnSync('ffmpeg', ['-version']).error) return t.skip('FFmpeg is not installed')
  const artifactId = '1f0c2f5e-7a59-4f0e-8f0a-4c7f0b1f9d11'
  const state = { projects: [{ id: projectId, title: 'Замер' }], workers, revisions: [{ id: revisionId, project_id: projectId }] }
  const s = await setup({ api: async path => path === 'state' ? state : { url: 'https://storage.example/preview.mp4' } })
  try {
    await mkdir(join(s.mediaRoot, 'Исходники'))
    const video = join(s.mediaRoot, 'Исходники', 'служебный.mp4')
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=25:duration=2', '-c:v', 'mpeg4', video])
    assert.equal(made.status, 0, String(made.stderr))
    const answer = await s.run('frames', ['source'])
    assert.match(answer, /ряд 1: 0,25 с · 0,75 с · 1,25 с\nряд 2: 1,75 с$/)
    const picture = await readFile(join(s.draftDir, /\.studio\/frames\/\S+\.jpg/.exec(answer)[0]))
    assert.equal(picture.readUInt16BE(0), 0xffd8)
    await assert.rejects(s.run('frames', ['source', '5', '9']), /Видео короче/)
    await assert.rejects(s.run('frames'), /Укажи, что смотреть/)
    // Каждый ответ сервера идёт ещё три секунды: ответить надо раньше, чем через две минуты cli.cjs закроет соединение.
    let clock = 0
    const waiting = createCommands({ draftDir: s.draftDir, mediaRoot: s.mediaRoot, projectId, now: () => clock,
      api: async () => { clock += 3000; return state }, wait: async ms => { clock += ms } })
    await assert.rejects(waiting('frames', ['preview']), /ещё собирается/)
    assert.ok(clock > 60_000 && clock < 110_000, 'ждали ' + clock)
    state.jobs = [{ revision_id: revisionId, profile: 'preview', state: 'failed', error: 'нет файла' }]
    await assert.rejects(waiting('frames', ['preview']), /Версия 1 не собралась: нет файла/)
    state.artifacts = [{ id: artifactId, revision_id: revisionId, profile: 'preview', duration_ms: 2000 }]
    const bytes = await readFile(video)
    const run = createCommands({ draftDir: s.draftDir, mediaRoot: s.mediaRoot, projectId,
      api: async path => path === 'state' ? state : { url: 'https://storage.example/preview.mp4' }, download: async () => new Response(bytes) })
    assert.match(await run('frames', ['preview', '0', '1']), /^Версия 1: открой картинку \.studio\/frames\/preview-/)
  } finally { await s.done() }
})

test('brief prints the project task and the draft summary', async () => {
  const s = await setup()
  try {
    const text = await s.run('brief', [])
    assert.match(text, /Субтитры снизу, стиль VOX/)
    assert.match(text, /стиль vox/)
    assert.match(text, /Исходники\/служебный\.mp4/)
  } finally { await s.done() }
  const e = await setup({ brief: '' })
  try {
    assert.match(await e.run('brief', []), /Задание пока пустое — спроси автора/)
  } finally { await e.done() }
})

test('Claude can set and clear the target duration without rewriting the montage', async () => {
  const s = await setup()
  try {
    await writeFile(join(s.draftDir, sourceTimingFile), JSON.stringify({ sourceAssetId: sourceId, sourceDurationMs: 10_003 }))
    assert.match(await s.run('duration', ['set', '8,125']), /исходника 10,003 с, цель 8,125 с, монтажная карта 2 с/)
    assert.deepEqual(JSON.parse(await readFile(join(s.draftDir, durationFile), 'utf8')), {
      schemaVersion: 1, targetDurationMs: 8125
    })
    assert.deepEqual(await s.readDraft(), draft)
    assert.match(await s.run('duration'), /цель 8,125 с/)
    await assert.rejects(s.run('duration', ['set', '1200.001']), CommandError)
    assert.match(await s.run('duration', ['clear']), /цель неизвестно/)
    assert.deepEqual(await s.readDraft(), draft)
  } finally { await s.done() }
})

test('files lists the shared folder and the old api-key command is gone', async () => {
  const s = await setup()
  try {
    await writeFile(join(s.mediaRoot, 'Клиенты', 'анна', 'фото 1.jpg'), 'x')
    await writeFile(join(s.mediaRoot, '.скрытый.jpg'), 'x')
    const text = await s.run('files', [])
    assert.match(text, /Клиенты\/анна\/фото 1\.jpg · изображение · 0,0 МБ/)
    assert.doesNotMatch(text, /скрытый/)
    await assert.rejects(s.run('files', ['../']), CommandError)
    await assert.rejects(s.run('api-key', []), error => error instanceof CommandError && /Неизвестная команда/.test(error.message))
    await assert.rejects(s.run('нет-такой', []), CommandError)
  } finally { await s.done() }
})

test('parallel add-file calls on one draft keep every file', async () => {
  const s = await setup()
  try {
    const names = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']
    for (const name of names) await writeFile(join(s.mediaRoot, name), 'фото ' + name)
    const runs = names.map(name => createCommands({ draftDir: s.draftDir, mediaRoot: s.mediaRoot, projectId,
      api: async () => ({}) }))
    await Promise.all(names.map((name, index) => runs[index]('add-file', [name])))
    const paths = (await s.readDraft()).assets.map(asset => asset.path)
    for (const name of names) assert.ok(paths.includes(name), name)
  } finally { await s.done() }
})
