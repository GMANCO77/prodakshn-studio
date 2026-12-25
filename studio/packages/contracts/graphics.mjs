import { refuse } from './errors.mjs'
import { sketchValue } from './sketch.mjs'
import { contrast, fitted, fonts, linesOf, mix } from './looks.mjs'

// Готовая графика, которая работает в любом стиле и не требует фото. Каждая — рисунок (sketch.mjs), собранный из полей:
// цвета, шрифты, плашки и движение берутся из стиля ролика, раскладка — из формата кадра.
// Правила — База/знания/ai-tells.md и стандарт.md: человек остаётся в кадре, число не накручивается, без рамок-карточек,
// значков-штампов и отскоков; у цифры есть источник; старое бледнеет, когда звучит новое.

// Человек целиком, контур в поле 100×100.
const person = 'M50 4 C59 4 65 11 65 20 C65 29 59 36 50 36 C41 36 35 29 35 20 C35 11 41 4 50 4 Z M26 96 V60 C26 47 36 41 50 41 C64 41 74 47 74 60 V96 Z'

const text = (key, label, max = 80, required = true) => ({ key, label, type: 'text', max, required })
const lines = (key, label, min, max, length = 60) => ({ key, label, type: 'lines', min, max, length, required: true })
const number = (key, label, required = true) => ({ key, label, type: 'number', required })
// beside — графика на половине экрана, человек виден рядом; full — весь экран, только для главной мысли.
const places = ['beside', 'full']
const place = { key: 'place', label: 'Где стоит', type: 'choice', options: places, titles: ['Рядом с человеком', 'На весь экран'], required: false }
const source = text('source', 'Откуда цифра', 60, false)

const graphic = (id, title, use, durationMs, fields, example, build) => ({ id: 'g-' + id, title, use, durationMs, fields, example, build })
const spread = (count, from, to) => Array.from({ length: count }, (_, index) => count === 1 ? (from + to) / 2 : from + (to - from) * index / (count - 1))

