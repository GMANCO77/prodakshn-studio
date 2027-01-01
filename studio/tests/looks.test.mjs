import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createCommands } from '../apps/desktop/commands.mjs'
import { editOnShelf, findOnShelf, readShelf, removedFolder, removeFromShelf, returnToShelf, saveToShelf, shelfFolder } from '../apps/desktop/style-shelf.mjs'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { drawingText } from '../packages/contracts/catalog.mjs'
import { graphics, graphicParameters, graphicSketch } from '../packages/contracts/graphics.mjs'
import { fonts, looks, lookValue, lookWarnings, nearestFormat } from '../packages/contracts/looks.mjs'
import { revision } from '../packages/contracts/revision.mjs'
import { icons, reelWarnings, sketchValue, sketchWarnings, sounds } from '../packages/contracts/sketch.mjs'
import { createScene } from '../packages/graphics/scene.mjs'
import { besideOf, cameraScale, clearOfFace, footageShift, halfOf, panelShare } from '../packages/graphics/stage.mjs'

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const source = { id: id(2), path: 'видео.mp4', sha256: 'b'.repeat(64), size: 10 }
const card = { schemaVersion: 1, projectId: id(1), parentRevisionId: null, engineReleaseId: 'a'.repeat(40), compositionId: 'studio-demo',
  sourceAssetId: source.id, transcriptAssetId: null, assets: [source], cut: { segments: [{ start: 0, end: 10 }] }, captions: [], inserts: [], audioCues: [] }
const editor = new URL('../../editor/public/', import.meta.url)
const text = { kind: 'text', text: 'Привет', x: 50, y: 30, size: 9 }

test('every ready style is valid, readable and has its font files next to the engine', () => {
  assert.ok(looks.length >= 8)
  for (const { id: name, look } of looks) {
    assert.deepEqual(lookValue(look), look, name)
    assert.deepEqual(lookWarnings(look), [], name)
  }
  for (const font of Object.values(fonts)) for (const { file } of font.files) assert.ok(existsSync(new URL(file, editor)), file)
})

test('optional sound pack covers every cue', { skip: !existsSync(new URL('looks/sfx/', editor)) && 'Optional sound pack' }, () => {
  for (const sound of sounds) assert.ok(existsSync(new URL('looks/sfx/' + sound + '.m4a', editor)), sound)
})

test('every ready graphic fits every style and both orientations without covering subtitles', () => {
  for (const { id: name, look } of looks) for (const item of graphics) for (const vertical of [true, false]) for (const place of ['beside', 'full']) {
    const placed = item.fields.some(field => field.key === 'place')
    // Необязательные поля заняты тоже: источник, «сколько было», автор.
    const extra = Object.fromEntries(item.fields.filter(field => ['source', 'from'].includes(field.key)).map(field => [field.key, field.key === 'source' ? 'опрос агентства, 2026' : field.type === 'number' ? 400000 : 'Январь']))
    assert.deepEqual(sketchWarnings(graphicSketch(item, vertical, look, { ...item.example, ...extra, ...(placed ? { place } : {}) }), { durationMs: Math.max(3600, item.durationMs), vertical, look }), [], [name, item.id, vertical, place, 'все поля'].join(' '))
    const sketch = graphicSketch(item, vertical, look, { ...item.example, ...(placed ? { place } : {}) })
    if (placed) assert.equal(besideOf(sketch), place === 'beside')
    assert.deepEqual(sketchWarnings(sketch, { durationMs: item.durationMs, vertical, look }), [], [name, item.id, vertical, place].join(' '))
  }
})

