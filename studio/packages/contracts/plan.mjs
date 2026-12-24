// План ролика: какие фразы оставить и что показать на каждой. Секунды нейросеть не считает — их ставит эта раскладка:
// границы отрезков по словам, начало вставки под слово, время на чтение, чтобы вставки не налезали друг на друга.
// Без этого MiniMax тратил на арифметику почти всё время монтажа (замер 2026-12-23: 23 минуты раздумий, 12 секунд команд).
import { findGraphic, graphicParameters, graphics, sketchOf } from './graphics.mjs'
import { readInTime, sketchPreset, sketchValue, sounds, stickers } from './sketch.mjs'
import { findPreset } from './presets.mjs'
import { findTechnique } from './style-techniques.mjs'
import { StudioError } from './errors.mjs'

const zoomPreset = 'vox-f01'
export const paces = ['calm', 'fast']
// Просит ли задание быстрый монтаж: «динамично», «быстрый монтаж», «частые смены», но не «без динамики» и не «быстро сделай».
export function wantsFast(brief) {
  const text = String(brief ?? '').toLowerCase().replaceAll('ё', 'е')
  if (/(без|не надо|не нужн\S*|поменьше)( \S+)? (динамик|быстр)|(спокойн|размеренн|медленн)\S* (темп|монтаж|ритм)|не (слишком )?(быстр|динамичн)/.test(text)) return false
  return /динамик|динамичн|быстр\S* (монтаж|темп|ритм|смен|склейк|нарезк)|част\S* (смен|склейк)|клипов\S* (монтаж|нарезк)|(монтаж|темп|нарезк)\S* быстр|fast[- ]paced|dynamic/.test(text)
}
const isObject = value => value && typeof value === 'object' && !Array.isArray(value)
const plain = text => String(text).toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}%]+/gu, ' ').trim()
const seconds = ms => (ms / 1000).toFixed(1).replace('.', ',')

// Слова фразы, которые совпали с указанными: [первое, последнее] или null.
function findWords(phrase, wanted) {
  const target = plain(wanted).split(' ').filter(Boolean)
  const spoken = phrase.words.flatMap((word, index) => plain(word.text).split(' ').filter(Boolean).map(text => ({ text, index })))
  if (!target.length) return null
  const match = same => {
    for (let at = 0; at + target.length <= spoken.length; at++) {
      if (target.every((text, offset) => same(spoken[at + offset].text, text))) return [spoken[at].index, spoken[at + target.length - 1].index]
    }
    return null
  }
  // Сначала точно, потом по началу слова: «выручка» и «выручку».
  const root = text => text.slice(0, Math.max(3, text.length - 2))
  return match((a, b) => a === b) ?? match((a, b) => a.length > 3 && b.length > 3 && root(a) === root(b))
}

// Экран без голоса: вопрос на весь кадр или концовка. Держится столько, чтобы надписи успели прочитать.
function screenOf(entry) {
  const extra = Object.keys(entry).find(key => !['screen', 'seconds'].includes(key))
  if (extra) throw new StudioError(400, 'поля «' + extra + '» у экрана нет. Есть screen, seconds, а у заготовки клиента ещё texts и image.')
  const sketch = sketchValue(entry.screen, id => id)
  if (onFootage.includes(sketch.background) || sketch.place) throw new StudioError(400, 'экрану нужен сплошной фон: paper, ink, accent, accent2 или свой цвет, и без place.')
  let length = entry.seconds ?? sketch.seconds ?? 3
  if (!Number.isFinite(length) || length < 1 || length > 10) throw new StudioError(400, 'seconds: от 1 до 10.')
  while (length < 10 && !readInTime(sketch, length * 1000)) length = Math.round(length * 10 + 1) / 10
  return { sketch, seconds: length }
}
const onFootage = ['none', 'dim', 'shade']

