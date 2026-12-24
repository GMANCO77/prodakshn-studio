import { refuse } from './errors.mjs'
import { colorTokens, contrast, fonts, plates, slackOf, spaceOf, wordsOf } from './looks.mjs'

// Рисованная вставка: сцена из фигур, линий, текста и картинок с движением. Нейросеть описывает её данными,
// рисует packages/graphics/scene.mjs. Кода внутри нет, поэтому рисунок не может сломать сборку.
//
// Координаты: x и w — проценты ширины кадра, y и h — проценты высоты, (x, y) — центр элемента.
// size, line, radius — проценты короткой стороны кадра. Время — миллисекунды от начала вставки.

// onaccent и onaccent2 — цвет, который читается на плашке цвета accent и accent2.
export const sketchColors = [...colorTokens, 'onaccent', 'onaccent2']
export const sketchPreset = 'sketch'
const covers = background => !['none', 'dim', 'shade'].includes(background)
export const backgrounds = ['none', 'dim', 'shade', 'paper', 'ink', 'accent', 'accent2']
export const enters = ['auto', 'none', 'fade', 'pop', 'rise', 'drop', 'left', 'right', 'grow', 'draw', 'type', 'throw']
export const loops = ['none', 'float', 'pulse', 'spin', 'shake']
export const sounds = ['pop', 'click', 'tick', 'whoosh', 'swish', 'riser', 'thud', 'stamp', 'rustle', 'ding', 'shutter']

// Готовые картинки-наклейки с прозрачным фоном: editor/public/looks/stickers/<имя>.png. Картины — общественное достояние,
// предметы нарисованы для студии; источники — База/вырезки/каталог.md.
export const stickers = {
  'laugh-point': 'показывает пальцем и смеётся', yawn: 'орёт, зевает', shock: 'схватился за голову', medusa: 'кричит в ужасе', scream: 'страх', smirk: 'хитрая улыбка', duchess: 'осуждение',
  glove: 'удар, драка', boom: 'взрыв, сюрприз', shield: 'защита', brain: 'запомни', eyes: 'смотри', clock: 'время', money: 'деньги', trophy: 'победа', fire: 'круто', bulb: 'идея'
}

// Значки 24×24, рисуются линией.
export const icons = {
  check: 'M4 12.5l5.5 5.5L20 7', cross: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14',
  'arrow-right': 'M4 12h16M14 6l6 6-6 6', 'arrow-up': 'M12 20V4M6 10l6-6 6 6', 'arrow-down': 'M12 4v16M6 14l6 6 6-6',
  growth: 'M3 17l6-6 4 4 8-9M15 6h6v6', fall: 'M3 7l6 6 4-4 8 9M15 18h6v-6',
  heart: 'M12 20S4 15 4 9a4.2 4.2 0 0 1 8-2 4.2 4.2 0 0 1 8 2c0 6-8 11-8 11z',
  star: 'M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2 6.4 20.3l1.2-6.3L3 9.6l6.3-.8z',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4.5 3.5-7 8-7s8 2.5 8 7',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-4 3-6 6.5-6s6.5 2 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.3M18 14.5c2.2.8 3.5 2.6 3.5 5.5',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', phone: 'M7 2.5h10v19H7zM10.5 18.5h3', chat: 'M4 5h16v11H11l-5 4v-4H4z',
  mail: 'M3 6h18v12H3zM3 7l9 7 9-7', money: 'M3 7h18v10H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 10v4M18 10v4',
  wallet: 'M4 7h15v12H4zM4 7l11-4v4M15 12h6v4h-6z', cart: 'M3 4h3l2.5 11h9.5l2-8H7M10 20h.01M17 20h.01',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2', calendar: 'M4 6h16v14H4zM4 10.5h16M8 3.5v4M16 3.5v4',
  bulb: 'M9 17c0-2.5-3-3.8-3-7.5a6 6 0 0 1 12 0c0 3.7-3 5-3 7.5zM9.5 20.5h5', question: 'M8 9a4 4 0 1 1 5.5 3.7c-1 .5-1.5 1.200-1.500 2.300M12 19h.01',
  warning: 'M12 4l9.500 16h-19zM12 10v4.500M12 17.300h.01', lock: 'M5 11h14v10H5zM8 11V7.500a4 4 0 0 1 8 0V11', play: 'M7 4l13 8-13 8z',
  pin: 'M12 21s7-6.500 7-11.500a7 7 0 0 0-14 0C5 14.500 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z', flag: 'M6 21V4h12l-3 4 3 4H6', search: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.500 15.500L21 21',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', document: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7',
  gift: 'M4 10h16v11H4zM3 7h18v3H3zM12 7v14M12 7c-5 0-5-4-2.500-4S12 7 12 7zM12 7c5 0 5-4 2.500-4S12 7 12 7z',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 12h.01'
}

