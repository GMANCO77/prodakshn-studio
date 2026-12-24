import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createCommands } from '../apps/desktop/commands.mjs'
import { editOnShelf, readShelf } from '../apps/desktop/style-shelf.mjs'
import { findLook } from '../packages/contracts/looks.mjs'
import { layoutPlan, planText } from '../packages/contracts/plan.mjs'
import { graphics } from '../packages/contracts/graphics.mjs'
import { phrasesOf, transcriptFolder, transcriptLines } from '../packages/contracts/transcript.mjs'

// Слова по 0,4 с подряд, между фразами — пауза.
const say = (start, text) => text.split(' ').map((word, index) => ({ word, start: start + index * 0.4, end: start + index * 0.4 + 0.35 }))
const words = [...say(0, 'Кофейня открылась год назад.'), ...say(4, 'За этот год выручка выросла в три раза.'),
  ...say(9, 'Ой, подождите, я сопьюсь.'), ...say(16, 'Мы убрали половину меню и оставили только лучшее.'), ...say(22, 'Приходите попробовать наш новый десерт.')]
const phrases = phrasesOf(words)
const look = findLook('soft').look
const lay = (plan, more) => layoutPlan(plan, { phrases, sourceSeconds: 25, vertical: true, look, ...more })

test('phrases keep their numbers when only a part of the source is shown', () => {
  assert.deepEqual(phrases.map(({ number }) => number), [1, 2, 3, 4, 5])
  assert.deepEqual(transcriptLines(words, 15, 20).map(({ number, text }) => [number, text]), [[4, 'Мы убрали половину меню и оставили только лучшее.']])
})

test('the plan cuts pauses and dropped phrases, and never cuts into a neighbouring word', () => {
  const { segments, totalMs } = lay({ keep: [1, 2, 4, 5] })
  assert.equal(segments.length, 4)
  assert.ok(segments.every(({ start, end }) => end > start && (end <= 9 || start >= 10.5)), 'оговорка вырезана')
  assert.ok(totalMs < 13_000)
  const tight = phrasesOf([...say(0, 'Раз два.'), ...say(0.9, 'Три четыре.')])
  assert.equal(layoutPlan({ keep: [1, 2] }, { phrases: tight, sourceSeconds: 5 }).segments.length, 1, 'без паузы склейки нет')
  const [only] = layoutPlan({ keep: [2] }, { phrases: tight, sourceSeconds: 5 }).segments
  assert.ok(only.start >= 0.75 && only.start <= 0.9)
})

test('a phrase can be moved to the front and shortened by its own words', () => {
  const { segments, spoken } = lay({ keep: [{ phrase: 4, from: 'оставили', to: 'лучшее' }, 1] })
  assert.ok(segments[0].start > 17.5 && segments[1].start === 0)
  assert.equal(spoken[0].text, 'оставили только лучшее.')
  assert.throws(() => lay({ keep: [{ phrase: 4, from: 'кофе' }] }), /слов «кофе» нет во фразе 4/)
})

test('graphics land on their words, have time to be read and never overlap', () => {
  const { inserts, totalMs } = lay({ keep: [1, 2, 4, 5], show: [
    { phrase: 5, graphic: 'end', text: 'Приходите за десертом', sub: 'Кофейня «Зерно»' },
    { phrase: 1, graphic: 'title', text: 'Год — и выручка втрое больше' },
    { phrase: 2, word: 'в три раза', graphic: 'count', value: 3, from: 1, suffix: '×' },
    { phrase: 4, graphic: 'compare', leftTitle: 'Было', left: 'Полное меню', rightTitle: 'Стало', right: 'Только лучшее' }] })
  assert.deepEqual(inserts.map(({ presetId }) => presetId), ['g-title', 'g-count', 'g-compare', 'g-end'])
  assert.equal(inserts[0].startMs, 0)
  assert.equal(inserts.at(-1).endMs, totalMs)
  inserts.forEach((insert, index) => {
    assert.ok(insert.endMs - insert.startMs >= 1500, insert.presetId)
    if (index) assert.ok(insert.startMs >= inserts[index - 1].endMs, insert.presetId)
  })
})

test('a crowded plan says what does not fit; a zoom gives way to a graphic', () => {
  const note = text => ({ phrase: 1, graphic: 'note', text })
  assert.throws(() => lay({ keep: [1], show: [note('Первый вывод'), note('Второй вывод'), note('Третий вывод')] }), /не помещается.*Убери одну/s)
  const { inserts, notes } = lay({ keep: [1, 2], show: [{ phrase: 1, graphic: 'title', text: 'Год — и втрое больше' }, { phrase: 1, word: 'открылась', zoom: true }] })
  assert.deepEqual(inserts.map(({ presetId }) => presetId), ['g-title'])
  assert.match(notes[0], /наезд на фразе 1 убран/)
})