test('the person stays in frame next to graphics', () => {
  const face = { boxes: [[0.33, 0.27, 0.33, 0.24]] }
  // Макушка (с волосами) уходит ниже середины вертикального кадра, лицо в широком — в правую половину.
  const down = footageShift(face, true).y
  assert.ok(0.27 - 0.24 * 0.38 + down >= 0.52 && 0.27 + 0.24 + down < 1)
  assert.ok(Math.abs(0.495 + footageShift(face, false).x - 0.75) < 0.01)
  assert.deepEqual([panelShare(0, 3000, 'calm'), panelShare(1500, 3000, 'calm'), panelShare(3000, 3000, 'calm')], [0, 1, 0])
  assert.equal(panelShare(0, 3000, 'calm', { before: true }), 1)
  const note = sketchValue({ background: 'none', elements: [{ ...text, y: 40 }] })
  const moved = clearOfFace(note, face, true, 62).elements[0].y
  assert.ok(moved > 51 || moved < 20, 'надпись осталась на лице: ' + moved)
  // Широкий кадр: колонка сбоку от лица. Крупное лицо в вертикальном: группа ужимается и встаёт под подбородок.
  const [aside] = clearOfFace(sketchValue({ background: 'none', elements: [{ ...text, x: 31, y: 64, w: 50, align: 'left' }] }), { boxes: [[0.45, 0.2, 0.2, 0.6]] }, false, 78).elements
  assert.ok(aside.x + aside.w / 2 < 45 && aside.x - aside.w / 2 >= 4)
  const huge = { boxes: [[0.2, 0.2, 0.6, 0.3]] }
  const title = clearOfFace(graphicSketch(graphics[0], true, looks[0].look), huge, true, 73).elements
  assert.ok(title.every(item => item.y - item.h / 2 >= 51.5 && item.y + item.h / 2 <= 73.1), JSON.stringify(title.map(item => [item.y, item.h])))
  // Широкий кадр: число не касается головы и тогда, когда камера уже наехала (лицо крупнее замера на 16%).
  const [x, , w] = [0.42, 0.2, 0.18]
  const zoomed = [(x + w / 2 - w * 1.5 / 2 * 1.16) * 100, (x + w / 2 + w * 1.5 / 2 * 1.16) * 100]
  for (const item of clearOfFace(graphicSketch(graphics.find(({ id: key }) => key === 'g-count'), false, looks[0].look), { boxes: [[x, 0.2, w, 0.4]] }, false, 78).elements)
    assert.ok(item.x + item.w / 2 <= zoomed[0] || item.x - item.w / 2 >= zoomed[1], JSON.stringify([item.x, item.w, zoomed]))
  // Графика поменьше сдвигает человека меньше; склейка встаёт сразу.
  assert.ok(footageShift(face, true, 38).y < down)
  assert.equal(panelShare(0, 3000, 'calm', {}, 'cut'), 1)
  assert.equal(cameraScale([3000, 6000], 0), 1)
  assert.ok(cameraScale([3000, 6000], 3100) > 1.11 && cameraScale([3000, 6000], 6100) < 1.01)
  for (let at = 0; at < 20000; at += 100) assert.ok(cameraScale([500, 900, 4000], at) >= 1 && cameraScale([500, 900, 4000], at) < 1.2)
})

test('the check calls out slides, repeats and empty stretches', () => {
  const look = looks[0].look
  const reel = (list, durationMs = 12000) => {
    const inserts = list.map(([presetId, startMs, endMs, place]) => ({ presetId, startMs, endMs, place }))
    const sketches = inserts.map(({ presetId, place }) => {
      const item = graphics.find(({ id: key }) => key === presetId)
      return item ? graphicSketch(item, true, look, { ...item.example, place }) : null
    })
    return reelWarnings({ inserts, sketches, segments: [{ start: 0, end: durationMs / 1000 }], durationMs }).join('; ')
  }
  assert.match(reel([['g-bars', 0, 3000, 'full'], ['g-growth', 3000, 9000, 'full']]), /занимает 75% ролика — это слайды/)
  assert.match(reel([['g-bars', 0, 3000, 'beside'], ['g-list', 3000, 9000, 'beside']]), /графика занимает 75%[\s\S]*половины с одним текстом занимают 50%/)
  assert.match(reel([['g-title', 0, 2000, 'beside'], ['g-title', 6000, 8000, 'beside']]), /второй раз подряд g-title/)
  assert.match(reel([['g-title', 8000, 10000, 'beside']]), /ничего не происходит[\s\S]*первые секунды пустые/)
  assert.equal(reel([['g-title', 0, 2400, 'beside'], ['vox-f01', 5000, 6500], ['g-count', 8000, 11000, 'beside']]), '')
  assert.match(sketchWarnings(sketchValue({ background: 'accent', elements: [{ ...text, loop: 'pulse' }] }), { durationMs: 2000, vertical: true, look }).join('; '), /шаблоном[\s\S]*качается/)
  // Проба с MiniMax: пар цвета фона, подставка ниже своей половины экрана.
  const lost = sketchValue({ background: 'accent2', place: 'beside', elements: [{ kind: 'path', d: 'M34 30 C28 22 40 18 34 8', x: 50, y: 30, size: 38, stroke: 'accent2' }, { kind: 'line', points: [[24, 92], [68, 92]], color: 'ink' }] })
  assert.match(sketchWarnings(lost, { durationMs: 2000, vertical: true, look }).join('; '), /элемент 1 \(path\) сливается с фоном[\s\S]*элемент 2 \(line\) за своей половиной/)
  // Чашка с паром без слов — значок; с подписью части — уже объяснение.
  const mug = { kind: 'path', d: 'M20 32 H80 V58 C80 78 67 88 50 88 C33 88 20 78 20 58 Z', x: 30, y: 26, size: 42, stroke: 'ink' }
  const badge = elements => sketchWarnings(sketchValue({ background: 'paper', place: 'beside', elements }), { durationMs: 3000, vertical: true, look }).join('; ')
  assert.match(badge([mug]), /это значок/)
  assert.doesNotMatch(badge([mug, { ...text, text: 'Эспрессо', x: 72, y: 26, w: 36, size: 6 }]), /значок/)
  assert.match(lookWarnings({ ...look, colors: { ...look.colors, paper: '#F4F1EA' } }).join('; '), /кремовый/)
})