const common = ['kind', 'x', 'y', 'at', 'out', 'enter', 'enterMs', 'rotate', 'opacity', 'loop', 'to', 'sound']
export const kinds = {
  text: ['text', 'size', 'w', 'h', 'color', 'font', 'weight', 'align', 'valign', 'upper', 'italic', 'plate', 'plateColor', 'strikeAt', 'markMs'],
  number: ['value', 'from', 'prefix', 'suffix', 'size', 'w', 'color', 'font', 'weight', 'align', 'valign', 'countMs', 'strikeAt'],
  box: ['w', 'h', 'fill', 'stroke', 'line', 'radius'],
  circle: ['size', 'fill', 'stroke', 'line'],
  ring: ['size', 'value', 'color', 'track', 'line'],
  line: ['points', 'color', 'line', 'arrow', 'curve', 'dashed'],
  path: ['d', 'size', 'fill', 'stroke', 'line'],
  icon: ['name', 'size', 'color', 'line'],
  bars: ['w', 'h', 'values', 'labels', 'color', 'accentIndex', 'size'],
  image: ['asset', 'w', 'h', 'fit', 'radius', 'border'],
  sticker: ['name', 'size']
}

function check(where) {
  const say = (field, text) => refuse(where + ', ' + field + ': ' + text)
  const need = (value, field) => { if (value === undefined || value === null) say(field, 'поле обязательно.') }
  return {
    say, need,
    amount(value, field, min, max) {
      need(value, field)
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) say(field, 'число от ' + min + ' до ' + max + '.')
      return value
    },
    choice(value, field, options) {
      if (!options.includes(value)) say(field, 'выбери одно из ' + options.join(', ') + '.')
      return value
    },
    flag(value, field) {
      if (typeof value !== 'boolean') say(field, 'true или false.')
      return value
    },
    text(value, field, max) {
      need(value, field)
      if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u0009\u000b-\u001f]/.test(value)) say(field, 'текст до ' + max + ' символов.')
      return value
    },
    color(value, field) {
      if (sketchColors.includes(value)) return value
      if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) say(field, 'цвет стиля (' + sketchColors.join(', ') + ') или вида #1F5EFF.')
      return value.toUpperCase()
    }
  }
}

const isObject = value => value && typeof value === 'object' && !Array.isArray(value)