test('all mistakes of a plan come back at once', () => {
  assert.throws(() => lay({ keep: [1, 2], show: [{ phrase: 9, zoom: true }, { phrase: 1, graphic: 'pie' }, { phrase: 2, word: 'четыре', zoom: true }, { phrase: 1 }, { phrase: 1, graphic: 'title', текст: 'а' }] }), error => {
    for (const part of ['строка 1: фразы 9 нет в keep', 'строка 2: графики «pie» нет', 'строка 3: слов «четыре» нет', 'строка 4: укажи ровно одно', 'строка 5']) assert.ok(error.message.includes(part), part)
    return true
  })
  assert.throws(() => lay({ keep: [12] }), /фразы 12 нет, в исходнике их 5/)
})

test('every ready graphic fits the plan with its own example', () => {
  for (const vertical of [true, false]) for (const { id, example } of graphics) {
    const { inserts } = lay({ keep: [1, 2, 4, 5], show: [{ phrase: 2, graphic: id.slice(2), ...example }] }, { vertical })
    assert.equal(inserts[0].presetId, id)
  }
  assert.ok(graphics.every(({ id }) => planText().includes('- ' + id.slice(2) + ' · ')))
  assert.ok(planText().length < 6000, 'подсказка раздулась: ' + planText().length)
})

const projectId = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const sourceId = '791ef3fa-e37d-4b22-a206-b645c7560c70'
async function studio(brief = 'Рилс для кофейни Зерно', project = projectId, mediaRoot) {
  const root = await mkdtemp(join(tmpdir(), 'studio-plan-'))
  const [draftDir, media] = [join(root, 'draft'), mediaRoot ?? join(root, 'media')]
  const speech = join(media, ...transcriptFolder(project).split('/'))
  await mkdir(draftDir)
  await mkdir(speech, { recursive: true })
  await writeFile(join(speech, 'a.json'), JSON.stringify({ schemaVersion: 1, sourceSha256: 'd'.repeat(64), language: 'ru', duration: 25, words }))
  const card = { schemaVersion: 1, projectId: project, parentRevisionId: null, engineReleaseId: 'a'.repeat(40), compositionId: 'studio-demo', look, format: '9:16',
    sourceAssetId: sourceId, assets: [{ id: sourceId, path: 'a.mp4', sha256: 'd'.repeat(64), size: 1 }], cut: { segments: [{ start: 0, end: 25 }] }, captions: [], inserts: [], audioCues: [] }
  const file = name => join(draftDir, name)
  const write = (name, value) => writeFile(file(name), JSON.stringify(value))
  await write('studio-revision.json', card)
  const state = { projects: [{ id: project, title: 'Осенний ролик', brief }], revisions: [], workers: [{ engineReleaseId: 'b'.repeat(40), lastSeen: '2026-12-02T10:00:00Z' }] }
  const run = createCommands({ draftDir, mediaRoot: media, projectId: project, api: async path => path === 'state' ? state : { revisionId: sourceId } })
  return { run: (name, ...args) => run(name, args), write, media, draft: async () => JSON.parse(await readFile(file('studio-revision.json'), 'utf8')), done: () => rm(root, { recursive: true, force: true }) }
}
const plan = { keep: [1, 2, 4, 5], look: { colors: { accent: '#E07A3F' } }, show: [{ phrase: 1, graphic: 'title', text: 'Год — и выручка втрое больше' }, { phrase: 2, word: 'в три раза', graphic: 'count', value: 3, from: 1, suffix: '×' }] }

test('montage turns the plan into a card, and hand edits are not lost silently', async () => {
  const s = await studio()
  try {
    assert.match(await s.run('brief'), /1 \[0\.0–1\.6\] Кофейня открылась год назад\./)
    await assert.rejects(s.run('montage'), /Плана нет/)
    await s.write('studio-plan.json', plan)
    assert.match(await s.run('montage'), /^Смонтировано: [\d,]+ с\.[\s\S]*фраза 2: За этот год[\s\S]*g-count[\s\S]*Дальше — build\.$/)
    const card = await s.draft()
    assert.equal(card.cut.segments.length, 4)
    assert.equal(card.look.colors.accent.toUpperCase(), '#E07A3F')
    assert.equal(card.look.colors.ink, look.colors.ink)
    await s.run('montage')
    card.inserts[0].parameters.text = 'Поправил человек'
    await s.write('studio-revision.json', card)
    await assert.rejects(s.run('montage'), /правили не через план/)
    assert.equal((await s.draft()).inserts[0].parameters.text, 'Поправил человек')
    await s.run('montage', 'заново')
    assert.equal((await s.draft()).inserts[0].parameters.text, 'Год — и выручка втрое больше')
  } finally { await s.done() }
})

