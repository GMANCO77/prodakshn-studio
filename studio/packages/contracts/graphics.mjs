import { refuse } from './errors.mjs'
import { sketchValue } from './sketch.mjs'

// Готовая графика, которая работает в любом стиле и не требует фото. Каждая — рисунок (sketch.mjs), собранный из полей:
// цвета, шрифты, плашки и движение берутся из стиля ролика, раскладка — из формата кадра.
// Полосу субтитров (66–77% высоты в 9:16, 79–91% в 16:9) графика оставляет свободной.

const text = (key, label, max = 80, required = true) => ({ key, label, type: 'text', max, required })
const lines = (key, label, min, max, length = 60) => ({ key, label, type: 'lines', min, max, length, required: true })
const number = (key, label, required = true) => ({ key, label, type: 'number', required })

const graphic = (id, title, use, durationMs, fields, example, build) => ({ id: 'g-' + id, title, use, durationMs, fields, example, build })
// Размер зависит от длины: короткое — крупно, длинное — мельче, но читаемо.
const fit = (value, big, small, long = 60) => Math.round((big - (big - small) * Math.min(1, value.length / long)) * 10) / 10
const spread = (count, from, to) => Array.from({ length: count }, (_, index) => count === 1 ? (from + to) / 2 : from + (to - from) * index / (count - 1))