function element(value, index, asset) {
  const title = 'Рисунок, элемент ' + (index + 1)
  if (!isObject(value)) refuse(title + ': нужен набор полей с kind.')
  if (!Object.hasOwn(kinds, value.kind)) refuse(title + ', kind: выбери одно из ' + Object.keys(kinds).join(', ') + '.')
  const { kind } = value
  const own = kinds[kind]
  const { say, need, amount, choice, flag, text, color } = check(title + ' (' + kind + ')')
  const extra = Object.keys(value).find(key => !common.includes(key) && !own.includes(key))
  if (extra) say(String(extra).slice(0, 40), 'такого поля нет. Есть: ' + [...own, ...common.slice(1)].join(', ') + '.')
  const result = { kind }
  const optional = (key, read) => { if (value[key] !== undefined && value[key] !== null) result[key] = read(value[key], key) }
  const numbers = (key, min, max, required = false) => required ? result[key] = amount(value[key], key, min, max) : optional(key, v => amount(v, key, min, max))
  if (kind !== 'line') { numbers('x', -50, 150, true); numbers('y', -50, 150, true) }
  numbers('at', 0, 600000); numbers('out', 1, 600000); numbers('enterMs', 50, 10000)
  numbers('rotate', -360, 360); numbers('opacity', 0, 1)
  optional('enter', v => choice(v, 'enter', enters)); optional('loop', v => choice(v, 'loop', loops)); optional('sound', v => choice(v, 'sound', sounds))
  optional('to', move => {
    if (!isObject(move)) say('to', 'набор полей x, y, scale, rotate, opacity, at, ms.')
    const limits = { x: [-50, 150], y: [-50, 150], scale: [0, 10], rotate: [-1080, 1080], opacity: [0, 1], at: [0, 600000], ms: [50, 60000] }
    const wrong = Object.keys(move).find(key => !limits[key])
    if (wrong) say('to.' + String(wrong).slice(0, 40), 'такого поля нет. Есть: ' + Object.keys(limits).join(', ') + '.')
    return Object.fromEntries(Object.entries(move).map(([key, v]) => [key, amount(v, 'to.' + key, ...limits[key])]))
  })
  for (const key of own) {
    if (['color', 'fill', 'stroke', 'track', 'plateColor', 'border'].includes(key)) optional(key, v => color(v, key))
    if (['upper', 'italic', 'arrow', 'curve', 'dashed'].includes(key)) optional(key, v => flag(v, key))
    if (key === 'font') optional(key, v => choice(v, key, ['head', 'body']))
    if (key === 'weight') optional(key, v => amount(v, key, 100, 900))
    if (key === 'line') optional(key, v => amount(v, key, 0.1, 12))
    if (key === 'radius') optional(key, v => amount(v, key, 0, 50))
  }
  if (own.includes('size') && kind !== 'bars') numbers('size', kind === 'text' || kind === 'number' ? 2 : 1, 150, true)
  if (own.includes('w')) numbers('w', 1, 200, ['box', 'bars', 'image'].includes(kind))
  if (own.includes('h')) numbers('h', 0.2, 200, kind !== 'text')
  if (own.includes('align')) optional('align', v => choice(v, 'align', ['left', 'center', 'right']))
  if (own.includes('valign')) optional('valign', v => choice(v, 'valign', ['top', 'center', 'bottom']))
  if (own.includes('strikeAt')) numbers('strikeAt', 0, 600000)
  if (own.includes('markMs')) numbers('markMs', 100, 60000)
  if (kind === 'text') {
    result.text = text(value.text, 'text', 200)
    optional('plate', v => choice(v, 'plate', ['auto', 'accent', ...plates]))
  }
  if (kind === 'number') {
    numbers('value', -1e9, 1e9, true); numbers('from', -1e9, 1e9); numbers('countMs', 100, 20000)
    for (const key of ['prefix', 'suffix']) optional(key, v => text(v, key, 12))
  }
  if (kind === 'ring') numbers('value', 0, 100, true)
  if (kind === 'line') {
    need(value.points, 'points')
    if (!Array.isArray(value.points) || value.points.length < 2 || value.points.length > 40) say('points', 'от 2 до 40 точек вида [x, y].')
    result.points = value.points.map(point => {
      if (!Array.isArray(point) || point.length !== 2) say('points', 'точка — это [x, y] в процентах кадра.')
      return point.map(v => amount(v, 'points', -50, 150))
    })
  }
  if (kind === 'path') {
    if (typeof value.d !== 'string' || value.d.length > 3000 || !/^\s*[Mm][MmLlHhVvCcSsQqTtAaZz0-9\s,.eE+-]*$/.test(value.d)) {
      say('d', 'контур SVG в поле 100×100: начинается с M, только команды и числа, до 3000 символов.')
    }
    result.d = value.d.trim()
  }
  if (kind === 'icon') result.name = choice(value.name, 'name', Object.keys(icons))
  if (kind === 'sticker') result.name = choice(value.name, 'name', Object.keys(stickers))
  if (kind === 'bars') {
    if (!Array.isArray(value.values) || value.values.length < 2 || value.values.length > 8) say('values', 'от 2 до 8 чисел.')
    result.values = value.values.map(v => amount(v, 'values', 0, 1e9))
    if (!result.values.some(v => v > 0)) say('values', 'хотя бы одно число больше нуля.')
    optional('labels', v => {
      if (!Array.isArray(v) || v.length !== result.values.length) say('labels', 'столько же подписей, сколько чисел.')
      return v.map(item => text(item, 'labels', 24))
    })
    optional('accentIndex', v => Number.isInteger(v) ? amount(v, 'accentIndex', 0, result.values.length - 1) : say('accentIndex', 'номер столбика с нуля.'))
    numbers('size', 2, 20)
  }
  if (kind === 'image') {
    need(value.asset, 'asset')
    result.asset = asset(value.asset, title + ' (image), asset')
    optional('fit', v => choice(v, 'fit', ['cover', 'contain']))
  }
  return result
}