test('a drawing refuses anything that is not plain data and says where the mistake is', () => {
  const bad = element => () => sketchValue({ elements: [text, element] })
  assert.throws(bad({ kind: 'script' }), /элемент 2, kind: выбери одно из text/)
  assert.throws(bad({ ...text, onClick: 'x' }), /элемент 2 \(text\), onClick: такого поля нет/)
  assert.throws(bad({ kind: 'path', x: 1, y: 1, size: 9, d: 'M0 0 url(#a)' }), /контур SVG/)
  assert.throws(bad({ kind: 'box', x: 1, y: 1, w: 9, h: 9, fill: 'url(x)' }), /fill: цвет стиля/)
  assert.throws(bad({ ...text, size: 1 }), /size: число от 2 до 150/)
  assert.deepEqual(sketchWarnings(sketchValue({ elements: [{ ...text, y: 71 }] }), { durationMs: 2000, vertical: true }).length, 1)
  // Живой случай с пробы: надпись перенеслась на две строки и легла на соседнюю, чашка вышла в 15% ширины.
  const messy = sketchValue({ background: 'dim', elements: [{ kind: 'path', d: 'M28 52 H72 V70 C72 84 62 90 50 90 C38 90 28 84 28 70 Z', x: 50, y: 20, size: 34 },
    { kind: 'path', d: 'M40 40 C34 32 46 28 40 18', x: 50, y: 20, size: 34 },
    { ...text, text: 'Приходите в «Зерно»', y: 81, w: 62, size: 8 }, { ...text, text: 'попробуйте наш новый десерт', y: 87, w: 62, size: 5.4, font: 'body' }] })
  const advice = sketchWarnings(messy, { durationMs: 2900, vertical: true, look: looks[0].look }).join('; ')
  assert.match(advice, /элементы 3 и 4 налезают/)
  assert.match(advice, /низко: там кнопки соцсети/)
  assert.match(advice, /рисунок мелкий/)
  const pale = sketchValue({ background: 'paper', elements: [{ kind: 'path', d: 'M40 40 C34 32 46 28 40 18', x: 50, y: 40, size: 58, stroke: 'ink' },
    { ...text, y: 32, size: 5, color: 'paper' }] })
  const hints = sketchWarnings(pale, { durationMs: 2900, vertical: true, look: looks[0].look }).join('; ')
  assert.match(hints, /контур 1 проходит по тексту элемента 2/)
  assert.match(hints, /элемент 2 \(text\) бледный/)
  for (const name of Object.keys(icons)) sketchValue({ elements: [{ kind: 'icon', name, x: 5, y: 5, size: 5 }] })
})

test('the drawing example in the guide is itself a valid drawing', () => {
  const example = drawingText().split('\n').at(-1)
  assert.deepEqual(sketchWarnings(sketchValue(JSON.parse(example)), { durationMs: 4000, vertical: true }), [])
  assert.deepEqual(sketchWarnings(sketchValue(JSON.parse(drawingText(false).split('\n').at(-1))), { durationMs: 4000, vertical: false }), [])
})

