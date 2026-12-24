import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addClientFiles, clientFile, createClient, readClient, readClients, saveRules } from '../apps/desktop/clients.mjs'
import { createCommands } from '../apps/desktop/commands.mjs'
import { clientOf, editOnShelf, readShelf, saveToShelf } from '../apps/desktop/style-shelf.mjs'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { clientImages, clientsFolder, withIds, withPaths } from '../packages/contracts/client-files.mjs'
import { looks, lookValue } from '../packages/contracts/looks.mjs'
import { layoutPlan } from '../packages/contracts/plan.mjs'
import { revision } from '../packages/contracts/revision.mjs'
import { fillSketch, sketchValue } from '../packages/contracts/sketch.mjs'
import { phrasesOf, transcriptFolder } from '../packages/contracts/transcript.mjs'

const home = clientsFolder + '/Зерно/'
const font = home + 'Шрифты/Зерно.ttf', photo = home + 'Картинки/чашка.png', logo = home + 'Логотип/знак.png'
const look = { ...looks[0].look, name: 'Зерно', fonts: { head: 'own', body: 'golos' }, fontFile: font }
const text = (value, y) => ({ kind: 'text', text: value, x: 50, y, size: 9 })
const question = { name: 'Вопрос', background: 'accent', seconds: 3, elements: [text('???', 10), { kind: 'image', asset: photo, x: 50, y: 40, w: 60, h: 30 }, text('Где', 60), text('кофе?', 70)] }
const card = { name: 'Карточка', background: 'none', elements: [text('Чашка', 20), text('Горячая', 26)] }