export function sketchValue(value, asset = () => refuse('Рисунок: картинки здесь не поддержаны.')) {
  if (!isObject(value)) refuse('Рисунок: нужен набор полей background и elements.')
  const extra = Object.keys(value).find(key => !['name', 'background', 'place', 'half', 'open', 'seconds', 'elements'].includes(key))
  if (extra) refuse('Рисунок: поля «' + String(extra).slice(0, 40) + '» нет. Есть: name, background, place, half, open, seconds, elements.')
  const { say, text } = check('Рисунок')
  const background = value.background ?? 'none'
  if (!backgrounds.includes(background) && !/^#[0-9a-f]{6}$/i.test(background)) say('background', 'выбери ' + backgrounds.join(', ') + ' или цвет вида #1F5EFF.')
  const place = value.place ?? 'full'
  if (!['full', 'beside'].includes(place)) say('place', 'beside (половина экрана, человек рядом) или full.')
  if (place === 'beside' && !covers(background)) say('place', 'beside работает только с фоном paper, ink, accent или accent2.')
  const { half = 50, open = 'slide' } = value
  if (!Number.isFinite(half) || half < 34 || half > 50) say('half', 'сколько процентов кадра занимает графика рядом с человеком, 34–50.')
  if (!['slide', 'cut'].includes(open)) say('open', 'slide (выезжает) или cut (склейкой).')
  if (value.seconds !== undefined && !(Number.isFinite(value.seconds) && value.seconds >= 1 && value.seconds <= 10)) say('seconds', 'сколько держать на экране, от 1 до 10.')
  if (!Array.isArray(value.elements) || !value.elements.length || value.elements.length > 40) say('elements', 'от 1 до 40 элементов.')
  return { ...(value.name === undefined ? {} : { name: text(value.name, 'name', 60) }), background, ...(place === 'beside' ? { place, ...(half === 50 ? {} : { half }), ...(open === 'slide' ? {} : { open }) } : {}),
    ...(value.seconds === undefined ? {} : { seconds: value.seconds }),
    elements: value.elements.map((item, index) => element(item, index, asset)) }
}

// Заготовка клиента со своими словами: texts заменяют надписи по порядку (лишние надписи уходят), image — первую картинку.
// Надпись без букв и цифр — украшение («???»), её не трогаем.
const wordy = item => item.kind === 'text' && /[\p{L}\p{N}]/u.test(item.text)
// Надписи заготовки сверху вниз — так их видит и перечисляет человек или нейросеть. Порядок элементов задаёт лишь, что поверх чего.
export const wordsIn = sketch => sketch.elements.filter(wordy).sort((one, two) => (one.to?.y ?? one.y) - (two.to?.y ?? two.y))
// Логотип клиента в заготовке не меняется: нейросеть ставила на его место мем.
export const swappable = item => item.kind === 'image' && !item.asset.includes('/Логотип/')
export function fillSketch(sketch, { texts, image } = {}) {
  let elements = sketch.elements
  if (texts !== undefined) {
    const slots = wordsIn(sketch)
    if (!Array.isArray(texts) || !texts.length || texts.some(text => typeof text !== 'string')) refuse('texts: нужен список надписей, например ["Первая", "Вторая"].')
    if (texts.length !== slots.length) refuse('в рисунке «' + sketch.name + '» надписей ' + slots.length + ', а в texts их ' + texts.length + '. Перечисли все сверху вниз, лишнюю оставь пустой: "". Сейчас там: ' + slots.map(item => '«' + item.text + '»').join(', ') + '.')
    elements = elements.flatMap(item => {
      const at = slots.indexOf(item)
      return at < 0 ? [item] : texts[at]?.trim() ? [{ ...item, text: texts[at] }] : []
    })
  }
  if (image !== undefined) {
    const at = elements.findIndex(swappable)
    if (at < 0) refuse('в рисунке «' + sketch.name + '» нет картинки, которую можно менять: убери поле image.')
    elements = elements.map((item, index) => index === at ? { ...item, asset: image } : item)
  }
  return { ...sketch, elements }
}

// Полоса субтитров в процентах высоты: те же места, что в scene.mjs. В 9:16 ниже 75% — кнопки соцсетей.
// Рядом с человеком (beside) в вертикальном кадре субтитры стоят у нижнего края графики, чтобы не лечь на лицо.
// half — сколько процентов кадра занимает графика, 0 — графики рядом нет.
export const captionBand = (vertical, half = 0) => vertical ? half ? [half - 8, half - 1.5] : [63, 74] : [80, 95.5]

// Примерное место надписи в процентах кадра: ширина букв берётся из шрифта стиля, перенос — по словам, как в scene.mjs.
function textSpot(item, vertical, look) {
  const [wide, tall] = vertical ? [100, 177.8] : [177.8, 100]
  const head = item.font !== 'body'
  const upper = item.upper ?? (head && look?.headCase === 'upper')
  const font = look?.fonts[head ? 'head' : 'body'] ?? 'golos'
  const space = spaceOf(font)
  const glyph = fonts[font].glyph[upper ? 1 : 0] * slackOf(font, 0.86) // ширина в таблице с запасом, а совет нужен только когда наезд точно будет
  const plated = item.kind === 'text' && item.plate && !['none', 'accent', 'underline', 'marker'].includes(item.plate === 'auto' ? look?.plate : item.plate)
  const room = (item.w ?? 86) * wide / 100 * (plated ? 0.84 : 1)
  const words = (item.kind === 'number' ? [(item.prefix ?? '') + Math.round(item.value).toLocaleString('ru-RU') + (item.suffix ?? '')] : wordsOf(item.text)).map(word => word.length * glyph)
  const lineHeight = head ? 1.08 : 1.2
  const wrap = size => words.reduce(([lines, used, longest], word) => used && (used + word + space) * size > room ? [lines + 1, word, Math.max(longest, word)] :
    [lines, used ? used + word + space : word, Math.max(longest, used ? used + word + space : word)], [1, 0, 0])
  let size = Math.min(item.size, room / Math.max(0.1, ...words))
  while (item.h && size > item.size * 0.3 && wrap(size)[0] * size * lineHeight > item.h * tall / 100) size *= 0.96
  const [lines, , longest] = wrap(size)
  const half = [longest * size / wide * 50, (lines * size * lineHeight + (plated ? size * 0.6 : 0)) / tall * 50]
  const room2 = (item.w ?? 86) / 2
  const x = (item.to?.x ?? item.x) + (item.align === 'left' ? half[0] - room2 : item.align === 'right' ? room2 - half[0] : 0)
  const y = (item.to?.y ?? item.y) + (item.valign === 'top' ? half[1] : item.valign === 'bottom' ? -half[1] : 0)
  return { left: x - half[0], right: x + half[0], top: y - half[1], bottom: y + half[1], lines }
}

// Размах контура в поле 100×100. Относительные команды (строчные) не измеряем: для них нужен браузер.
function pathSpan(d) {
  if (/[a-y]/.test(d)) return null
  const [xs, ys] = [[], []]
  for (const [, command, rest] of d.matchAll(/([A-Z])([^A-Za-z]*)/g)) {
    const values = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number)
    if (command === 'H') xs.push(...values)
    else if (command === 'V') ys.push(...values)
    else if (command === 'A') for (let at = 5; at < values.length; at += 7) { xs.push(values[at]); ys.push(values[at + 1]) }
    else values.forEach((value, index) => (index % 2 ? ys : xs).push(value))
  }
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
}