// Место, где можно рисовать: % ширины и высоты кадра. Верх (11,5%), низ (25%) и правый край в 9:16 занимают кнопки соцсетей.
// half — сколько кадра занимает графика рядом с человеком; open: slide — выезжает, cut — встаёт склейкой.
function stage(p, vertical, half = 50, open = 'slide') {
  const beside = (p.place ?? 'beside') === 'beside'
  const [x0, x1, y0, y1] = vertical ? beside ? [8, 90, 12.5, half - 10] : [8, 90, 14, 59] : beside ? [4.5, half - 4.5, 12, 88] : [9, 91, 11, 74]
  const at = share => y0 + (y1 - y0) * share
  return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, at, tall: share => (y1 - y0) * share, beside,
    ground: (background, elements) => ({ background, ...(beside ? { place: 'beside', ...(half === 50 ? {} : { half }), ...(open === 'slide' ? {} : { open }) } : {}), elements }) }
}
// Сколько кадра отдать словам: короткому списку хватает половины, длинному — больше, иначе буквы мельчают.
// Не больше 56%: дальше у человека срезает рот (проверка рендером 2026-12-25).
const roomFor = items => items.length > 3 || items.join('').length > 70 ? 56 : 50
const quoted = value => /^[«"“]/.test(value) ? value : '«' + value + '»'
const unit = value => /^[\p{L}₽$€]/u.test(value) ? '\u00a0' + value : value
const origin = (p, s, left, at) => p.source ? [{ kind: 'text', text: p.source, x: s.cx, y: s.y1, w: s.w, h: s.tall(0.1), valign: 'bottom', ...left, size: 4.2, font: 'body', weight: 500, opacity: 0.75, at, enter: 'fade' }] : []

export const graphics = [
  graphic('title', 'Заголовок', 'Начало ролика или новой части: то, что говорят, одной фразой крупно прямо на видео. В вертикальном кадре субтитр на это время прячется.', 2600,
    [text('text', 'Заголовок', 60), text('sub', 'Строка под ним', 40, false)],
    { text: 'Три ошибки при покупке квартиры', sub: 'и как их не сделать' },
    (p, { vertical, scale }) => ({ background: 'shade', elements: [
      { kind: 'text', text: p.text, x: vertical ? 47 : 25, y: vertical ? p.sub ? 56 : 59 : 41, w: vertical ? 78 : 41, h: vertical ? p.sub ? 17 : 24 : 46, size: scale(16), align: 'left', at: 80, sound: 'whoosh' },
      ...(p.sub ? [{ kind: 'text', text: p.sub, x: vertical ? 47 : 25, y: vertical ? 69 : 71, w: vertical ? 78 : 41, h: vertical ? 5 : 9, size: 6, align: 'left', font: 'body', weight: 700, plate: 'solid', at: 700, enter: 'fade' }] : [])
    ] })),
  graphic('list', 'Список под речь', 'Перечисление: новый пункт яркий, сказанные бледнеют. Время пунктов — под слова.', 5000,
    [text('title', 'Заголовок списка', 40, false), lines('items', 'Пункты, каждый с новой строки', 2, 5, 46)],
    { title: 'Что проверить', items: ['Документы на квартиру', 'Долги по коммуналке', 'Кто прописан'] },
    (p, { vertical, durationMs, left, stack }) => {
      const s = stage(p, vertical, vertical ? roomFor(p.items) : 50)
      const count = p.items.length
      const from = p.title ? 0.24 : 0
      const step = Math.min(1500, durationMs * 0.78 / count)
      const { size, rows } = stack(p.items, s, from, 0.97, 11)
      return s.ground('paper', [
        ...(p.title ? [{ kind: 'text', text: p.title, x: s.cx, y: s.y0, valign: 'top', w: s.w, h: s.tall(0.16), size: 5, ...left, font: 'body', weight: 500, opacity: 0.8, at: 80, enter: 'fade' }] : []),
        ...p.items.map((item, index) => ({ kind: 'text', text: item, x: s.cx, ...rows[index], w: s.w, size, ...left, plate: 'accent', at: 220 + step * index,
          ...(index ? {} : { sound: 'swish' }), ...(index < count - 1 ? { to: { opacity: 0.6, at: 520 + step * (index + 1), ms: 300 } } : {}) }))
      ])
    }),
  graphic('compare', 'Было и стало', 'Старое зачёркивается, новое встаёт на его место: до и после, миф и правда.', 4200,
    [text('leftTitle', 'Старое: подпись', 24), text('left', 'Старое: текст', 50), text('rightTitle', 'Новое: подпись', 24), text('right', 'Новое: текст', 50), place],
    { leftTitle: 'Было', left: '4 часа на отчёт', rightTitle: 'Стало', right: '10 минут на отчёт' },
    (p, { vertical, durationMs, left, scale }) => {
      const s = stage(p, vertical, 50, 'cut')
      const turn = Math.round(durationMs * 0.42)
      const label = (value, y, at) => ({ kind: 'text', text: value, x: s.cx, y: s.at(y), valign: 'top', w: s.w, h: s.tall(0.12), ...left, size: 4.8, font: 'body', weight: 600, opacity: 0.8, at, enter: 'fade' })
      return s.ground('paper', [
        label(p.leftTitle, 0, 80),
        { kind: 'text', text: p.left, x: s.cx, y: s.at(0.13), valign: 'top', w: s.w, h: s.tall(0.24), ...left, size: 9, at: 160, strikeAt: turn, to: { opacity: 0.5, at: turn + 200, ms: 300 } },
        label(p.rightTitle, 0.52, turn + 160),
        { kind: 'text', text: p.right, x: s.cx, y: s.at(0.65), valign: 'top', w: s.w, h: s.tall(0.35), ...left, size: scale(15), plate: 'accent', at: turn + 260, sound: 'stamp' }
      ])
    }),
  graphic('count', 'Крупное число', 'Одно важное число прямо на видео, субтитр на это время прячется. С полем «сколько было» разницу показывают две полосы рядом с человеком.', 2800,
    [number('value', 'Число'), number('from', 'Сколько было (станет полосой для сравнения)', false), text('prefix', 'Перед числом', 6, false), text('suffix', 'После числа', 10, false), text('caption', 'Что это за число', 50, false), source],
    { value: 1200000, suffix: '₽', caption: 'переплата за десять лет' },
    (p, { vertical, left, strong }) => {
      const was = p.from !== undefined
      const s = stage(p, vertical, 50, 'cut')
      const sign = { ...(p.prefix ? { prefix: p.prefix } : {}), ...(p.suffix ? { suffix: unit(p.suffix) } : {}) }
      const about = (share, at) => p.caption ? [{ kind: 'text', text: p.caption, x: s.cx, y: s.at(p.source ? share - 0.14 : share), valign: 'bottom', w: s.w, h: s.tall(0.15), ...left, size: 6, font: 'body', weight: 700, at, enter: 'fade' }] : []
      const [x, w] = vertical ? [47, 78] : [25, 41]
      const line = (value, y, h, size, at, more) => value ? [{ kind: 'text', text: value, x, y, w, h, size, align: 'left', font: 'body', weight: 700, at, enter: 'fade', ...more }] : []
      if (!was) return { background: 'shade', elements: [
        { kind: 'number', value: p.value, ...sign, x, y: vertical ? 57 : 38, w, align: 'left', size: vertical ? 18 : 22, at: 60, enter: 'rise', sound: 'thud' },
        ...line(p.caption, vertical ? 66.4 : 58, vertical ? 6.6 : 14, 7.4, 420), ...line(p.source, vertical ? 71.6 : 70, vertical ? 3 : 6, 4.2, 760, { weight: 500, opacity: 0.8 })
      ] }
      // Подпись и источник вместе: число и полоса поднимаются, чтобы не лечь на слова.
      const full = Boolean(p.caption && p.source)
      // Длина полос — настоящее отношение чисел.
      const max = Math.max(Math.abs(p.from), Math.abs(p.value), 1e-9)
      // Полосы стоят там же, где числа: слева или по центру, как выравнивает стиль.
      const bar = (value, y, color, line, at) => {
        const long = (s.w - 2) * Math.max(0.03, Math.abs(value) / max)
        const from = left.align === 'left' ? s.x0 + 1 : s.cx - long / 2
        return { kind: 'line', points: [[from, s.at(y)], [from + long, s.at(y)]], color, line, at, enterMs: 620 }
      }
      return s.ground('paper', [
        { kind: 'number', value: p.from, ...sign, x: s.cx, y: s.y0, valign: 'top', w: s.w, ...left, size: 6, font: 'body', weight: 700, at: 60, enter: 'fade' },
        { ...bar(p.from, 0.22, 'ink', 2.4, 140), opacity: 0.45 },
        { kind: 'number', value: p.value, ...sign, x: s.cx, y: s.at(full ? 0.4 : 0.46), w: s.w, ...left, size: full ? 13 : 17, at: 860, enter: 'fade' },
        { ...bar(p.value, full ? 0.6 : 0.7, strong, full ? 3.4 : 4.4, 760), sound: 'riser' },
        ...about(1, 1300), ...origin(p, s, left, 1400)
      ])
    }),
  graphic('share', 'Доля людей', 'Процент фигурками: сколько человек из десяти.', 3600,
    [number('value', 'Процент, 0–100'), text('caption', 'О чём процент', 50, false), source, place],
    { value: 73, caption: 'покупателей не читают договор' },
    (p, { vertical, left, strong }) => {
      if (p.value < 0 || p.value > 100) refuse('Доля людей: процент от 0 до 100.')
      const s = stage(p, vertical)
      const count = Math.round(p.value / 10)
      const columns = vertical || !s.beside ? 10 : 5
      const step = s.w / columns
      const size = vertical ? Math.min(12, step * 1.32) : 12.5
      const rows = 10 / columns
      return s.ground('paper', [
        ...Array.from({ length: 10 }, (_, index) => ({ kind: 'path', d: person, x: s.x0 + step * (index % columns + 0.5), y: s.at(rows > 1 ? 0.1 + 0.22 * Math.floor(index / columns) : 0.14), size,
          fill: index < count ? strong : 'ink', opacity: index < count ? 1 : 0.16, at: index < count ? 260 + index * 60 : 80, enter: index < count ? 'rise' : 'fade', ...(index === 0 ? { sound: 'swish' } : {}) })),
        { kind: 'number', value: p.value, suffix: '%', x: s.cx, y: s.at(rows > 1 ? p.source ? 0.54 : 0.6 : p.source ? 0.46 : 0.53), w: s.w, ...left, size: vertical ? p.source ? 13 : 17 : 16, at: 300 + count * 60, enter: 'rise' },
        ...(p.caption ? [{ kind: 'text', text: p.caption, x: s.cx, y: s.at(p.source ? 0.85 : 1), valign: 'bottom', w: s.w, h: s.tall(p.source ? 0.18 : 0.2), ...left, size: 6, font: 'body', weight: 700, at: 620 + count * 60, enter: 'fade' }] : []),
        ...origin(p, s, left, 1000)
      ])
    }),
  graphic('growth', 'Линия роста', 'Динамика: линия идёт к последнему значению.', 3400,
    [{ key: 'values', label: 'Числа по порядку', type: 'series', min: 2, max: 8, required: true }, text('from', 'Подпись начала', 16, false), text('to', 'Подпись конца', 16, false), text('caption', 'О чём график', 50, false), source, place],
    { values: [12, 18, 16, 27, 41, 60], from: 'Январь', to: 'Июнь', caption: 'Заявки с роликов' },
    (p, { vertical, left, strong }) => {
      const s = stage(p, vertical)
      const [top, bottom] = [s.at(p.caption ? 0.34 : 0.2), s.at(p.source ? 0.72 : 0.82)]
      const max = Math.max(...p.values, 1)
      const xs = spread(p.values.length, s.x0 + 1.5, s.x1 - s.w * 0.2)
      const points = p.values.map((value, index) => [Math.round(xs[index] * 10) / 10, Math.round((bottom - (bottom - top) * value / max) * 10) / 10])
      const last = points.at(-1)
      const label = (value, x, align, at) => ({ kind: 'text', text: value, x, y: bottom + s.tall(0.05), valign: 'top', w: s.w * 0.4, h: s.tall(0.12), size: 4.2, align, font: 'body', weight: 500, at, enter: 'fade' })
      return s.ground('paper', [
        ...(p.caption ? [{ kind: 'text', text: p.caption, x: s.cx, y: s.y0, valign: 'top', w: s.w, h: s.tall(0.2), size: 7.6, ...left, at: 80 }] : []),
        { kind: 'line', points, color: strong, line: 1.8, enterMs: 1300, at: 260, sound: 'riser' },
        { kind: 'circle', x: last[0], y: last[1], size: 4, fill: strong, at: 1500, enter: 'fade' },
        { kind: 'number', value: p.values.at(-1), x: s.x1 - s.w * 0.085, y: last[1], w: s.w * 0.17, size: 11, at: 1460, enter: 'rise' },
        ...(p.from ? [label(p.from, s.x0 + s.w * 0.2, 'left', 300)] : []),
        ...(p.to ? [label(p.to, last[0], 'center', 1500)] : []),
        ...origin(p, s, left, 1700)
      ])
    }),
  graphic('bars', 'Столбики с подписями', 'Сравнить несколько величин. Самый большой выделен.', 3400,
    [{ key: 'values', label: 'Числа по порядку', type: 'series', min: 2, max: 6, required: true }, lines('labels', 'Подписи, каждая с новой строки', 2, 6, 24), text('caption', 'О чём сравнение', 50, false), source, place],
    { values: [20, 35, 80], labels: ['Сайт', 'Реклама', 'Ролики'], caption: 'Откуда приходят клиенты' },
    (p, { vertical, left, strong }) => {
      if (p.labels.length !== p.values.length) refuse('Столбики с подписями: подписей столько же, сколько чисел.')
      const s = stage(p, vertical)
      const [top, bottom] = [p.caption ? 0.2 : 0, p.source ? 0.86 : 1]
      return s.ground('paper', [
        ...(p.caption ? [{ kind: 'text', text: p.caption, x: s.cx, y: s.y0, valign: 'top', w: s.w, h: s.tall(0.18), size: 7.6, ...left, at: 80 }] : []),
        { kind: 'bars', x: s.cx, y: s.at((top + bottom) / 2), w: s.w, h: s.tall(bottom - top), values: p.values, labels: p.labels, color: strong, accentIndex: p.values.indexOf(Math.max(...p.values)), size: 4.2, at: 240, sound: 'swish' },
        ...origin(p, s, left, 1300)
      ])
    }),
  graphic('steps', 'Шаги по порядку', 'Как это работает: путь сверху, под ним крупно тот шаг, о котором говорят.', 4800,
    [lines('items', 'Шаги, каждый с новой строки', 2, 5, 40), place],
    { items: ['Заявка', 'Замер', 'Договор', 'Ремонт'] },
    (p, { vertical, durationMs, left, scale, strong }) => {
      const s = stage(p, vertical, 46, 'cut')
      const count = p.items.length
      const step = (durationMs - 300) / count
      const xs = spread(count, s.x0 + 2, s.x1 - 2)
      const y = s.at(0.08)
      return s.ground('paper', [
        { kind: 'line', points: [[xs[0], y], [xs.at(-1), y]], color: 'ink', line: 0.35, at: 60 },
        ...xs.slice(1).map((x, index) => ({ kind: 'line', points: [[xs[index], y], [x, y]], color: strong, line: 1.3, at: Math.round(120 + step * (index + 1) - 260), enterMs: 300 })),
        ...xs.map((x, index) => ({ kind: 'circle', x, y, size: 3.6, fill: strong, at: Math.round(120 + step * index), enter: 'fade', ...(index ? { sound: 'tick' } : {}) })),
        ...p.items.flatMap((item, index) => {
          const time = { at: Math.round(140 + step * index), ...(index < count - 1 ? { out: Math.round(140 + step * (index + 1) - 180) } : {}) }
          return [{ kind: 'text', text: 'Шаг ' + (index + 1), x: s.cx, y: s.at(0.2), valign: 'top', w: s.w, h: s.tall(0.18), ...left, size: 5, font: 'body', weight: 500, opacity: 0.75, enter: 'fade', ...time },
            { kind: 'text', text: item, x: s.cx, y: s.at(0.42), valign: 'top', w: s.w, h: s.tall(0.58), ...left, size: scale(18), ...time }]
        })
      ])
    }),
  graphic('quote', 'Цитата', 'Чужие слова: отзыв, правило, строка из договора. Маркер проходит по строкам, пока идёт вставка.', 3600,
    [text('text', 'Слова', 140), text('author', 'Чьи', 50, false)],
    { text: 'Дешёвый ремонт делают дважды', author: 'Прораб с опытом 20 лет' },
    (p, { vertical, durationMs, left, scale, tint }) => {
      const s = stage(p, vertical, 50, 'cut')
      return s.ground('paper', [
        ...(p.author ? [{ kind: 'text', text: p.author, x: s.cx, y: s.y0, valign: 'top', w: s.w, h: s.tall(0.13), ...left, size: 4.8, font: 'body', weight: 600, opacity: 0.8, at: 40, enter: 'fade' }] : []),
        { kind: 'text', text: quoted(p.text), x: s.cx, y: s.at(p.author ? 0.6 : 0.5), w: s.w, h: s.tall(p.author ? 0.78 : 1), size: scale(11.5), ...left, plate: 'marker', plateColor: tint, color: 'ink', markMs: Math.round(durationMs * 0.6), at: 80, enter: 'fade', sound: 'rustle' }
      ])
    }),
  graphic('name', 'Имя и роль', 'Представить говорящего один раз. Стоит поверх видео, на лицо не ложится.', 3000,
    [text('text', 'Имя', 40), text('role', 'Кто это', 50, false)],
    { text: 'Анна Петрова', role: 'юрист по недвижимости' },
    (p, { vertical, bare }) => ({ background: bare ? 'shade' : 'none', elements: [
      { kind: 'text', text: p.text, x: vertical ? 47 : 31, y: vertical ? 53 : 64, w: vertical ? 78 : 50, h: vertical ? 4.9 : 9, size: 8, align: 'left', plate: 'auto', at: 40, sound: 'swish' },
      ...(p.role ? [{ kind: 'text', text: p.role, x: vertical ? 47 : 31, y: vertical ? 59.2 : 75, w: vertical ? 78 : 50, h: vertical ? 4.4 : 7, size: 5.4, align: 'left', font: 'body', weight: 700, plate: 'none', at: 240, enter: 'fade' }] : [])
    ] })),
  graphic('note', 'Тезис поверх видео', 'Короткий вывод на плашке, пока человек говорит. На лицо не ложится.', 2400,
    [text('text', 'Тезис', 50)], { text: 'Сначала договор, потом деньги' },
    (p, { vertical, bare }) => ({ background: bare ? 'shade' : 'none', elements: [
      { kind: 'text', text: p.text, x: 50, y: vertical ? 56 : 69, w: 82, h: vertical ? 10 : 16, size: 9, plate: 'auto', at: 0, sound: 'pop' }
    ] })),
  graphic('chat', 'Вопрос и ответ', 'Диалог словами: вопросы клиента слева, ответы справа, по очереди.', 4800,
    [lines('items', 'Реплики по очереди, каждая с новой строки', 2, 4, 60)],
    { items: ['Сколько стоит ремонт?', 'Скажу точно после замера', 'А замер платный?'] },
    (p, { vertical, durationMs, stack }) => {
      const s = stage(p, vertical, vertical ? roomFor(p.items) : 50)
      const count = p.items.length
      const step = Math.min(1500, durationMs * 0.78 / count)
      const { size, rows, broken } = stack(p.items, { ...s, w: s.w * 0.74 }, 0, 1, 9)
      return s.ground('paper', p.items.map((item, index) => {
        const mine = index % 2 === 1
        // Строки разбиты заранее, поэтому плашка ответа обнимает слова, а не тянется пустой на всю ширину.
        return { kind: 'text', text: broken[index], x: mine ? s.x1 - s.w * 0.44 : s.x0 + s.w * 0.44, ...rows[index], w: s.w * 0.88, size, align: mine ? 'right' : 'left',
          plate: mine ? 'solid' : 'none', at: 160 + step * index, enter: mine ? 'right' : 'left', ...(index ? {} : { sound: 'pop' }) }
      }))
    }),
  graphic('end', 'Призыв в конце', 'Последние секунды: что сделать зрителю. Контакт — самое крупное, человек целиком в кадре, субтитр прячется.', 3000,
    [text('text', 'Что сделать', 50), text('sub', 'Адрес, ник или телефон', 40, false)],
    { text: 'Запишитесь на разбор', sub: '@anna.law' },
    (p, { vertical }) => ({ background: 'shade', elements: [
      { kind: 'text', text: p.text, x: vertical ? 50 : 25, y: vertical ? p.sub ? 53 : 60 : p.sub ? 42 : 52, w: vertical ? 78 : 41, h: vertical ? p.sub ? 10 : 18 : 24, size: p.sub ? 8.6 : 13, ...(vertical ? {} : { align: 'left' }), ...(p.sub ? {} : { plate: 'solid' }), at: 80, sound: 'whoosh' },
      ...(p.sub ? [{ kind: 'text', text: p.sub, x: vertical ? 50 : 25, y: vertical ? 65.5 : 65, w: vertical ? 78 : 41, h: vertical ? 11 : 16, size: 14, ...(vertical ? {} : { align: 'left' }), font: 'body', weight: 700, plate: 'solid', at: 560, sound: 'click' }] : [])
    ] }))
]

// Раскладка под кадр и стиль: выравнивание и размер крупных слов.
const layout = (vertical, durationMs, look) => ({ vertical, durationMs, left: look?.align === 'left' ? { align: 'left' } : {},
  scale: size => Math.min(40, size * (look?.scale ?? 1)),
  // Стиль без плашек: надпись поверх видео держится на затемнении, иначе на светлой одежде её не видно.
  bare: Boolean(look) && ['none', 'underline'].includes(look.plate),
  // Бледный акцент (розовый на розовом, жёлтый на белом) для линий и фигур не годится: берём следующий заметный цвет стиля.
  strong: look ? ['accent', 'accent2'].find(key => contrast(look.colors[key], look.colors.paper) >= 2.4) ?? 'ink' : 'accent',
  tint: look ? mix(look.colors.accent, look.colors.paper, 0.38) : 'accent2',
  // Один кегль на весь список: наибольший, при котором все пункты помещаются друг под другом. Длинный пункт занимает две строки,
  // короткому лишнее место не достаётся. rows — где стоит каждый пункт, broken — его строки.
  stack: (items, s, from, to, limit) => {
    const font = look?.fonts.head ?? 'golos'
    const upper = look?.headCase === 'upper'
    const ratio = vertical ? 1.778 : 0.5625 // во сколько раз высота кадра больше ширины
    const wide = vertical ? s.w : s.w / ratio // ширина и высота в процентах короткой стороны
    const tall = s.h * (to - from) * (vertical ? ratio : 1)
    const [line, gap] = [1.2, 0.42]
    const count = (text, size) => linesOf(text, size, wide * 0.96, font, upper)
    let size = Math.min(limit * (look?.scale ?? 1), ...items.map(item => fitted(item, 40, wide * 0.96, font, upper)))
    const need = value => items.reduce((sum, item) => sum + count(item, value).length * line * value, 0) + (items.length - 1) * gap * value
    while (size > 3.4 && (need(size) > tall || items.some(item => count(item, size).length > 3))) size *= 0.97
    const broken = items.map(item => count(item, size).join('\n'))
    const unit = s.h * (to - from) / tall // процент короткой стороны в процентах высоты кадра
    // Свободное место делится между пунктами, но список не разваливается.
    const air = Math.min(gap * 2.2 * size, gap * size + (tall - need(size)) / Math.max(1, items.length - 1))
    let y = s.at(from) + (tall - need(size) - (air - gap * size) * (items.length - 1)) * unit / 2
    const rows = broken.map(text => {
      const h = text.split('\n').length * line * size * unit
      const row = { y: y + h / 2, h: h * 1.04 }
      y += h + air * unit
      return row
    })
    return { size, rows, broken }
  } })

export const findGraphic = id => graphics.find(item => item.id === id)

export function graphicParameters(item, value) {
  const where = 'Графика «' + item.title + '»'
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse(where + ': нужны поля ' + item.fields.map(field => field.key).join(', ') + '.')
  const extra = Object.keys(value).find(key => !item.fields.some(field => field.key === key))
  if (extra) refuse(where + ': поля «' + String(extra).slice(0, 40) + '» нет. Есть: ' + item.fields.map(field => field.key).join(', ') + '.')
  const result = {}
  for (const { key, label, type, max, min, length, options, required } of item.fields) {
    const given = value[key]
    const say = message => refuse(where + ', ' + key + ' (' + label + '): ' + message)
    const word = (entry, limit) => {
      if (typeof entry !== 'string' || !entry.trim() || entry.length > limit || /[\u0000-\u001f]/.test(entry)) say('текст до ' + limit + ' символов, одной строкой.')
      return entry.trim()
    }
    if (given === undefined || given === null || given === '') { if (required) say('поле обязательно.'); continue }
    if (type === 'choice') result[key] = options.includes(given) ? given : say('выбери одно из ' + options.join(', ') + '.')
    else if (type === 'text') result[key] = word(given, max)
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
  return item ? legible(item.build(insert.parameters, layout(vertical, insert.endMs - insert.startMs, look)), look) : null
}

// Готовая графика как заготовка своего рисунка: нейросеть берёт её и меняет под клиента.
// Мелкий рукописный текст не читается: такие строки и подписи ставим крупнее, место по высоте у них уже задано.
const legible = (sketch, look) => {
  const small = fonts[look?.fonts.body ?? 'golos'].small ?? 1
  return small === 1 ? sketch : { ...sketch, elements: sketch.elements.map(item => (item.font === 'body' || item.kind === 'bars') && item.size < 7 ? { ...item, size: Math.min(8, item.size * small) } : item) }
}
export const graphicSketch = (item, vertical, look, parameters = item.example) =>
  sketchValue(legible(item.build(parameters, layout(vertical, item.durationMs, look)), look))