export const graphics = [
  graphic('title', 'Заголовок', 'Начало ролика или новой части: тема одной фразой.', 2600,
    [text('text', 'Заголовок', 70), text('sub', 'Строка под ним', 60, false)],
    { text: 'Три ошибки при покупке квартиры', sub: 'и как их не сделать' },
    (p, { vertical, left, scale }) => ({ background: 'paper', elements: [
      { kind: 'text', text: p.text, x: 50, y: vertical ? 34 : 35, w: 84, h: vertical ? 33 : 46, size: scale(fit(p.text, 17, 10.5)), ...left, at: 80, sound: 'whoosh' },
      { kind: 'line', points: left.align ? [[8, vertical ? 53 : 61], [vertical ? 40 : 26, vertical ? 53 : 61]] : vertical ? [[32, 53], [68, 53]] : [[40, 61], [60, 61]], color: 'accent', line: 1.4, at: 420 },
      ...(p.sub ? [{ kind: 'text', text: p.sub, x: 50, y: vertical ? 58 : 70, w: 84, ...left, size: 5.6, font: 'body', weight: 500, at: 620 }] : [])
    ] })),
  graphic('list', 'Список по пунктам', 'Перечисление: пункты появляются по одному под речь.', 5000,
    [text('title', 'Заголовок списка', 50, false), lines('items', 'Пункты, каждый с новой строки', 2, 5)],
    { title: 'Что проверить', items: ['Документы на квартиру', 'Долги по коммуналке', 'Кто прописан'] },
    (p, { vertical, durationMs, left }) => {
      const count = p.items.length
      const top = p.title ? vertical ? 28 : 32 : vertical ? 22 : 20
      const rows = spread(count, top, vertical ? Math.min(60, top + count * 9) : Math.min(72, top + count * 12.5))
      const step = Math.min(900, durationMs * 0.62 / count)
      const size = vertical ? 7.2 : 6.8
      return { background: 'paper', elements: [
        ...(p.title ? [{ kind: 'text', text: p.title, x: 50, y: vertical ? 16 : 14, w: 84, h: vertical ? 11 : 16, size: fit(p.title, 11, 8, 50), ...left, at: 60 }] : []),
        ...p.items.flatMap((item, index) => [
          { kind: 'circle', x: vertical ? 13 : 19, y: rows[index], size: size * 1.35, fill: 'accent', at: 350 + step * index, enter: 'pop', sound: 'pop' },
          { kind: 'icon', name: 'check', x: vertical ? 13 : 19, y: rows[index], size: size * 0.8, color: 'onaccent', line: 1, at: 450 + step * index, enter: 'draw' },
          { kind: 'text', text: item, x: vertical ? 57 : 58, y: rows[index], w: vertical ? 74 : 70, h: vertical ? 8.4 : 12, size: fit(item, size, size * 0.78, 60), align: 'left', font: 'body', weight: 700, at: 420 + step * index, enter: 'left' }
        ])] }
    }),
  graphic('compare', 'Было и стало', 'Две стороны: до и после, миф и правда, дорого и дёшево.', 4200,
    [text('leftTitle', 'Слева: подпись', 24), text('left', 'Слева: текст', 60), text('rightTitle', 'Справа: подпись', 24), text('right', 'Справа: текст', 60)],
    { leftTitle: 'Было', left: '4 часа на отчёт', rightTitle: 'Стало', right: '10 минут на отчёт' },
    (p, { vertical, durationMs }) => {
      const second = Math.round(durationMs * 0.42)
      const [a, b] = vertical ? [{ x: 50, y: 26, w: 84, h: 20 }, { x: 50, y: 50, w: 84, h: 20 }] : [{ x: 27, y: 42, w: 40, h: 52 }, { x: 73, y: 42, w: 40, h: 52 }]
      const half = (box, title, body, good, at) => [
        { kind: 'box', ...box, ...(good ? { fill: 'accent' } : { stroke: 'ink' }), at, sound: good ? 'whoosh' : 'pop' },
        { kind: 'icon', name: good ? 'check' : 'cross', x: vertical ? 17 : box.x, y: vertical ? box.y : box.y - 15, size: vertical ? 11 : 12, color: good ? 'onaccent' : 'ink', line: 1.6, at: at + 220, enter: 'draw' },
        { kind: 'text', text: title, x: vertical ? 59 : box.x, y: vertical ? box.y - 5 : box.y - 1, w: vertical ? 58 : 34, size: 5.2, align: vertical ? 'left' : 'center', font: 'body', weight: 500, plate: 'none', color: good ? 'onaccent' : 'ink', at: at + 160 },
        { kind: 'text', text: body, x: vertical ? 59 : box.x, y: vertical ? box.y + 2.5 : box.y + 14, w: vertical ? 58 : 34, h: vertical ? 11 : 24, size: fit(body, 8.6, 5.4, 45), align: vertical ? 'left' : 'center', plate: 'none', color: good ? 'onaccent' : 'ink', at: at + 240 }
      ]
      return { background: 'paper', elements: [...half(a, p.leftTitle, p.left, false, 80), ...half(b, p.rightTitle, p.right, true, second)] }
    }),
  graphic('count', 'Счётчик', 'Одно важное число: сумма, срок, количество. Цифры набегают.', 2600,
    [number('value', 'Число'), text('prefix', 'Перед числом', 6, false), text('suffix', 'После числа', 10, false), text('caption', 'Что это за число', 50, false)],
    { value: 1200000, suffix: '₽', caption: 'переплата за десять лет' },
    (p, { vertical, durationMs, left }) => ({ background: 'accent', elements: [
      { kind: 'number', value: p.value, ...(p.prefix ? { prefix: p.prefix } : {}), ...(p.suffix ? { suffix: /^[\p{L}₽$€]/u.test(p.suffix) ? '\u00a0' + p.suffix : p.suffix } : {}), x: 50, y: vertical ? 38 : 40, w: left.align ? 84 : 90, ...left, size: vertical ? 30 : 34, color: 'onaccent', countMs: Math.min(1400, durationMs * 0.55), at: 60, sound: 'riser' },
      ...(p.caption ? [{ kind: 'text', text: p.caption, x: 50, y: vertical ? 54 : 67, w: 84, ...left, size: 6.6, font: 'body', weight: 700, plate: 'none', color: 'onaccent', at: 500 }] : [])
    ] })),
  graphic('ring', 'Доля в кольце', 'Процент: кольцо заполняется до нужного места.', 3000,
    [number('value', 'Процент, 0–100'), text('caption', 'О чём процент', 50, false)],
    { value: 73, caption: 'покупателей не читают договор' },
    (p, { vertical }) => {
      if (p.value < 0 || p.value > 100) refuse('Доля в кольце: процент от 0 до 100.')
      return { background: 'paper', elements: [
        { kind: 'ring', x: 50, y: vertical ? 35 : 36, size: vertical ? 62 : 56, value: p.value, line: 5.5, color: 'accent', at: 80, sound: 'swish' },
        { kind: 'number', value: p.value, suffix: '%', x: 50, y: vertical ? 35 : 36, w: 40, size: vertical ? 18 : 17, countMs: 1100, at: 120 },
        ...(p.caption ? [{ kind: 'text', text: p.caption, x: 50, y: vertical ? 60 : 72, w: 84, h: vertical ? 9 : 12, size: 5.8, font: 'body', weight: 700, plate: 'none', at: 600 }] : [])
      ] }
    }),
  graphic('growth', 'Линия роста', 'Динамика: линия поднимается или падает к последнему значению.', 3200,
    [{ key: 'values', label: 'Числа по порядку', type: 'series', min: 2, max: 8, required: true }, text('from', 'Подпись начала', 16, false), text('to', 'Подпись конца', 16, false), text('caption', 'О чём график', 50, false)],
    { values: [12, 18, 16, 27, 41, 60], from: 'Январь', to: 'Июнь', caption: 'Заявки с роликов' },
    (p, { vertical, left }) => {
      const [top, bottom] = vertical ? [30, 53] : [32, 63]
      const max = Math.max(...p.values, 1)
      const xs = spread(p.values.length, 14, 82)
      const points = p.values.map((value, index) => [Math.round(xs[index] * 10) / 10, Math.round((bottom - (bottom - top) * value / max) * 10) / 10])
      const last = points.at(-1)
      const up = p.values.at(-1) >= p.values[0]
      return { background: 'paper', elements: [
        ...(p.caption ? [{ kind: 'text', text: p.caption, x: 50, y: vertical ? 15 : 12, w: 84, h: vertical ? 9.5 : 13, size: fit(p.caption, 8.6, 6.4, 50), ...left, at: 60 }] : []),
        { kind: 'line', points: [[10, bottom + 2], [90, bottom + 2]], color: 'ink', line: 0.5, at: 120 },
        { kind: 'line', points, color: up ? 'accent' : 'ink', line: 2, enterMs: 1300, at: 260, sound: 'riser' },
        { kind: 'circle', x: last[0], y: last[1], size: 5, fill: up ? 'accent' : 'ink', at: 1500, enter: 'pop', sound: 'pop' },
        { kind: 'number', value: p.values.at(-1), x: Math.min(84, last[0]), y: Math.max(last[1] - (vertical ? 5 : 9), vertical ? 25 : 23), w: 30, size: 9, countMs: 700, at: 1250 },
        ...(p.from ? [{ kind: 'text', text: p.from, x: 18, y: bottom + (vertical ? 5 : 8), w: 26, size: 4.6, font: 'body', weight: 500, plate: 'none', at: 300 }] : []),
        ...(p.to ? [{ kind: 'text', text: p.to, x: 80, y: bottom + (vertical ? 5 : 8), w: 26, size: 4.6, font: 'body', weight: 500, plate: 'none', at: 1500 }] : [])
      ] }
    }),
  graphic('bars', 'Столбики с подписями', 'Сравнить несколько величин. Самый большой выделен.', 3400,
    [{ key: 'values', label: 'Числа по порядку', type: 'series', min: 2, max: 6, required: true }, lines('labels', 'Подписи, каждая с новой строки', 2, 6, 24), text('caption', 'О чём сравнение', 50, false)],
    { values: [20, 35, 80], labels: ['Сайт', 'Реклама', 'Ролики'], caption: 'Откуда приходят клиенты' },
    (p, { vertical, left }) => {
      if (p.labels.length !== p.values.length) refuse('Столбики с подписями: подписей столько же, сколько чисел.')
      return { background: 'paper', elements: [
        ...(p.caption ? [{ kind: 'text', text: p.caption, x: 50, y: vertical ? 15 : 12, w: 84, h: vertical ? 9.5 : 13, size: fit(p.caption, 8.6, 6.4, 50), ...left, at: 60 }] : []),
        { kind: 'bars', x: 50, y: vertical ? 41 : 47, w: vertical ? 84 : 66, h: vertical ? 38 : 56, values: p.values, labels: p.labels, accentIndex: p.values.indexOf(Math.max(...p.values)), size: 4.8, at: 200, sound: 'swish' }
      ] }
    }),
  graphic('steps', 'Шаги по порядку', 'Как это работает: от первого шага к последнему по линии.', 4600,
    [lines('items', 'Шаги, каждый с новой строки', 2, 4, 40)],
    { items: ['Заявка', 'Замер', 'Договор', 'Ремонт'] },
    (p, { vertical, durationMs }) => {
      const count = p.items.length
      const spots = vertical ? spread(count, 18, 58).map(y => [20, y]) : spread(count, 16, 84).map(x => [x, 38])
      const step = Math.min(1000, durationMs * 0.7 / count)
      return { background: 'paper', elements: [
        ...spots.slice(1).map((spot, index) => ({ kind: 'line', points: [spots[index], spot], color: 'accent', line: 1.1, at: 380 + step * index, enterMs: Math.max(200, step * 0.6) })),
        ...p.items.flatMap((item, index) => [
          { kind: 'circle', x: spots[index][0], y: spots[index][1], size: vertical ? 15 : 17, fill: 'accent', at: 120 + step * index, enter: 'pop', sound: 'pop' },
          { kind: 'text', text: String(index + 1), x: spots[index][0], y: spots[index][1], size: vertical ? 8 : 9, plate: 'none', color: 'onaccent', at: 180 + step * index, enter: 'fade' },
          vertical ? { kind: 'text', text: item, x: 63, y: spots[index][1], w: 62, h: 10, size: fit(item, 8, 5.6, 40), align: 'left', plate: 'none', at: 240 + step * index, enter: 'left' } :
            { kind: 'text', text: item, x: spots[index][0], y: 62, w: 88 / count, size: fit(item, 6.6, 4.8, 40), plate: 'none', at: 240 + step * index, enter: 'rise' }
        ])] }
    }),
  graphic('quote', 'Цитата', 'Сильная мысль героя или чужие слова.', 3600,
    [text('text', 'Слова', 140), text('author', 'Чьи', 50, false)],
    { text: 'Дешёвый ремонт делают дважды', author: 'Прораб с опытом 20 лет' },
    (p, { vertical, left, scale }) => ({ background: 'paper', elements: [
      { kind: 'path', d: 'M10 80 C10 45 22 25 45 18 L48 28 C36 34 31 43 31 52 L45 52 L45 80 Z M55 80 C55 45 67 25 90 18 L93 28 C81 34 76 43 76 52 L90 52 L90 80 Z', x: vertical ? 18 : 14, y: vertical ? 19 : 18, size: 17, fill: 'accent', at: 60, enter: 'pop' },
      { kind: 'text', text: p.text, x: 50, y: vertical ? 40 : 45, w: 84, h: vertical ? 30 : 40, size: scale(fit(p.text, 12, 6.2, 120)), ...left, plate: 'none', at: 220, sound: 'rustle' },
      ...(p.author ? [{ kind: 'text', text: p.author, x: 50, y: vertical ? 59 : 71, w: 84, ...left, size: 4.8, font: 'body', weight: 500, plate: 'none', at: 800 }] : [])
    ] })),
  graphic('name', 'Имя и роль', 'Представить говорящего. Стоит поверх видео, лицо не закрывает.', 3000,
    [text('text', 'Имя', 40), text('role', 'Кто это', 50, false)],
    { text: 'Анна Петрова', role: 'юрист по недвижимости' },
    (p, { vertical }) => ({ background: 'none', elements: [
      { kind: 'text', text: p.text, x: vertical ? 44 : 31, y: vertical ? 56 : 66, w: vertical ? 78 : 50, size: fit(p.text, 8, 6, 40), align: 'left', plate: 'auto', at: 40, enter: 'left', sound: 'swish' },
      ...(p.role ? [{ kind: 'text', text: p.role, x: vertical ? 44 : 31, y: vertical ? 62 : 74.5, w: vertical ? 78 : 50, size: 4.6, align: 'left', font: 'body', weight: 700, plate: 'none', at: 240, enter: 'left' }] : [])
    ] })),
  graphic('note', 'Тезис поверх видео', 'Короткий вывод на плашке, пока человек говорит.', 2400,
    [text('text', 'Тезис', 50)], { text: 'Сначала договор, потом деньги' },
    (p, { vertical }) => ({ background: 'none', elements: [
      { kind: 'text', text: p.text, x: 50, y: vertical ? 59 : 69, w: 82, h: vertical ? 11 : 16, size: fit(p.text, 9, 6.6, 45), plate: 'auto', at: 0, sound: 'pop' }
    ] })),
  graphic('chat', 'Переписка', 'Диалог или вопросы клиентов: сообщения приходят по очереди.', 4800,
    [lines('items', 'Сообщения по очереди, каждое с новой строки', 2, 4, 70)],
    { items: ['Сколько стоит ремонт?', 'Скажу точно после замера', 'А замер платный?'] },
    (p, { vertical, durationMs }) => {
      const count = p.items.length
      const rows = spread(count, vertical ? 18 : 16, vertical ? 58 : 68)
      const step = Math.min(1300, durationMs * 0.75 / count)
      return { background: 'paper', elements: p.items.flatMap((item, index) => {
        const mine = index % 2 === 1
        const x = mine ? 60 : 40
        const h = vertical ? 11 : 17
        return [
          { kind: 'box', x, y: rows[index], w: 70, h, radius: 4, ...(mine ? { fill: 'accent' } : { fill: 'accent2' }), at: 120 + step * index, enter: 'pop', sound: 'pop' },
          { kind: 'text', text: item, x, y: rows[index], w: 62, h: h * 0.76, size: fit(item, 6.4, 4.4, 60), font: 'body', weight: 700, plate: 'none', color: mine ? 'onaccent' : 'onaccent2', at: 200 + step * index, enter: 'fade' }
        ]
      }) }
    }),
  graphic('end', 'Призыв в конце', 'Последние секунды: что сделать зрителю.', 3000,
    [text('text', 'Что сделать', 50), text('sub', 'Адрес, ник или телефон', 40, false)],
    { text: 'Запишитесь на разбор', sub: '@anna.law' },
    (p, { vertical, left, scale }) => ({ background: 'accent', elements: [
      { kind: 'text', text: p.text, x: 50, y: vertical ? 34 : 35, w: 84, h: vertical ? 32 : 44, size: scale(fit(p.text, 15, 10, 40)), ...left, plate: 'none', color: 'onaccent', at: 60, sound: 'whoosh' },
      ...(p.sub ? [
        { kind: 'box', x: left.align && !vertical ? 33 : 50, y: vertical ? 56 : 68, w: vertical ? 84 : 50, h: vertical ? 9 : 15, fill: 'onaccent', radius: 3, at: 480, enter: 'pop', sound: 'click', loop: 'pulse' },
        { kind: 'text', text: p.sub, x: left.align && !vertical ? 33 : 50, y: vertical ? 56 : 68, w: vertical ? 70 : 46, size: 6.4, font: 'body', weight: 700, plate: 'none', color: 'accent', at: 540, enter: 'fade', loop: 'pulse' }] : [])
    ] }))
]