// Сколько надпись видна и сколько её читать. База/знания/стандарт.md: 0,5 с и ещё 0,06 с на знак, но не меньше 0,8 с.
const readable = ['text', 'number', 'bars']
const reading = (item, durationMs) => ({ shown: Math.min(item.out ?? durationMs, durationMs) - (item.at ?? 0), needs: Math.max(800, 500 + 60 * (item.text?.length ?? 4)) })
export const readInTime = (sketch, durationMs) => sketch.elements.every(item => (item.at ?? 0) < durationMs &&
  (!readable.includes(item.kind) || (({ shown, needs }) => shown >= needs - 100)(reading(item, durationMs))))

export function sketchWarnings(sketch, { durationMs, vertical, captions = true, look = null }) {
  const found = []
  const beside = sketch.place === 'beside'
  const half = beside ? sketch.half ?? 50 : 0
  const [bandTop, bottom] = captionBand(vertical, half)
  // У субтитра на плашке есть поля: рядом с человеком двухстрочный выступает над своей полосой примерно на процент.
  const top = beside && vertical && look?.captions?.back === 'box' ? bandTop - 1 : bandTop
  if (sketch.background === 'shade' && vertical) captions = false // в вертикальном кадре под фразой нет места, субтитр прячется
  // Половина экрана под графику: сверху в вертикальном кадре, слева в широком. Остальное занимает человек.
  const [edgeX, edgeY] = beside ? vertical ? [100, half] : [half, 100] : [100, 100]
  // Предмет без единого слова и числа — значок: зрителю он ничего не говорит.
  if (covers(sketch.background) && !sketch.elements.some(item => ['text', 'number', 'bars'].includes(item.kind))) found.push('рисунок без подписей и чисел — это значок, он ничего не объясняет. Подпиши части, покажи количество или порядок либо убери вставку и оставь человека в кадре')
  sketch.elements.forEach((item, index) => {
    const name = 'элемент ' + (index + 1) + ' (' + item.kind + ')'
    const at = item.at ?? 0
    if (at >= durationMs) found.push(name + ' появляется после конца вставки')
    else if (readable.includes(item.kind)) {
      const { shown, needs } = reading(item, durationMs)
      if (shown < needs - 100) found.push(name + ' виден ' + (shown / 1000).toFixed(1).replace('.', ',') + ' с, а прочитать можно за ' + (needs / 1000).toFixed(1).replace('.', ',') + ' с — продли вставку или сократи текст')
    }
    if (['text', 'number'].includes(item.kind)) {
      if (item.size < 3.4) found.push(name + ' мелкий: на телефоне нужен size от 3.4')
      const spot = textSpot(item, vertical, look)
      const clear = beside && !vertical // в широком кадре субтитры стоят под человеком, а не под графикой
      if (captions && !clear && spot.bottom > top + 0.4 && spot.top < bottom) found.push(name + ' стоит на месте субтитров (y ' + top + '–' + bottom + ')')
      if (spot.left < 2.5 || spot.right > edgeX - 1.5) found.push(name + (beside && !vertical ? ' выходит за свою половину (x 0–' + half + ')' : ' у самого края кадра'))
    }
  })
  const texts = sketch.elements.map((item, index) => ({ item, index })).filter(({ item }) => ['text', 'number'].includes(item.kind))
    .map(entry => ({ ...entry, spot: textSpot(entry.item, vertical, look), from: entry.item.at ?? 0, until: entry.item.out ?? durationMs }))
  texts.forEach((one, order) => {
    for (const two of texts.slice(order + 1)) {
      const deep = Math.min(one.spot.bottom, two.spot.bottom) - Math.max(one.spot.top, two.spot.top)
      const wide = Math.min(one.spot.right, two.spot.right) - Math.max(one.spot.left, two.spot.left)
      if (deep > 0.8 && wide > 1 && Math.min(one.until, two.until) - Math.max(one.from, two.from) > 150) {
        const long = one.spot.lines > two.spot.lines ? one : two
        found.push('элементы ' + (one.index + 1) + ' и ' + (two.index + 1) + ' налезают друг на друга' +
          (long.spot.lines > 1 ? ' (элемент ' + (long.index + 1) + ' займёт строк: ' + long.spot.lines + ')' : '') + ' — разведи по y, уменьши size или задай h')
      }
    }
    if (one.spot.top < 3) found.push('элемент ' + (one.index + 1) + ' (' + one.item.kind + ') упирается в верх кадра — опусти ниже')
    const low = beside ? edgeY : vertical ? 76 : 97
    if (one.spot.bottom > low) found.push('элемент ' + (one.index + 1) + ' (' + one.item.kind + ') ' + (beside && vertical ? 'выходит за свою половину (y 0–' + half + ')' : vertical ? 'низко: там кнопки соцсети, держи текст выше y 75' : 'у нижнего края кадра'))
    if (vertical && one.spot.top < 10 && one.spot.top >= 3) found.push('элемент ' + (one.index + 1) + ' (' + one.item.kind + ') высоко: верхние 11% закрывает соцсеть, начни с y 12')
  })
  const paths = sketch.elements.map((item, index) => ({ item, index })).filter(({ item }) => item.kind === 'path')
    .map(entry => ({ ...entry, span: pathSpan(entry.item.d) })).filter(({ span }) => span)
  // Линия поверх букв. Залитый контур под надписью бывает задуман, поэтому о нём молчим.
  const boxOf = ({ item, span: [left, right, top, bottom] }) => {
    const across = value => item.x + (value - 50) / 100 * item.size * (vertical ? 1 : 0.5625)
    const down = value => item.y + (value - 50) / 100 * item.size * (vertical ? 0.5625 : 1)
    return { left: across(left), right: across(right), top: down(top), bottom: down(bottom) }
  }
  for (const line of paths.filter(({ item }) => !item.fill && !item.to)) {
    const [box, { index }] = [boxOf(line), line]
    for (const { spot, index: other } of texts) {
      if (Math.min(box.right, spot.right) - Math.max(box.left, spot.left) > 1 && Math.min(box.bottom, spot.bottom) - Math.max(box.top, spot.top) > 0.8) {
        found.push('контур ' + (index + 1) + ' проходит по тексту элемента ' + (other + 1) + ' — разведи их по y')
      }
    }
  }
  const paint = value => /^#/.test(value ?? '') ? value : look?.colors[value]
  if (look && covers(sketch.background)) for (const { item, index, spot } of texts) {
    const [color, under] = [paint(item.color), paint(sketch.background)]
    const [x, y] = [(spot.left + spot.right) / 2, (spot.top + spot.bottom) / 2]
    const onShape = (item.plate && item.plate !== 'none') || paths.some(line => line.item.fill && (box => x > box.left && x < box.right && y > box.top && y < box.bottom)(boxOf(line))) ||
      sketch.elements.some(other => ['box', 'circle', 'image'].includes(other.kind) &&
      Math.abs(other.x - x) < (other.w ?? other.size) / 2 && Math.abs(other.y - y) < (other.h ?? other.size * (vertical ? 0.5625 : 1)) / 2)
    if (color && under && !onShape && contrast(color, under) < (item.size >= 9 ? 2 : 3)) {
      found.push('элемент ' + (index + 1) + ' (' + item.kind + ') бледный на этом фоне — убери color, тогда цвет подберётся сам, или возьми ink')
    }
  }
  // Фигуры: цвет как у фона не видно, а в половине экрана всё, что за её краем, обрежется.
  sketch.elements.forEach((item, index) => {
    if (['text', 'number', 'image', 'bars', 'sticker'].includes(item.kind)) return
    const name = 'элемент ' + (index + 1) + ' (' + item.kind + ')'
    const paints = [item.fill, item.stroke, item.color].filter(Boolean).map(paint).filter(Boolean)
    const under = look && covers(sketch.background) ? paint(sketch.background) : null
    const above = sketch.elements.slice(0, index).some(other => other.fill || other.kind === 'image')
    if (under && paints.length && !above && paints.every(color => contrast(color, under) < 1.25)) found.push(name + ' сливается с фоном — возьми другой цвет')
    const points = item.points ?? [[item.x, item.y]]
    if (beside && points.some(([x, y]) => x > edgeX || y > edgeY)) found.push(name + ' за своей половиной (' + (vertical ? 'y' : 'x') + ' больше ' + half + ') — его обрежет')
  })
  if (paths.length > 1) {
    // Контуры одного предмета делят поле, поэтому меряем их вместе.
    const spots = Object.values(Object.groupBy(paths, ({ item }) => [item.x, item.y, item.size].join()))
    const main = spots.sort((a, b) => b.length - a.length)[0]
    const size = Math.max(...main.map(({ item }) => item.size * (item.to?.scale ?? 1)))
    const span = main.reduce((all, { span: [a, b, c, d] }) => [Math.min(all[0], a), Math.max(all[1], b), Math.min(all[2], c), Math.max(all[3], d)], [100, 0, 100, 0])
    const real = Math.max(span[1] - span[0], span[3] - span[2]) * size / 100
    if (main.length > 1 && real < (beside ? 20 : 26)) found.push('рисунок мелкий: займёт около ' + Math.round(real) + '% ширины — подними size у всех его контуров: ' + (beside ? '40–55' : '45–70') + ' для главного предмета')
  }
  if (!beside && sketch.background === 'accent') found.push('яркий фон на весь экран выглядит шаблоном — поставь place "beside" или фон paper')
  const moving = sketch.elements.filter(item => ['pulse', 'shake', 'spin'].includes(item.loop))
  if (moving.length) found.push('элемент ' + (sketch.elements.indexOf(moving[0]) + 1) + ' качается без причины — убери loop: встал и замер')
  if (!covers(sketch.background) && sketch.elements.some(item => item.kind === 'box' && item.w > 60 && item.h > 45)) {
    found.push('большая плашка поверх видео закроет лицо')
  }
  return found
}