test('the scene draws every element kind at every moment without NaN', () => {
  const seen = []
  const scene = createScene((type, props, ...children) => { seen.push(JSON.stringify(props ?? {})); return { type, props, children } })
  for (const { look } of looks) for (const item of graphics) for (const place of ['beside', 'full']) for (const t of [0, 300, item.durationMs - 1]) {
    const sketch = graphicSketch(item, true, look, { ...item.example, ...(item.fields.some(field => field.key === 'place') ? { place } : {}) })
    scene.Sketch({ sketch, look, width: 720, height: 1280, t, duration: item.durationMs })
    scene.Caption({ text: 'Слово за словом', words: [{ text: 'Слово', startMs: 0, endMs: 200 }], look, width: 720, height: 1280, t, ground: 'paper', half: halfOf(sketch) })
  }
  assert.ok(seen.length > 1000)
  assert.ok(!seen.some(value => /NaN|undefined|null,/.test(value)))
})

test('a version keeps its style, format, sound and drawings; old versions stay as they were', () => {
  const full = revision({ ...card, look: looks[2].look, format: '9:16', crop: 'auto', camera: 'auto', mix: {},
    inserts: [{ presetId: 'sketch', text: 'Привет', startMs: 0, endMs: 2000, sketch: { elements: [text] } },
      { presetId: 'g-count', text: 'Счётчик', startMs: 2000, endMs: 4000, parameters: { value: 5 } }], audioCues: [{ sound: 'pop', startMs: 10 }] })
  assert.deepEqual(revision(full), full)
  assert.deepEqual(full.mix, { voice: true })
  for (const key of ['look', 'format', 'crop', 'mix', 'camera']) assert.ok(!Object.hasOwn(revision(card), key), key)
  assert.throws(() => revision({ ...card, look: looks[0].look, styleId: 'vox' }), /оставь что-то одно/)
  assert.throws(() => revision({ ...card, format: '3:2' }), /format/)
  assert.throws(() => revision({ ...card, camera: 'wild' }), /camera/)
  assert.throws(() => revision({ ...card, mix: { music: { assetId: source.id } } }), /mp3, wav или m4a/)
  assert.throws(() => revision({ ...card, inserts: [{ presetId: 'g-bars', text: 'x', startMs: 0, endMs: 900, parameters: { values: [1, 2], labels: ['a', 'b', 'c'] } }] }), /подписей столько же/)
  assert.throws(() => graphicParameters(graphics[1], { items: 'один' }), /список от 2 до 5 строк/)
  assert.equal(nearestFormat(1080, 1920), '9:16')
  assert.equal(nearestFormat(3840, 2160), '16:9')
  assert.equal(nearestFormat(0, 1), null)
})

test('a client style lives in the shared folder and grows from reel to reel', async () => {
  const media = await mkdtemp(join(tmpdir(), 'studio-shelf-'))
  try {
    assert.deepEqual(await readShelf(media), [])
    const cup = { name: 'Чашка', background: 'paper', elements: [text] }
    await saveToShelf(media, { name: 'Кофейня Зерно', look: looks[0].look, notes: ['без красного'], graphics: [sketchValue(cup)] })
    const again = await saveToShelf(media, { name: 'кофейня зерно', look: looks[1].look, notes: ['без красного', 'крупные цены'], graphics: [] })
    assert.equal(again.isNew, false)
    const folder = join(media, ...shelfFolder.split('/'))
    await writeFile(join(folder, 'битый.json'), '{')
    const [style, ...rest] = await readShelf(media)
    assert.equal(rest.length, 0)
    assert.equal(style.look.name, 'Кофейня Зерно')
    assert.deepEqual(style.notes, ['без красного', 'крупные цены'])
    assert.deepEqual(style.graphics.map(item => item.name), ['Чашка'])
    await assert.rejects(saveToShelf(media, { name: '../выход', look: looks[0].look }), /без знаков/)
    await assert.rejects(saveToShelf(media, { name: 'Плакат', look: looks[0].look }), /готовый стиль студии/)
    assert.equal((await readdir(folder)).length, 2)
  } finally { await rm(media, { recursive: true, force: true }) }
})