// Раскладка под кадр и стиль: выравнивание и размер крупных слов.
const layout = (vertical, durationMs, look) => ({ vertical, durationMs, left: look?.align === 'left' ? { align: 'left' } : {},
  scale: size => Math.min(24, size * (look?.scale ?? 1)) })

export const findGraphic = id => graphics.find(item => item.id === id)

export function graphicParameters(item, value) {
  const where = 'Графика «' + item.title + '»'
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse(where + ': нужны поля ' + item.fields.map(field => field.key).join(', ') + '.')
  const extra = Object.keys(value).find(key => !item.fields.some(field => field.key === key))
  if (extra) refuse(where + ': поля «' + String(extra).slice(0, 40) + '» нет. Есть: ' + item.fields.map(field => field.key).join(', ') + '.')
  const result = {}
  for (const { key, label, type, max, min, length, required } of item.fields) {
    const given = value[key]
    const say = message => refuse(where + ', ' + key + ' (' + label + '): ' + message)
    const word = (entry, limit) => {
      if (typeof entry !== 'string' || !entry.trim() || entry.length > limit || /[\u0000-\u001f]/.test(entry)) say('текст до ' + limit + ' символов, одной строкой.')
      return entry.trim()
    }
    if (given === undefined || given === null || given === '') { if (required) say('поле обязательно.'); continue }
    if (type === 'text') result[key] = word(given, max)
    else if (type === 'lines') {
      if (!Array.isArray(given) || given.length < min || given.length > max) say('список от ' + min + ' до ' + max + ' строк.')
      result[key] = given.map(entry => word(entry, length))
    } else if (type === 'series') {
      if (!Array.isArray(given) || given.length < min || given.length > max || given.some(entry => typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0 || entry > 1e9) || !given.some(entry => entry > 0)) {
        say('от ' + min + ' до ' + max + ' чисел, не меньше нуля.')
      }
      result[key] = given
    } else {
      if (typeof given !== 'number' || !Number.isFinite(given) || Math.abs(given) > 1e9) say('число.')
      result[key] = given
    }
  }
  item.build(result, layout(true, item.durationMs))
  return result
}

// Рисунок вставки: свой (sketch) или собранный из готовой графики.
export function sketchOf(insert, vertical, look) {
  if (insert.sketch) return insert.sketch
  const item = findGraphic(insert.presetId)
  return item ? item.build(insert.parameters, layout(vertical, insert.endMs - insert.startMs, look)) : null
}

// Готовая графика как заготовка своего рисунка: нейросеть берёт её и меняет под клиента.
export const graphicSketch = (item, vertical, look, parameters = item.example) =>
  sketchValue(item.build(parameters, layout(vertical, item.durationMs, look)))