// Отрезки исходника. Паузы между фразами уходят сами; соседние фразы без паузы не режем.
// fast — быстрый монтаж: паузы длиннее 0,22 с уходят и внутри фразы.
function segmentsOf(keep, phrases, sourceSeconds, problems, fast) {
  const all = phrases.flatMap(phrase => phrase.words)
  const first = new Map(phrases.map(phrase => [phrase.number, all.indexOf(phrase.words[0])]))
  const pieces = []
  keep.forEach((item, index) => {
    const entry = isObject(item) ? item : { phrase: item }
    if (entry.screen !== undefined) {
      try { pieces.push(screenOf(entry)) } catch (error) { problems.push('keep, строка ' + (index + 1) + ': ' + error.message) }
      return
    }
    const phrase = phrases.find(({ number }) => number === entry.phrase)
    const where = 'keep, строка ' + (index + 1)
    const extra = Object.keys(entry).find(key => !['phrase', 'from', 'to'].includes(key))
    if (extra) return problems.push(where + ': поля «' + extra + '» нет. Есть phrase, from, to.')
    if (!phrase) return problems.push(where + ': фразы ' + JSON.stringify(entry.phrase) + ' нет, в исходнике их ' + phrases.length + '.')
    const edge = (key, side, fallback) => {
      if (entry[key] === undefined) return fallback
      const found = findWords(phrase, entry[key])
      if (!found) problems.push(where + ', ' + key + ': слов «' + entry[key] + '» нет во фразе ' + phrase.number + ' («' + phrase.text + '»).')
      return found ? found[side] : fallback
    }
    const [from, to] = [edge('from', 0, 0), edge('to', 1, phrase.words.length - 1)]
    if (to < from) return problems.push(where + ': to стоит раньше from.')
    const base = first.get(phrase.number)
    pieces.push({ phrase, from: base + from, to: base + to })
  })
  if (problems.length) return null
  const segments = []
  const [lead, tail, joined] = fast ? [0.05, 0.1, 0.22] : [0.08, 0.2, 0.35]
  // Самые длинные паузы внутри фраз; отрезков в карте не больше 150.
  const breaks = new Set(!fast ? [] : pieces.filter(piece => !piece.sketch).flatMap(({ from, to }) => all.slice(from, to).map((word, offset) => [from + offset, all[from + offset + 1].start - word.end]))
    .filter(([, pause]) => pause > joined).sort((a, b) => b[1] - a[1]).slice(0, Math.max(0, 148 - pieces.length)).map(([index]) => index))
  let last = null
  for (const [index, piece] of pieces.entries()) {
    if (piece.sketch) {
      // Картинку закроет экран, а звук отрезка сборщик заглушит, поэтому годится любое место исходника — берём рядом с речью.
      const near = last ? all[last.to].end : (after => after ? all[after.from].start : 0)(pieces.slice(index).find(item => !item.sketch))
      const start = Math.min(near, sourceSeconds - piece.seconds)
      if (start < 0) { problems.push('экран на ' + piece.seconds + ' с длиннее самого исходника.'); return null }
      segments.push({ start, end: start + piece.seconds, mute: true })
      piece.segment = segments.length - 1
      last = null
      continue
    }
    const [start, end] = [all[piece.from], all[piece.to]]
    const [before, after] = [all[piece.from - 1], all[piece.to + 1]]
    const cutStart = Math.max(0, start.start - lead, before ? Math.min(start.start, (before.end + start.start) / 2) : 0)
    const cutEnd = Math.max(end.start + 0.05, Math.min(end.end + tail, sourceSeconds, after ? Math.max(end.end, (end.end + after.start) / 2) : Infinity))
    if (last && piece.from === last.to + 1 && start.start - all[last.to].end <= joined) segments.at(-1).end = cutEnd
    else segments.push({ start: cutStart, end: cutEnd })
    piece.parts = [{ from: piece.from, segment: segments.length - 1 }]
    for (let index = piece.from; index < piece.to; index++) {
      if (!breaks.has(index)) continue
      segments.at(-1).end = Math.min(all[index].end + tail, all[index + 1].start - lead)
      segments.push({ start: all[index + 1].start - lead, end: cutEnd })
      piece.parts.push({ from: index + 1, segment: segments.length - 1 })
    }
    last = piece
  }
  for (const segment of segments) {
    segment.start = Math.round(segment.start * 100) / 100
    segment.end = Math.round(segment.end * 100) / 100
  }
  const offsets = []
  let total = 0
  for (const { start, end } of segments) { offsets.push(total); total += end - start }
  const timeOf = (piece, second) => {
    const { segment } = piece.parts.findLast(({ from }) => all[from].start <= second + 0.001) ?? piece.parts[0]
    return Math.round((offsets[segment] + Math.min(second, segments[segment].end) - segments[segment].start) * 1000)
  }
  const screens = pieces.filter(piece => piece.sketch).map(piece => ({ ...piece, startMs: Math.round(offsets[piece.segment] * 1000) }))
  return { segments, pieces: pieces.filter(piece => !piece.sketch), screens, all, first, timeOf, totalMs: Math.round(total * 1000) }
}