test('the plan names files by path and passes the format through; the wrong path is said plainly', async () => {
  const s = await studio()
  try {
    await mkdir(join(s.media, 'Клиенты', 'зерно'), { recursive: true })
    await writeFile(join(s.media, 'Клиенты', 'зерно', 'фото.jpg'), 'jpg')
    await writeFile(join(s.media, 'Клиенты', 'зерно', 'тихо.mp3'), 'mp3')
    const drawing = { name: 'Фото зала', background: 'paper', place: 'beside', elements: [{ kind: 'image', asset: 'Клиенты/зерно/фото.jpg', x: 47, y: 22, w: 70, h: 18 }, { kind: 'text', text: 'Наш зал', x: 47, y: 35, w: 70, size: 7 }] }
    await s.write('studio-plan.json', { keep: [1, 2], format: '16:9', music: 'Клиенты/зерно/тихо.mp3', show: [{ phrase: 2, word: 'в три раза', graphic: 'count', value: 3, source: 'из речи' }] })
    await s.run('montage')
    let card = await s.draft()
    assert.equal(card.format, '16:9')
    assert.equal(card.mix.music.assetId, card.assets.find(({ path }) => path.endsWith('тихо.mp3')).id)
    assert.equal(card.inserts[0].parameters.source, undefined)
    await s.write('studio-plan.json', { keep: [1, 2], format: '9:16', show: [{ phrase: 2, drawing }] })
    await s.run('montage')
    card = await s.draft()
    assert.equal(card.inserts[0].sketch.elements[0].asset, card.assets.find(({ path }) => path.endsWith('фото.jpg')).id)
    await s.write('studio-plan.json', { keep: [1], music: 'Клиенты/зерно/нет.mp3' })
    await assert.rejects(s.run('montage'), /Файл не найден/)
  } finally { await s.done() }
})

test('a weak drawing comes back once, the second time the author decides', async () => {
  const s = await studio()
  try {
    const drawing = { name: 'Чашка', background: 'paper', place: 'beside', elements: [{ kind: 'path', d: 'M10 10 H90 V90 H10 Z', x: 47, y: 25, size: 50, stroke: 'ink', line: 1 }] }
    await s.write('studio-plan.json', { keep: [1, 2], show: [{ phrase: 2, drawing }] })
    await assert.rejects(s.run('montage'), /Рисунок пока слабый[\s\S]*без подписей/)
    assert.equal((await s.draft()).inserts.length, 0)
    assert.match(await s.run('montage'), /Смонтировано/)
    assert.match(await s.run('montage'), /Смонтировано/)
    await s.run('build')
    await assert.rejects(s.run('montage'), /Рисунок пока слабый/)
  } finally { await s.done() }
})

test('the second reel finds the client by a declined name and takes the first reel as an example', async () => {
  const first = await studio('Новый клиент: рилс для кофейни «Зерно»')
  const other = '00000000-0000-4000-8000-0000000000b2'
  try {
    await first.write('studio-plan.json', { keep: [1, 2], style: 'soft', look: { colors: { accent: '#E07A3F' } }, show: [{ phrase: 2, word: 'в три раза', graphic: 'count', value: 3 }] })
    await first.run('montage')
    await first.run('build')
    await first.run('style-save', 'Кофейня', 'Зерно') // после сборки, как это делает нейросеть
    for (const brief of ['Ещё один рилс для кофейни «Зерно», до 14 секунд.', 'Рилс для «Зерна» про десерт']) {
      const second = await studio(brief, other, first.media)
      const told = await second.run('brief')
      assert.match(told, /Поставь стиль клиента: в плане "style": "Кофейня Зерно"/)
      assert.match(told, /Прошлый ролик «Осенний ролик»[\s\S]*"graphic":"count"/)
      await second.write('studio-plan.json', { keep: [2] })
      await second.run('montage')
      assert.deepEqual([(await second.draft()).look.name, (await second.draft()).look.colors.accent], ['Кофейня Зерно', '#E07A3F'])
      await second.done()
    }
    // Чужая кофейня стиль «Зерна» не получает, но нейросеть видит, кто уже есть.
    for (const brief of ['Рилс для кофейни «Угол»', 'Кофейня у дома открылась', 'Рилс для «Зерно и мёд»']) {
      const stranger = await studio(brief, other, first.media)
      assert.match(await stranger.run('brief'), /не поставлен[\s\S]*Клиенты на полке: «Кофейня Зерно»/)
      await stranger.write('studio-plan.json', { keep: [2] })
      await stranger.run('montage')
      assert.notEqual((await stranger.draft()).look.name, 'Кофейня Зерно')
      await stranger.done()
    }
  } finally { await first.done() }
})