async function media(t) {
  const root = await mkdtemp(join(tmpdir(), 'studio-clients-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}
async function filled(t) {
  const root = await media(t)
  await createClient(root, 'Зерно')
  for (const [path, bytes] of [[font, 'font'], [photo, 'cup'], [home + 'Картинки/лампа.png', 'lamp'], [logo, 'logo'], [home + 'Звуки/Смех/ха.wav', 'ha'], [home + 'Музыка/тихо.mp3', 'music']]) {
    await mkdir(join(root, ...path.split('/').slice(0, -1)), { recursive: true })
    await writeFile(join(root, ...path.split('/')), bytes)
  }
  return root
}

test('a client is a folder: files by kind, rules, and nothing outside of it', async t => {
  const root = await filled(t)
  await writeFile(join(root, 'тайна.png'), 'x')
  const [client] = await readClients(root)
  assert.deepEqual([client.name, client.groups.map(group => group.title)], ['Зерно', ['Логотип', 'Шрифты', 'Картинки', 'Музыка', 'Звуки']])
  assert.deepEqual(client.groups.at(-1).files[0], { path: home + 'Звуки/Смех/ха.wav', name: 'ха', folder: 'Смех', kind: 'sound', size: 2 })
  await assert.rejects(createClient(root, 'зерно'), /уже есть/)
  for (const name of ['', '..', 'a/b', '.hidden', 'x'.repeat(61)]) await assert.rejects(createClient(root, name), /Имя клиента/)
  for (const path of ['тайна.png', clientsFolder + '/../../тайна.png', home + '../../../тайна.png', 'C:/Windows/win.ini']) await assert.rejects(clientFile(root, path), /не из папки клиента/)
  await assert.rejects(clientFile(root, home + 'Картинки/нет.png'), /больше нет/)
  assert.match(await clientFile(root, photo), /чашка\.png$/)
  assert.deepEqual(await readClients(join(root, 'нет такой')), [])
})

test('a link inside the client folder does not open a file outside', async t => {
  const root = await filled(t)
  await mkdir(join(root, 'чужое'))
  await writeFile(join(root, 'чужое', 'x.png'), 'x')
  try { await symlink(join(root, 'чужое'), join(root, ...home.split('/'), 'ссылка'), 'junction') } catch { return t.skip('ссылки недоступны') }
  await assert.rejects(clientFile(root, home + 'ссылка/x.png'), /не из папки клиента/)
})

test('added files never replace the ones already there, and someone else’s rules are not overwritten', async t => {
  const root = await filled(t), outside = await media(t)
  await writeFile(join(outside, 'чашка.png'), 'другая чашка')
  await writeFile(join(outside, 'правила клиента.md'), '# Правила\n- без красного')
  assert.deepEqual(await addClientFiles(root, 'Зерно', [join(outside, 'чашка.png'), join(outside, 'правила клиента.md')]), { added: 2 })
  assert.deepEqual(await addClientFiles(root, 'Зерно', [join(outside, 'чашка.png')]), { added: 0 })
  const folder = join(root, ...home.split('/'), 'Картинки')
  assert.deepEqual((await readdir(folder)).sort(), ['лампа.png', 'чашка 2.png', 'чашка.png'])
  assert.equal(await readFile(join(folder, 'чашка.png'), 'utf8'), 'cup')
  const { rules } = await readClient(root, 'Зерно')
  assert.match(rules, /без красного/)
  await saveRules(root, 'Зерно', { before: rules, text: rules + '\n- цены крупно' })
  await assert.rejects(saveRules(root, 'Зерно', { before: rules, text: 'моё' }), /уже поменяли/)
  assert.match((await readClient(root, 'Зерно')).rules, /цены крупно/)
})

test('the client’s font travels with the style and must be among the files of the version', () => {
  assert.equal(lookValue(look).fontFile, font)
  assert.throws(() => lookValue({ ...look, fontFile: undefined }), /нужен путь к файлу/)
  for (const bad of ['../x.ttf', 'x.exe', 'a\\b.ttf']) assert.throws(() => lookValue({ ...look, fontFile: bad }), /нужен путь к файлу/)
  assert.equal(lookValue({ ...look, fonts: { head: 'golos', body: 'golos' } }).fontFile, undefined)
  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const asset = (n, path) => ({ id: id(n), path, sha256: 'd'.repeat(64), size: 1 })
  const body = { schemaVersion: 1, projectId: id(9), parentRevisionId: null, engineReleaseId: 'a'.repeat(40), compositionId: 'studio-demo', look, format: '9:16',
    sourceAssetId: id(1), assets: [asset(1, 'a.mp4')], cut: { segments: [{ start: 0, end: 5, mute: true }] }, captions: [], inserts: [], audioCues: [] }
  assert.throws(() => revision(body), /нет среди медиа/)
  const good = revision({ ...body, assets: [...body.assets, asset(2, font)] })
  assert.equal(good.cut.segments[0].mute, true)
  assert.throws(() => revision({ ...body, look: looks[0].look, cut: { segments: [{ start: 0, end: 5, mute: 'да' }] } }), /mute/)
})

test('a template takes new words and a picture, and says what does not fit', () => {
  const filledIn = fillSketch(sketchValue(question, id => id), { texts: ['А где', 'пляж?'], image: logo })
  assert.deepEqual(filledIn.elements.map(item => item.text ?? item.asset), ['???', logo, 'А где', 'пляж?'])
  assert.equal(fillSketch(card, { texts: ['Одна строка', ''] }).elements.length, 1)
  // Забытую надпись программа не угадывает: слова уехали бы не на свои места.
  assert.throws(() => fillSketch(card, { texts: ['Одна строка'] }), /надписей 2, а в texts их 1\. Перечисли все сверху вниз/)
  // Порядок — как на экране, а не как в файле.
  const upside = { ...card, elements: [{ ...card.elements[0], y: 60 }, { ...card.elements[1], y: 20 }] }
  assert.deepEqual(fillSketch(upside, { texts: ['верх', 'низ'] }).elements.map(item => item.text), ['низ', 'верх'])
  assert.throws(() => fillSketch(card, { texts: ['1', '2', '3'] }), /надписей 2, а в texts их 3/)
  assert.throws(() => fillSketch(card, { image: logo }), /нет картинки/)
  // Логотип в концовке остаётся, даже если нейросеть прислала другую картинку.
  assert.throws(() => fillSketch({ ...question, elements: [{ ...question.elements[1], asset: logo }] }, { image: photo }), /нет картинки, которую можно менять/)
  assert.deepEqual(clientImages(question), [photo])
  const assets = [{ id: 'x1', path: photo }]
  assert.deepEqual(withPaths(withIds(question, assets), assets), question)
})

const say = (start, words) => words.split(' ').map((word, index) => ({ word, start: start + index * 0.4, end: start + index * 0.4 + 0.35 }))
const words = [...say(0, 'Кофейня открылась год назад.'), ...say(4, 'За этот год выручка выросла в три раза.'), ...say(9, 'Приходите попробовать наш новый кофе.')]
const lay = plan => layoutPlan(plan, { phrases: phrasesOf(words), sourceSeconds: 14, vertical: true, look: looks[0].look })

test('a silent screen stands between phrases, the speech around it is not cut or covered', () => {
  const screen = { ...question, elements: question.elements.filter(item => item.kind !== 'image') }
  const { segments, inserts, totalMs } = lay({ keep: [{ screen }, 1, 2, { screen: { ...screen, name: 'Конец' }, seconds: 5 }], show: [{ phrase: 2, word: 'в три раза', graphic: 'count', value: 3 }] })
  assert.deepEqual(segments.map(item => Boolean(item.mute)), [true, false, false, true])
  const lengths = segments.map(item => Math.round((item.end - item.start) * 1000))
  assert.deepEqual([lengths[0], lengths[3]], [3000, 5000])
  const [first, , last] = [inserts[0], inserts[1], inserts.at(-1)]
  assert.deepEqual([first.startMs, first.endMs], [0, 3000])
  assert.deepEqual([last.startMs, last.endMs], [totalMs - 5000, totalMs])
  for (let index = 1; index < inserts.length; index++) assert.ok(inserts[index].startMs >= inserts[index - 1].endMs)
  // Тесно — программа называет кусок между экранами и что из него убрать, а не весь ролик.
  const slow = name => ({ ...card, name, seconds: 4 })
  assert.throws(() => lay({ keep: [{ screen }, 1, { screen }, 2], show: [{ phrase: 1, drawing: slow('Раз') }, { phrase: 1, drawing: slow('Два') }] }),
    error => /между экранами, 3,0–4,\d с: графике нужно 6,0 с, а речи там 1,\d с\. Убери одну: рисунок «Раз» на фразе 1 \(3,0 с\) или рисунок «Два»/.test(error.message))
  assert.throws(() => lay({ keep: [{ screen }] }), /хотя бы одна фраза/)
  assert.throws(() => lay({ keep: [1, { screen: card }] }), /сплошной фон/)
  assert.throws(() => lay({ keep: [1, { screen, seconds: 40 }] }), /от 1 до 10/)
  assert.throws(() => lay({ keep: [1, { screen, word: 'x' }] }), /поля «word» у экрана нет/)
})

test('the model gets the client’s files and templates and builds a reel from them', async t => {
  const root = await filled(t), draftDir = await media(t), project = '8aee103a-ddc3-40ea-bde8-9902fc86a127', source = '791ef3fa-e37d-4b22-a206-b645c7560c70'
  await saveToShelf(root, { name: 'Рилсы', client: 'Зерно', look: { ...look, name: 'Рилсы' }, notes: ['цены крупно'], graphics: [question, card] })
  const [style] = await readShelf(root)
  assert.equal(clientOf(style), 'Зерно')
  assert.equal(style.graphics[0].elements[1].asset, photo)
  await editOnShelf(root, { name: 'Рилсы', look: { ...look, name: 'Рилсы 2' }, notesBefore: ['цены крупно'], notes: ['цены крупно'], dropGraphics: [], graphics: [] })
  assert.equal(clientOf((await readShelf(root))[0]), 'Зерно')
  const speech = join(root, ...transcriptFolder(project).split('/'))
  await mkdir(speech, { recursive: true })
  await writeFile(join(speech, 'a.json'), JSON.stringify({ schemaVersion: 1, sourceSha256: 'd'.repeat(64), language: 'ru', duration: 14, words }))
  const write = (name, value) => writeFile(join(draftDir, name), JSON.stringify(value))
  const read = async () => JSON.parse(await readFile(join(draftDir, 'studio-revision.json'), 'utf8'))
  await write('studio-revision.json', { schemaVersion: 1, projectId: project, parentRevisionId: null, engineReleaseId: 'a'.repeat(40), compositionId: 'studio-demo', look: looks[0].look, format: '9:16',
    sourceAssetId: source, assets: [{ id: source, path: 'a.mp4', sha256: 'd'.repeat(64), size: 1 }], cut: { segments: [{ start: 0, end: 14 }] }, captions: [], inserts: [], audioCues: [] })
  const run = createCommands({ draftDir, mediaRoot: root, projectId: project, api: async () => ({ projects: [{ id: project, title: 'Осень', brief: 'Рилс для Зерна' }], revisions: [], workers: [] }) })
  const told = await run('brief', [])
  assert.match(told, /Клиент «Зерно»: стиль «Рилсы 2» уже есть[\s\S]*цены крупно[\s\S]*Вопрос \(экран\): «Где», «кофе\?», с картинкой/)
  assert.match(told, /клиент\/Картинки: [^\n]*лампа\.png/)
  assert.match(told, /клиент\/Звуки\/Смех: ха\.wav/)
  await write('studio-plan.json', { style: 'Рилсы 2', music: 'клиент/Музыка/тихо.mp3', keep: [{ screen: 'вопрос', texts: ['Кто там', 'вырос?'], image: 'клиент/Картинки/лампа.png' }, 1, 2],
    show: [{ phrase: 1, drawing: 'Карточка', texts: ['Год назад', ''] }, { phrase: 2, word: 'в три раза', sound: 'клиент/Звуки/Смех/ха.wav' }] })
  await run('montage', [])
  const result = await read()
  const pathOf = id => result.assets.find(asset => asset.id === id)?.path
  assert.ok(revision(result))
  assert.ok(result.assets.some(asset => asset.path === font))
  assert.equal(pathOf(result.mix.music.assetId), home + 'Музыка/тихо.mp3')
  assert.equal(pathOf(result.inserts[0].sketch.elements.find(item => item.kind === 'image').asset), home + 'Картинки/лампа.png')
  assert.deepEqual(result.inserts[1].sketch.elements.map(item => item.text), ['Год назад'])
  assert.ok(result.audioCues.some(cue => pathOf(cue.assetId) === home + 'Звуки/Смех/ха.wav'))
  await write('studio-plan.json', { style: 'Рилсы 2', keep: [1], show: [{ phrase: 1, drawing: 'Нет такого' }] })
  await assert.rejects(run('montage', ['заново']), /Рисунка «Нет такого» у клиента нет\. Есть: Вопрос, Карточка/)
})

test('the site puts a client style into a reel together with its font, and refuses extra files', async () => {
  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const asset = (n, path) => ({ id: id(n), path, sha256: 'd'.repeat(64), size: 1 })
  const base = revision({ schemaVersion: 1, projectId: id(1), parentRevisionId: null, engineReleaseId: 'a'.repeat(40), compositionId: 'studio-demo', styleId: 'vox', format: '9:16',
    sourceAssetId: id(2), assets: [asset(2, 'a.mp4')], cut: { segments: [{ start: 0, end: 9 }] }, captions: [], inserts: [], audioCues: [] })
  const saved = []
  const store = { user: async () => ({ id: id(9) }), rpc: async (name, args) => {
    if (name === 'studio_revision_body') return base
    if (name === 'studio_save_revision') { saved.push(args.body); return { revisionId: id(5) } }
    return {}
  } }
  const apply = async body => (await dispatch(new Request('https://studio.test/api/v1/projects/' + id(1) + '/presets/apply', { method: 'POST',
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' }, body: JSON.stringify({ baseRevisionId: id(3), operationId: id(4), ...body }) }), store, { STUDIO_STYLE_LIBRARY_ENGINE_RELEASE: 'c'.repeat(40) })).status
  assert.ok(await apply({ look, assets: [asset(6, font)] }) < 300)
  assert.ok(saved[0].assets.some(item => item.path === font))
  assert.equal(await apply({ look }), 400)
  assert.equal(await apply({ look, assets: [asset(6, photo)] }), 400)
  const sketch = withIds(question, [asset(7, photo)])
  assert.ok(await apply({ presetId: 'sketch', startMs: 0, endMs: 3000, sketch, assets: [asset(7, photo)] }) < 300)
  assert.equal(await apply({ presetId: 'sketch', startMs: 0, endMs: 3000, sketch }), 400)
})

test('files of other clients are not offered, the client’s own are found by the short name', async t => {
  const root = await filled(t), draftDir = await media(t)
  await writeFile(join(root, 'общий.png'), 'x')
  await saveToShelf(root, { name: 'Зерно', look, notes: [], graphics: [question] })
  const base = { schemaVersion: 1, projectId: '8aee103a-ddc3-40ea-bde8-9902fc86a127', parentRevisionId: null, engineReleaseId: 'a'.repeat(40), compositionId: 'studio-demo', look: looks[0].look, format: '9:16',
    sourceAssetId: null, assets: [], cut: { segments: [] }, captions: [], inserts: [], audioCues: [] }
  const put = value => writeFile(join(draftDir, 'studio-revision.json'), JSON.stringify(value))
  const run = createCommands({ draftDir, mediaRoot: root, projectId: base.projectId, api: async () => ({ projects: [], revisions: [], workers: [] }) })
  await put(base)
  assert.match(await run('files', []), /общий\.png/)
  assert.doesNotMatch(await run('files', []), /Зерно/)
  await assert.rejects(run('files', ['клиент']), /Стиль клиента ещё не поставлен/)
  await put({ ...base, look })
  assert.match(await run('files', ['клиент/Картинки']), /чашка\.png/)
  assert.match(await run('graphic', ['Вопрос']), /"screen":"Вопрос","texts":\["Где","кофе\?"\],"image"/)
})

test('a style file that is being read at this moment is still saved', { skip: process.platform !== 'win32' }, async t => {
  const root = await filled(t)
  await saveToShelf(root, { name: 'Зерно', look, notes: [], graphics: [] })
  const file = join(root, 'Библиотека Studio', 'Стили', 'Зерно.json')
  const { spawn } = await import('node:child_process')
  // PowerShell держит файл открытым без права удаления — так же, как это делают Диск и антивирус.
  const reader = spawn('powershell.exe', ['-NoProfile', '-Command', "$f=[IO.File]::Open($env:HELD,'Open','Read','Read'); 'held'; Start-Sleep -Milliseconds 300; $f.Close()"], { env: { ...process.env, HELD: file } })
  await new Promise(resolve => reader.stdout.once('data', resolve))
  await saveToShelf(root, { name: 'Зерно', look, notes: ['цены крупно'], graphics: [] })
  assert.deepEqual((await readShelf(root))[0].notes, ['цены крупно'])
})