const kinds = ['graphic', 'zoom', 'drawing', 'technique', 'picture', 'sound']
const service = ['phrase', 'word', ...kinds]
// Звук вылета картинки: по смыслу, иначе «поп».
const pictureSounds = { boom: 'thud', glove: 'thud', shock: 'thud', medusa: 'thud', scream: 'whoosh', clock: 'ding', bulb: 'ding', trophy: 'ding' }

// Что показать: вид, минимум времени (успеть прочитать) и обычная длина.
function sceneOf(item, vertical, look, fast, turn) {
  const chosen = kinds.filter(key => item[key] !== undefined && item[key] !== false)
  if (chosen.length !== 1) throw new StudioError(400, 'укажи ровно одно из ' + kinds.join(', ') + '.')
  const [kind] = chosen
  const fields = Object.fromEntries(Object.entries(item).filter(([key]) => !service.includes(key)))
  // Источник нужен чужой цифре. «Из речи» на экране зрителю ни о чём не говорит.
  if (/^(из |с )?(реч|задани|слов|видео)/i.test(fields.source ?? '')) delete fields.source
  const only = allowed => {
    const extra = Object.keys(fields).find(key => !allowed.includes(key))
    if (extra) throw new StudioError(400, 'поля «' + extra + '» здесь нет.')
  }
  if (kind === 'sound') {
    only(['volume'])
    const file = /^[0-9a-f-]{36}$/i.test(item.sound) // звук клиента: путь программа уже заменила на id
    if (!file && !sounds.includes(item.sound)) throw new StudioError(400, 'звук: выбери ' + sounds.join(', ') + ' или путь к своему.')
    if (file) return { kind, cue: { assetId: item.sound, volume: item.volume ?? 0.5 } }
    return { kind, cue: { sound: item.sound, volume: item.volume ?? 0.6 } }
  }
  if (kind === 'zoom') {
    only([])
    return { kind, leadMs: 100, minMs: fast ? 700 : 900, usualMs: fast ? 800 : 900, insert: { presetId: zoomPreset, text: 'Наезд', parameters: fast ? { zoom: 42 } : {} } }
  }
  if (kind === 'picture') {
    only(['volume'])
    const name = String(item.picture).trim()
    const own = Object.hasOwn(stickers, name)
    if (!own && !/^[0-9a-f-]{36}$/i.test(name)) throw new StudioError(400, 'картинки «' + name + '» нет. Есть: ' + Object.keys(stickers).join(', ') + ' — или путь к своей из команды files.')
    // Сбоку от лица, стороны чередуются.
    const right = turn % 2 === 1
    const spot = vertical ? { x: right ? 76 : 24, y: 47 } : { x: right ? 82 : 18, y: 44 }
    const size = vertical ? 42 : 56
    const [w, h] = vertical ? [size, size * 0.5625] : [size * 0.5625, size]
    const element = { ...(own ? { kind: 'sticker', name, size } : { kind: 'image', asset: name, w, h, fit: 'contain', radius: 0, enter: 'throw' }), ...spot, rotate: right ? 5 : -5, at: 0, sound: pictureSounds[name] ?? 'pop' }
    return { kind, leadMs: 120, minMs: 800, usualMs: 1300, insert: { presetId: sketchPreset, text: 'Картинка', sketch: sketchValue({ background: 'none', elements: [element] }, id => id) } }
  }
  if (kind === 'technique') {
    only(['parameters', 'text', 'placement'])
    const code = String(item.technique).trim().toLowerCase()
    const found = findTechnique(code) ?? findTechnique('vox-' + code) ?? findPreset(code)
    if (!found) throw new StudioError(400, 'приёма «' + item.technique + '» нет. Список — команда catalog.')
    return { kind, leadMs: 250, minMs: Math.round(found.durationMs * 0.8), usualMs: found.durationMs, insert: { presetId: found.id, text: item.text ?? found.title,
      ...(item.placement ? { placement: item.placement } : {}), ...(findTechnique(found.id) ? { parameters: item.parameters ?? {} } : {}) } }
  }
  let insert
  let usualMs
  if (kind === 'drawing') {
    only([])
    const sketch = sketchValue(item.drawing, id => id)
    usualMs = Math.max(2200, ...sketch.elements.map(element => (element.at ?? 0) + 1600))
    insert = { presetId: sketchPreset, text: sketch.name ?? 'Рисунок', sketch }
  } else {
    const code = String(item.graphic).trim().toLowerCase()
    const found = findGraphic(code) ?? findGraphic('g-' + code)
    if (!found) throw new StudioError(400, 'графики «' + item.graphic + '» нет. Есть: ' + graphics.map(({ id }) => id.slice(2)).join(', ') + '.')
    usualMs = found.durationMs
    insert = { presetId: found.id, text: found.title, parameters: graphicParameters(found, fields) }
  }
  let minMs = Math.min(1600, usualMs)
  while (minMs < 9000 && !readInTime(sketchOf({ ...insert, startMs: 0, endMs: minMs }, vertical, look), minMs)) minMs += 100
  // Рост рисуется от старого числа к новому, поэтому входит раньше слова.
  // В быстром монтаже графика не висит дольше, чем нужно прочитать.
  if (fast) usualMs = Math.min(usualMs, 2000)
  // Сколько держать, решил автор рисунка; в тесноте — чуть меньше, но не меньше, чем нужно на чтение.
  if (insert.sketch?.seconds) {
    usualMs = Math.max(minMs, insert.sketch.seconds * 1000)
    minMs = Math.max(minMs, insert.sketch.seconds * 750)
  }
  return { kind, minMs, usualMs: Math.max(usualMs, minMs), leadMs: insert.parameters?.from !== undefined ? 800 : 250, last: insert.presetId === 'g-end', insert }
}