test('a person edits, renames, removes and returns a client style by hand', async () => {
  const media = await mkdtemp(join(tmpdir(), 'studio-shelf-'))
  const folder = join(media, ...shelfFolder.split('/'))
  const named = (name, more) => ({ ...looks[0].look, name, ...more })
  try {
    const [cup, plate] = ['Чашка', 'Тарелка'].map(name => sketchValue({ name, background: 'paper', elements: [text] }))
    assert.equal((await editOnShelf(media, { look: named('зерно'), notes: ['без красного', '  '], graphics: [cup, plate] })).isNew, true)
    await assert.rejects(editOnShelf(media, { look: named('Зерно') }), /уже есть/)
    await assert.rejects(editOnShelf(media, { look: named('Плакат') }), /готовый стиль студии/)
    await assert.rejects(editOnShelf(media, { look: named('Зерно?') }), /без знаков/)
    // Пока редактор был открыт, нейросеть дописала правило: оно остаётся, убранное человеком — уходит.
    await saveToShelf(media, { name: 'зерно', look: looks[0].look, notes: ['цены крупно'] })
    await editOnShelf(media, { name: 'зерно', look: named('Зерно', { radius: 3 }), notesBefore: ['без красного'], notes: ['тёплые фото'], dropGraphics: ['Тарелка'] })
    assert.deepEqual(await readdir(folder), ['Зерно.json']) // сменился только регистр: файл не потерялся
    let [style] = await readShelf(media)
    assert.deepEqual([style.look.radius, style.notes, style.graphics.map(item => item.name), style.was], [3, ['тёплые фото', 'цены крупно'], ['Чашка'], []])
    // После переименования ролик со старым названием по-прежнему находит своего клиента.
    await editOnShelf(media, { name: 'Зерно', look: named('Кофейня Зерно'), notesBefore: style.notes, notes: style.notes })
    assert.deepEqual(await readdir(folder), ['Кофейня Зерно.json'])
    assert.equal(findOnShelf(await readShelf(media), 'ЗЕРНО').look.name, 'Кофейня Зерно')
    await saveToShelf(media, { name: 'Зерно', look: looks[1].look, notes: ['из старого ролика'] })
    ;[style] = await readShelf(media)
    assert.deepEqual([style.look.name, style.was, style.notes.at(-1)], ['Кофейня Зерно', ['Зерно'], 'из старого ролика'])
    await assert.rejects(editOnShelf(media, { name: 'Нет такого', look: named('Нет такого') }), /уже нет/)
    // Нечитаемый файл с таким именем не затирается.
    await writeFile(join(folder, 'Салон.json'), '{')
    await assert.rejects(editOnShelf(media, { look: named('Салон') }), /в общей папке уже есть/)
    await assert.rejects(editOnShelf(media, { name: 'Кофейня Зерно', look: named('Салон') }), /в общей папке уже есть/)
    assert.equal(await readFile(join(folder, 'Салон.json'), 'utf8'), '{')
    // Убранный стиль лежит отдельно и возвращается целиком.
    const { ticket } = await removeFromShelf(media, 'Кофейня Зерно')
    assert.deepEqual(await readShelf(media), [])
    assert.deepEqual(await readdir(join(folder, removedFolder)), [ticket])
    await assert.rejects(returnToShelf(media, '../../x.json'), /нет/)
    await editOnShelf(media, { look: named('Кофейня Зерно') })
    await assert.rejects(returnToShelf(media, ticket), /уже есть/)
    await removeFromShelf(media, 'Кофейня Зерно')
    assert.equal((await returnToShelf(media, ticket)).name, 'Кофейня Зерно')
    assert.deepEqual((await readShelf(media))[0], style)
  } finally { await rm(media, { recursive: true, force: true }) }
})

