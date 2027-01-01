import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { graphics, sketchOf } from '../packages/contracts/graphics.mjs'
import { linesOf, lookOf, looks } from '../packages/contracts/looks.mjs'
import { styleTechniques } from '../packages/contracts/style-techniques.mjs'
import { captionBand } from '../packages/contracts/sketch.mjs'
import { captionFits, clearOfFace, halfOf } from '../packages/graphics/stage.mjs'

const all = [...looks.map(item => item.look), lookOf({ styleId: 'vox' })]
const draw = (id, parameters, look, vertical = true) => sketchOf({ presetId: 'g-' + id, parameters, startMs: 0, endMs: graphics.find(item => item.id === 'g-' + id).durationMs }, vertical, look)

test('long lists and dialogues stay readable, do not collide and leave the caption its place', () => {
  const list = { title: 'Что входит в стоимость', items: ['Первоначальный взнос от двадцати процентов', 'Страховка', 'Оформление документов у нотариуса', 'Ремонт и мебель', 'Налог'] }
  const chat = { items: ['Можно ли купить дистанционно и не прилетать?', 'Да, по доверенности', 'А кто проверит документы?', 'Наш юрист'] }
  for (const look of all) for (const [id, value] of [['list', list], ['chat', chat]]) {
    const sketch = draw(id, value, look)
    // Больше 56% кадра графика не занимает: иначе у человека срезает рот.
    assert.ok(halfOf(sketch) <= 56)
    const items = sketch.elements.filter(item => item.kind === 'text').slice(id === 'list' ? 1 : 0)
    // 4% ширины — 43 точки в кадре 1080: мельче на телефоне не прочитать.
    for (const item of items) assert.ok(item.size >= 4, look.name + ' ' + id + ': ' + item.size.toFixed(2))
    items.slice(1).forEach((item, index) => assert.ok(item.y - item.h / 2 >= items[index].y + items[index].h / 2 - 0.3, look.name + ' ' + id + ': строки ' + index))
    assert.ok(items.at(-1).y + items.at(-1).h / 2 <= captionBand(true, halfOf(sketch))[0] + 0.5, look.name + ' ' + id + ': субтитр')
  }
})

test('the comparison bar never lies on the words under it', () => {
  for (const look of all) for (const vertical of [true, false]) {
    const { elements } = draw('count', { value: 15, from: 40, suffix: 'мин', caption: 'дорога до пляжа', source: 'Замер по навигатору' }, look, vertical)
    const bar = elements.filter(item => item.kind === 'line').at(-1)
    const words = elements.filter(item => item.kind === 'text')
    const under = bar.points[0][1] + bar.line * (vertical ? 0.5625 : 1) / 2
    for (const item of words) assert.ok(item.y - item.h >= under - 0.2, look.name)
  }
})

test('a name near a big face takes the caption place instead of shrinking', () => {
  const faces = { boxes: [[0.3, 0.3, 0.34, 0.24]] }
  for (const look of all) {
    const sketch = draw('name', { text: 'Анна Петрова', role: 'юрист по недвижимости' }, look)
    const placed = clearOfFace(sketch, faces, true, sketch.background === 'shade' ? 73 : 62)
    assert.ok(placed.elements[0].size >= 7, look.name + ': ' + placed.elements[0].size)
    assert.ok(placed.elements[0].y - placed.elements[0].h / 2 >= 56, look.name)
  }
  // Лицо выше: места под подбородком хватает, субтитр остаётся.
  const free = clearOfFace(draw('name', { text: 'Анна Петрова' }, looks[0].look), { boxes: [[0.35, 0.18, 0.3, 0.22]] }, true, 62)
  assert.equal(captionFits(free, true), true)
})

test('lines are balanced and keep every word', () => {
  const text = 'Первоначальный взнос от двадцати процентов'
  const lines = linesOf(text, 5, 80, 'golos', false)
  assert.equal(lines.join(' ').replaceAll('\u00a0', ' '), text)
  assert.ok(Math.min(...lines.map(line => line.length)) >= text.length / lines.length * 0.6)
})

test('every VOX technique has a still and a short clip', { skip: !existsSync(new URL('../apps/web/public/techniques/', import.meta.url)) && 'Optional preview clips' }, () => {
  for (const { code } of styleTechniques) for (const kind of ['.jpg', '.mp4']) assert.ok(existsSync(new URL('../apps/web/public/techniques/' + code + kind, import.meta.url)), code + kind)
})