// Начало каждой вставки — как можно ближе к своему слову, но чтобы всем хватило времени.
function spread(scenes, totalMs) {
  const starts = []
  scenes.forEach((scene, index) => { starts[index] = scene.fixed ? scene.wantMs : Math.max(scene.wantMs, index ? starts[index - 1] + scenes[index - 1].minMs : 0) })
  let limit = totalMs
  for (let index = scenes.length - 1; index >= 0; index--) {
    limit = Math.min(limit - scenes[index].minMs, starts[index])
    starts[index] = limit
  }
  return starts
}

export function layoutPlan(plan, { phrases, sourceSeconds = Infinity, vertical = true, look = null }) {
  const fail = list => { throw new StudioError(400, 'План не собрался:\n' + list.map(text => '- ' + text).join('\n')) }
  if (!isObject(plan)) fail(['нужен объект {"keep":[…],"show":[…]}.'])
  if (!Array.isArray(plan.keep) || !plan.keep.length || plan.keep.length > 150) fail(['keep: перечисли номера фраз, которые остаются, по порядку ролика.'])
  const show = plan.show ?? []
  if (!Array.isArray(show) || show.length > 80) fail(['show: нужен список, до 80 строк.'])
  if (plan.pace !== undefined && !paces.includes(plan.pace)) fail(['pace: fast (быстрый монтаж) или calm.'])
  const fast = plan.pace === 'fast'
  const problems = []
  let pictures = 0
  const cut = segmentsOf(plan.keep, phrases, sourceSeconds, problems, fast)
  if (!cut) fail(problems)
  const { segments, pieces, screens, all, first, timeOf, totalMs } = cut
  if (!pieces.length) fail(['keep: нужна хотя бы одна фраза, одних экранов мало.'])
  const cues = []
  let scenes = screens.map(({ sketch, startMs, seconds: length }) => ({ kind: 'screen', fixed: true, minMs: length * 1000, usualMs: length * 1000, order: -1,
    phrase: 'экране «' + (sketch.name ?? 'без названия') + '»', wantMs: startMs, saidMs: startMs + length * 1000, insert: { presetId: sketchPreset, text: sketch.name ?? 'Экран', sketch } }))
  show.forEach((item, index) => {
    const where = 'show, строка ' + (index + 1)
    try {
      if (!isObject(item)) throw new StudioError(400, 'нужен объект с phrase.')
      const own = pieces.filter(({ phrase }) => phrase.number === item.phrase)
      if (!own.length) throw new StudioError(400, 'фразы ' + JSON.stringify(item.phrase) + ' нет в keep.')
      let [piece] = own
      let second = all[piece.from].start
      if (item.word !== undefined) {
        const found = findWords(piece.phrase, item.word)
        if (!found) throw new StudioError(400, 'слов «' + item.word + '» нет во фразе ' + item.phrase + ' («' + piece.phrase.text + '»).')
        const at = first.get(piece.phrase.number) + found[0]
        piece = own.find(({ from, to }) => at >= from && at <= to)
        if (!piece) throw new StudioError(400, 'слова «' + item.word + '» вырезаны из фразы ' + item.phrase + '.')
        second = all[at].start
      }
      const said = timeOf(piece, second)
      const scene = sceneOf(item, vertical, look, fast, item.picture === undefined ? 0 : pictures++)
      if (scene.kind === 'sound') return cues.push({ ...scene.cue, startMs: Math.min(Math.max(0, said), totalMs) })
      const want = item.word === undefined ? said : said - scene.leadMs
      scenes.push({ ...scene, order: index, saidMs: timeOf(piece, all[piece.to].end) + 400, phrase: item.phrase, wantMs: scene.last ? Math.max(want, totalMs - scene.usualMs) : want < 400 ? 0 : want })
    } catch (error) {
      if (!(error instanceof StudioError)) throw error
      problems.push(where + ': ' + error.message)
    }
  })
  if (problems.length) fail(problems)
  scenes.sort((a, b) => a.wantMs - b.wantMs || a.order - b.order)
  const notes = []
  let starts = spread(scenes, totalMs)
  // Наезд и картинка уступают место графике: сдвинутые со слова, они ни к чему.
  const light = scene => scene.kind === 'zoom' || scene.kind === 'picture'
  for (let late; (late = scenes.findIndex((scene, index) => light(scene) && (starts[index] < 0 || Math.abs(starts[index] - Math.max(0, scene.wantMs)) > 300))) >= 0;) {
    notes.push((scenes[late].kind === 'zoom' ? 'наезд' : 'картинка') + ' на фразе ' + scenes[late].phrase + (scenes[late].kind === 'zoom' ? ' убран' : ' убрана') + ': рядом графика, места не хватило')
    scenes = scenes.filter((_, index) => index !== late)
    starts = spread(scenes, totalMs)
  }
  // Экран стоит на своей паузе и не двигается. Не хватило места — называем именно тот кусок речи, где тесно.
  if (starts[0] < 0 || scenes.some((scene, index) => scene.fixed ? starts[index] !== scene.wantMs : scenes[index - 1]?.fixed && starts[index] < starts[index - 1] + scenes[index - 1].minMs)) {
    const named = scene => (scene.insert.sketch?.name ? 'рисунок «' + scene.insert.sketch.name + '»' : scene.insert.presetId) + ' на фразе ' + scene.phrase + ' (' + seconds(scene.minMs) + ' с)'
    const fixed = scenes.filter(scene => scene.fixed)
    const edges = [0, ...fixed.flatMap(({ wantMs, minMs }) => [wantMs, wantMs + minMs]), totalMs]
    const tight = edges.flatMap((from, index) => {
      if (index % 2) return []
      const list = scenes.filter(scene => !scene.fixed && scene.wantMs >= from - 700 && scene.wantMs < edges[index + 1])
      const needs = list.reduce((sum, { minMs }) => sum + minMs, 0)
      return needs > edges[index + 1] - from ? [(fixed.length ? 'между экранами, ' + seconds(from) + '–' + seconds(edges[index + 1]) + ' с: графике' : 'графика не помещается:') + ' нужно ' + seconds(needs) +
        ' с, а речи там ' + seconds(edges[index + 1] - from) + ' с. Убери одну: ' + list.map(named).join(' или ')] : []
    })
    fail(tight.length ? tight : ['рядом с экраном тесно, убери одну вставку на соседней фразе: ' + scenes.filter(scene => !scene.fixed).map(named).join(' или ')])
  }
  const inserts = scenes.map((scene, index) => {
    const startMs = starts[index]
    const next = index + 1 < scenes.length ? starts[index + 1] : totalMs
    // Фраза кончилась и прочитать успели — человек возвращается: чужие слова под графикой сбивают.
    let endMs = Math.min(startMs + scene.usualMs, next, scene.last ? totalMs : Math.max(startMs + scene.minMs, scene.saidMs))
    // Мелькание человека на полсекунды между двумя вставками хуже, чем вставка подлиннее.
    if (!light(scene) && next - endMs < 500) endMs = next
    if (!light(scene) && Math.abs(startMs - Math.max(0, scene.wantMs)) > 1200) {
      notes.push(scene.insert.presetId + ' на фразе ' + scene.phrase + ' стоит на ' + seconds(Math.abs(startMs - scene.wantMs)) + ' с ' + (startMs > scene.wantMs ? 'позже' : 'раньше') + ' своих слов: рядом тесно')
    }
    return { ...scene.insert, anchor: 'timeline', startMs, endMs, assetId: null }
  })
  // Расшифровка делит речь по паузам, и фраза может кончаться на «хорошая», а «набережная» — уже следующая. С начала так же:
  // «магазинов, супермаркетов» без выброшенного «там много…» звучит как «их нет». Конец, выбранный через to, — нарочно.
  const ended = ({ text }) => /[.!?]$/.test(text) && !text.endsWith('...')
  const quote = words => words.map(word => word.text).join(' ')
  const speech = plan.keep.filter(item => item?.screen === undefined)
  const torn = speech.flatMap((item, index) => {
    const at = phrases.findIndex(({ number }) => number === (item?.phrase ?? item))
    const [before, phrase, next] = [phrases[at - 1], phrases[at], phrases[at + 1]]
    const [kept, after] = [speech[index - 1], speech[index + 1]].map(near => near?.phrase ?? near)
    const lines = []
    if (before && !ended(before) && phrase.start - before.end <= 2.5 && kept !== before.number && kept !== phrase.number) {
      lines.push('фраза ' + phrase.number + ' («' + quote(phrase.words.slice(0, 3)) + '…») продолжает фразу ' + before.number + ' («…' + quote(before.words.slice(-4)) + '»), а её в ролике нет')
    }
    if (next && item?.to === undefined && !ended(phrase) && next.start - phrase.end <= 2.5 && after !== next.number && after !== phrase.number) {
      lines.push('фраза ' + phrase.number + ' кончается на «…' + quote(phrase.words.slice(-3)) + '», а её продолжение, фраза ' + next.number + ' («' + quote(next.words.slice(0, 4)) + '…»), в ролик не взято')
    }
    return lines
  })
  const spoken = pieces.map(piece => ({ phrase: piece.phrase.number, startMs: Math.max(0, timeOf(piece, all[piece.from].start)),
    text: all.slice(piece.from, piece.to + 1).map(word => word.text).join(' ') }))
  return { segments, inserts, audioCues: cues.sort((a, b) => a.startMs - b.startMs), spoken, notes, torn, totalMs }
}