test('commands put a style on the draft, save it for the client and give design advice', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-look-'))
  const [draftDir, mediaRoot] = [join(root, 'draft'), join(root, 'media')]
  try {
    await Promise.all([mkdir(draftDir), mkdir(mediaRoot)])
    const read = async () => JSON.parse(await readFile(join(draftDir, 'studio-revision.json'), 'utf8'))
    await writeFile(join(draftDir, 'studio-revision.json'), JSON.stringify({ ...card, styleId: 'vox', format: '9:16',
      inserts: [{ presetId: 'sketch', text: 'x', startMs: 0, endMs: 2000, anchor: 'timeline', assetId: null, sketch: { name: 'Мелко', elements: [{ ...text, size: 2.5 }] } }] }))
    const run = createCommands({ draftDir, mediaRoot, projectId: id(1), api: async () => ({}), confirmBuild: async () => true })
    assert.match(await run('styles'), /Сейчас: vox[\s\S]*poster · Плакат/)
    assert.match(await run('style', ['poster']), /«Плакат»/)
    const styled = await read()
    assert.equal(styled.look.name, 'Плакат')
    assert.equal(styled.styleId, undefined)
    assert.match(await run('check'), /Карта в порядке[\s\S]*элемент 1 \(text\) мелкий/)
    assert.match(await run('style-save', ['Кофейня', 'Зерно']), /создан: «Кофейня Зерно», своей графики 1/)
    assert.match(await run('style-note', ['цены', 'крупно']), /Записано/)
    assert.match(await run('styles'), /«Кофейня Зерно» · правил 1 · своей графики 1/)
    assert.match(await run('graphic', ['Мелко']), /Заготовка клиента «Мелко»/)
    assert.match(await run('graphic', ['list']), /items \(список строк 2–5/)
    assert.match(await run('drawing'), /Кадр вертикальный/)
    await run('style', ['vox'])
    assert.equal((await read()).look, undefined)
    assert.match(await run('style', ['«кофейня', 'зерно»']), /Правила клиента:\n- цены крупно/)
    await assert.rejects(run('style', ['нет такого']), /Список — команда styles/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('the site applies a style, a format and a graphic as a new version', async () => {
  const saved = []
  const store = { user: async () => ({ id: id(9) }), rpc: async (name, args) => {
    if (name === 'studio_revision_body') return revision({ ...card, styleId: 'vox' })
    if (name === 'studio_save_revision') { saved.push(args.body); return { revisionId: id(5) } }
    return {}
  } }
  const env = { STUDIO_STYLE_LIBRARY_ENGINE_RELEASE: 'c'.repeat(40) }
  const apply = body => dispatch(new Request('https://studio.test/api/v1/projects/' + id(1) + '/presets/apply', { method: 'POST',
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' }, body: JSON.stringify({ baseRevisionId: id(3), operationId: id(4), ...body }) }), store, env)
  for (const body of [{ look: looks[1].look }, { format: '9:16' }, { presetId: 'g-note', startMs: 0, endMs: 2000, parameters: { text: 'Да' } },
    { presetId: 'sketch', startMs: 0, endMs: 2000, sketch: { name: 'Чашка', elements: [text] } }]) {
    const response = await apply(body)
    assert.ok(response.ok, JSON.stringify(await response.clone().json()))
  }
  assert.equal(saved[0].look.name, 'Громкий')
  assert.equal(saved[0].styleId, undefined)
  assert.equal(saved[1].format, '9:16')
  assert.equal(saved[1].styleId, 'vox')
  assert.deepEqual(saved[2].inserts[0].parameters, { text: 'Да' })
  assert.equal(saved[3].inserts[0].text, 'Чашка')
  assert.equal(saved[3].inserts[0].sketch.elements[0].text, 'Привет')
  assert.equal((await apply({ presetId: 'sketch', startMs: 0, endMs: 2000, sketch: { name: 'Чашка', elements: [{ kind: 'script' }] } })).status, 400)
  assert.equal(saved[2].engineReleaseId, 'c'.repeat(40))
  assert.equal((await apply({ look: looks[1].look, format: '9:16' })).status, 400)
  assert.equal((await apply({ look: { ...looks[1].look, plate: 'glass' } })).status, 400)
})

test('beside a person a label must leave room for the caption plate', () => {
  const label = y => sketchValue({ place: 'beside', background: 'paper', elements: [{ kind: 'text', text: 'Кофе', x: 70, y, w: 28, size: 6.5, font: 'body', plate: 'auto' }] })
  const boxed = looks.find(item => item.look.captions.back === 'box').look
  const said = y => sketchWarnings(label(y), { durationMs: 4000, vertical: true, look: boxed }).join('; ')
  assert.match(said(39), /стоит на месте субтитров/) // так «Кофе» ушло под субтитр в пробе 2026-12-23
  assert.doesNotMatch(said(35), /субтитров/)
})