// Ролик целиком: человек против слайдов, повторы, пустые места. Рисунок вставки приходит готовым (sketchOf).
export function reelWarnings({ inserts, sketches, segments, durationMs }) {
  const found = []
  const seconds = ms => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
  const total = list => list.reduce((sum, { startMs, endMs }) => sum + endMs - startMs, 0)
  const drawn = inserts.map((insert, index) => ({ ...insert, sketch: sketches[index] })).filter(({ sketch }) => sketch && covers(sketch.background))
  const slides = drawn.filter(({ sketch }) => sketch.place !== 'beside')
  const percent = list => Math.round(total(list) / durationMs * 100)
  if (percent(slides) > 30) found.push('графика на весь экран занимает ' + percent(slides) + '% ролика — это слайды, а не монтаж. Оставь одну такую вставку, остальным поставь place "beside"')
  else if (percent(drawn) > 65) found.push('графика занимает ' + percent(drawn) + '% ролика — оставь человека одного хотя бы на трети')
  // Половина экрана с одними словами — тот же слайд, только рядом с лицом.
  const wordy = drawn.filter(({ sketch }) => sketch.place === 'beside' && sketch.elements.every(({ kind }) => kind === 'text'))
  if (percent(wordy) > 40) found.push('половины с одним текстом занимают ' + percent(wordy) + '% ролика — читается как слайды. Замени часть на число, схему, рисунок или надпись прямо на видео (g-note)')
  const ordered = [...inserts].sort((a, b) => a.startMs - b.startMs)
  ordered.forEach((insert, index) => {
    const before = ordered[index - 1]
    if (before?.presetId && before.presetId === insert.presetId && insert.presetId !== sketchPreset) found.push(seconds(insert.startMs) + ' — второй раз подряд ' + insert.presetId + ': возьми другой приём')
  })
  // Событие — вставка или склейка. Дольше 4,5 секунды без событий зритель листает дальше.
  let edge = 0
  const joints = segments.slice(0, -1).map(({ start, end }) => edge += (end - start) * 1000)
  const events = [0, ...joints, ...inserts.flatMap(({ startMs, endMs }) => [startMs, endMs]), durationMs].sort((a, b) => a - b)
  events.slice(1).forEach((moment, index) => {
    if (moment - events[index] > 4500) found.push(seconds(events[index]) + '–' + seconds(moment) + ' — ничего не происходит: добавь наезд vox-f01 на сильном слове или вставку по смыслу')
  })
  if (durationMs > 6000 && !inserts.some(({ startMs }) => startMs < 2500)) found.push('первые секунды пустые: дай главную мысль сразу — крупная фраза (g-title) или наезд vox-f01 на первом сильном слове')
  return found
}