const types = { text: 'текст', lines: 'список строк', number: 'число', series: 'список чисел', choice: 'выбор' }
export function planText() {
  return ['План ролика — файл studio-plan.json. Запиши его целиком одним разом, потом выполни montage. Секунды не считай: их ставит montage.',
    '{"keep": [2, 1, {"phrase": 4, "from": "мы убрали", "to": "лучшее"}],',
    ' "show": [{"phrase": 2, "graphic": "title", "text": "…"}, {"phrase": 1, "word": "в три раза", "graphic": "count", "value": 3, "from": 1, "suffix": "×"},',
    '          {"phrase": 4, "word": "лучшее", "zoom": true}]}',
    '"pace": "fast" — если просят динамику или быстрый монтаж: программа сама вырежет паузы и сменит план каждые 1–2 секунды.',
    'keep — номера фраз из brief в порядке ролика. Сильную фразу можно поставить первой. Кусок фразы — from и to, слова из неё. Паузы уходят сами.',
    'Экран без голоса (вопрос зрителя, концовка с призывом) — тоже строка keep: {"screen": {рисунок}, "seconds": 3}. Фон у него сплошной.',
    'show — что показать. phrase — на какой фразе, word — на каких её словах (без него — с начала фразы). Дальше одно из:',
    '- graphic и его поля (ниже); zoom: true — наезд на лицо; sound — звук (' + sounds.join(', ') + ');',
    '- picture — смешная картинка вылетает на слово, со звуком; имя или путь к своей: ' + Object.entries(stickers).map(([name, use]) => name + ' (' + use + ')').join(', ') + '.',
    '- drawing — свой рисунок {"name","background","place","elements"}, правила и готовый пример — команда drawing, бери его за основу; technique — приём VOX (код, parameters), команда technique.',
    'Начни с главной мысли: результат, цифра или вопрос. Название компании — не мысль, ему место в конце. Лучшая фраза не первая — поставь её в keep первой.',
    'Картинку и музыку называй путём из команды files: "music": "Музыка/спокойная.mp3". source — только у чужой цифры. Ещё можно format, replacements, а по просьбе человека — crop и camera.',
    'style — название стиля из styles. look — только то, что в нём поменять: {"colors":{"accent":"#…"},"fonts":{…},"captions":{…}}. Можно пропустить.',
    'Графика (поля со звёздочкой обязательны):',
    ...graphics.map(({ id, title, use, fields, example }) => '- ' + id.slice(2) + ' · ' + title + ' · ' + use + ' Поля: ' +
      fields.map(field => field.key + (field.required ? '*' : '') + ' ' + types[field.type] + (field.type === 'text' ? ' до ' + field.max : '')).join(', ') + '. Пример: ' + JSON.stringify(example)),
    'Сколько вставок: на 15 секунд 3–4 графики и 1–2 наезда. При pace fast — 2–3 графики, 2–4 разные картинки и 2 наезда. Не помещается — montage скажет, что убрать.'].join('\n')
}