test('a dark brand colour never becomes the text over video', async () => {
  const s = await studio()
  try {
    await s.write('studio-plan.json', { keep: [1, 2], look: { colors: { text: '#1F4D3A', ink: '#1F4D3A' } } })
    await s.run('montage')
    const { colors } = (await s.draft()).look
    assert.deepEqual([colors.text, colors.ink], ['#FFFFFF', '#1F4D3A'])
  } finally { await s.done() }
})

test('two versions per task, then the person decides; a request from the person starts over', async () => {
  const s = await studio()
  try {
    const reel = async (value, ...args) => {
      await s.write('studio-plan.json', { keep: [1, 2], show: [{ phrase: 2, word: 'в три раза', graphic: 'count', value }] })
      await s.run('montage')
      return s.run('build', args)
    }
    assert.doesNotMatch(await reel(3), /вторая версия/)
    assert.match(await reel(4), /вторая версия по заданию/)
    await assert.rejects(reel(5), /дальше решает человек/)
    assert.doesNotMatch(await reel(5, 'по', 'просьбе'), /вторая версия/)
  } finally { await s.done() }
})

test('a built reel becomes the pattern for the next one of the same client', async () => {
  const s = await studio()
  const next = await studio('Новый рилс, клиент — Кофейня Зерно!', '11111111-2222-4333-8444-555555555555', s.media)
  try {
    await s.write('studio-plan.json', { ...plan, show: [...plan.show, { phrase: 4, drawing: { name: 'Чашка', background: 'paper', place: 'beside', elements: [{ kind: 'text', text: 'Кофе', x: 47, y: 25, w: 70, size: 12 }] } }] })
    await s.run('montage')
    await s.run('build')
    assert.equal((await readShelf(s.media)).length, 0, 'без style-save на полку ничего не кладём')
    await s.run('style-save', 'Кофейня Зерно')
    const byHand = (await readShelf(s.media))[0].look
    await editOnShelf(s.media, { name: 'Кофейня Зерно', look: { ...byHand, radius: 7 } })
    await s.run('montage')
    await s.run('build')
    await s.run('build')
    const [client] = await readShelf(s.media)
    assert.equal(client.look.radius, 7, 'сборка ролика не затирает правку руками')
    assert.equal(client.reels.length, 1)
    assert.equal(client.reels[0].scenes.at(-1).show.drawing, 'Чашка')
    const brief = await next.run('brief')
    assert.match(brief, /"style": "Кофейня Зерно"/)
    assert.match(brief, /Прошлый ролик «Осенний ролик»[\s\S]*«За этот год выручка выросла в три раза\.» → \{"word":"в три раза","graphic":"count"/)
    await next.write('studio-plan.json', { keep: [1, 4], style: 'кофейня зерно', show: [{ phrase: 4, drawing: 'чашка' }] })
    await next.run('montage')
    const card = await next.draft()
    assert.equal(card.look.name, 'Кофейня Зерно')
    assert.equal(card.inserts[0].sketch.name, 'Чашка')
  } finally { await s.done(); await next.done() }
})

test('a thought cut off in the middle is named, a chosen part or a kept continuation is not', () => {
  const said = phrasesOf([['хороший', 0], ['пляж', 0.5], ['хорошая', 1], ['набережная', 2.6], ['зона', 3], ['и', 4.6], ['сейчас.', 5], ['Строят.', 5.6]]
    .map(([word, start]) => ({ word, start, end: start + 0.4 })))
  assert.deepEqual(said.map(({ text }) => text), ['хороший пляж хорошая', 'набережная зона', 'и сейчас.', 'Строят.'])
  const torn = keep => layoutPlan({ keep }, { phrases: said, sourceSeconds: 7 }).torn
  assert.match(torn([1, 3])[0], /фраза 1 кончается на «…хороший пляж хорошая».*фраза 2/)
  assert.deepEqual(torn([1, 2, 3]), [])
  assert.deepEqual(torn([{ phrase: 1, from: 'хороший', to: 'пляж' }, 4]), [])
  assert.match(torn([4, 2, 3]).join(), /фраза 2 .*продолжает фразу 1/)
  assert.match(torn([{ phrase: 2, from: 'зона' }, 3]).join(), /продолжает фразу 1/)
  assert.deepEqual(torn([1, 2, 3, 4]), [])
})
