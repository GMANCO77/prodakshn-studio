// План ролика: какие фразы оставить и что показать на каждой. Секунды нейросеть не считает — их ставит эта раскладка:
// границы отрезков по словам, начало вставки под слово, время на чтение, чтобы вставки не налезали друг на друга.
// Без этого MiniMax тратил на арифметику почти всё время монтажа (замер 2026-12-23: 23 минуты раздумий, 12 секунд команд).
import { findGraphic, graphicParameters, graphics, sketchOf } from './graphics.mjs'
import { readInTime, sketchPreset, sketchValue, sounds } from './sketch.mjs'
import { findPreset } from './presets.mjs'
import { findTechnique } from './style-techniques.mjs'
import { StudioError } from './errors.mjs'

const zoomPreset = 'vox-f01'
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

// Отрезки исходника. Паузы между фразами уходят сами; соседние фразы без паузы не режем.
function segmentsOf(keep, phrases, sourceSeconds, problems) {
  const all = phrases.flatMap(phrase => phrase.words)
  const first = new Map(phrases.map(phrase => [phrase.number, all.indexOf(phrase.words[0])]))
  const pieces = []
  keep.forEach((item, index) => {
    const entry = isObject(item) ? item : { phrase: item }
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
  let last = null
  for (const piece of pieces) {
    const [start, end] = [all[piece.from], all[piece.to]]
    const [before, after] = [all[piece.from - 1], all[piece.to + 1]]
    const cutStart = Math.max(0, start.start - 0.08, before ? Math.min(start.start, (before.end + start.start) / 2) : 0)
    const cutEnd = Math.max(end.start + 0.05, Math.min(end.end + 0.2, sourceSeconds, after ? Math.max(end.end, (end.end + after.start) / 2) : Infinity))
    if (last && piece.from === last.to + 1 && start.start - all[last.to].end <= 0.35) segments.at(-1).end = cutEnd
    else segments.push({ start: cutStart, end: cutEnd })
    piece.segment = segments.length - 1
    last = piece
  }
  for (const segment of segments) {
    segment.start = Math.round(segment.start * 100) / 100
    segment.end = Math.round(segment.end * 100) / 100
  }
  const offsets = []
  let total = 0
  for (const { start, end } of segments) { offsets.push(total); total += end - start }
  const timeOf = (piece, second) => Math.round((offsets[piece.segment] + second - segments[piece.segment].start) * 1000)
  return { segments, pieces, all, first, timeOf, totalMs: Math.round(total * 1000) }
}

const service = ['phrase', 'word', 'graphic', 'zoom', 'drawing', 'technique', 'sound']
const kinds = ['graphic', 'zoom', 'drawing', 'technique', 'sound']

// Что показать: вид, минимум времени (успеть прочитать) и обычная длина.
function sceneOf(item, vertical, look) {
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
    if (!sounds.includes(item.sound)) throw new StudioError(400, 'звук: выбери ' + sounds.join(', ') + '.')
    return { kind, cue: { sound: item.sound, volume: item.volume ?? 0.6 } }
  }
  if (kind === 'zoom') {
    only([])
    return { kind, leadMs: 100, minMs: 900, usualMs: 900, insert: { presetId: zoomPreset, text: 'Наезд', parameters: {} } }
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
  return { kind, minMs, usualMs: Math.max(usualMs, minMs), leadMs: insert.parameters?.from !== undefined ? 800 : 250, last: insert.presetId === 'g-end', insert }
}

// Начало каждой вставки — как можно ближе к своему слову, но чтобы всем хватило времени.
function spread(scenes, totalMs) {
  const starts = []
  scenes.forEach((scene, index) => { starts[index] = Math.max(scene.wantMs, index ? starts[index - 1] + scenes[index - 1].minMs : 0) })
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
  const problems = []
  const cut = segmentsOf(plan.keep, phrases, sourceSeconds, problems)
  if (!cut) fail(problems)
  const { segments, pieces, all, first, timeOf, totalMs } = cut
  const cues = []
  let scenes = []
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
      const scene = sceneOf(item, vertical, look)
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
  // Наезд уступает место графике: сдвинутый со слова, он ни к чему.
  for (let late; (late = scenes.findIndex((scene, index) => scene.kind === 'zoom' && (starts[index] < 0 || Math.abs(starts[index] - Math.max(0, scene.wantMs)) > 300))) >= 0;) {
    notes.push('наезд на фразе ' + scenes[late].phrase + ' убран: рядом графика, места не хватило')
    scenes = scenes.filter((_, index) => index !== late)
    starts = spread(scenes, totalMs)
  }
  if (starts[0] < 0) {
    const needs = scenes.reduce((sum, { minMs }) => sum + minMs, 0)
    fail(['графика не помещается: чтобы её прочитать, нужно ' + seconds(needs) + ' с, а в ролике ' + seconds(totalMs) + ' с. Убери одну: ' +
      scenes.map(({ insert, phrase, minMs }) => insert.presetId + ' на фразе ' + phrase + ' (' + seconds(minMs) + ' с)').join(', ') + '.'])
  }
  const inserts = scenes.map((scene, index) => {
    const startMs = starts[index]
    const next = index + 1 < scenes.length ? starts[index + 1] : totalMs
    // Фраза кончилась и прочитать успели — человек возвращается: чужие слова под графикой сбивают.
    let endMs = Math.min(startMs + scene.usualMs, next, scene.last ? totalMs : Math.max(startMs + scene.minMs, scene.saidMs))
    // Мелькание человека на полсекунды между двумя вставками хуже, чем вставка подлиннее.
    if (scene.kind !== 'zoom' && next - endMs < 500) endMs = next
    if (scene.kind !== 'zoom' && Math.abs(startMs - Math.max(0, scene.wantMs)) > 1200) {
      notes.push(scene.insert.presetId + ' на фразе ' + scene.phrase + ' стоит на ' + seconds(Math.abs(startMs - scene.wantMs)) + ' с ' + (startMs > scene.wantMs ? 'позже' : 'раньше') + ' своих слов: рядом тесно')
    }
    return { ...scene.insert, anchor: 'timeline', startMs, endMs, assetId: null }
  })
  const spoken = pieces.map(piece => ({ phrase: piece.phrase.number, startMs: Math.max(0, timeOf(piece, all[piece.from].start)),
    text: all.slice(piece.from, piece.to + 1).map(word => word.text).join(' ') }))
  return { segments, inserts, audioCues: cues.sort((a, b) => a.startMs - b.startMs), spoken, notes, totalMs }
}

const types = { text: 'текст', lines: 'список строк', number: 'число', series: 'список чисел', choice: 'выбор' }
export function planText() {
  return ['План ролика — файл studio-plan.json. Запиши его целиком одним разом, потом выполни montage. Секунды не считай: их ставит montage.',
    '{"keep": [2, 1, {"phrase": 4, "from": "мы убрали", "to": "лучшее"}],',
    ' "show": [{"phrase": 2, "graphic": "title", "text": "…"}, {"phrase": 1, "word": "в три раза", "graphic": "count", "value": 3, "from": 1, "suffix": "×"},',
    '          {"phrase": 4, "word": "лучшее", "zoom": true}]}',
    'keep — номера фраз из brief в порядке ролика. Сильную фразу можно поставить первой. Кусок фразы — from и to, слова из неё. Паузы уходят сами.',
    'show — что показать. phrase — на какой фразе, word — на каких её словах (без него — с начала фразы). Дальше одно из:',
    '- graphic и его поля (ниже); zoom: true — наезд на лицо; sound — звук (' + sounds.join(', ') + ');',
    '- drawing — свой рисунок {"name","background","place","elements"}, правила и готовый пример — команда drawing, бери его за основу; technique — приём VOX (код, parameters), команда technique.',
    'Начни с главной мысли: результат, цифра или вопрос. Название компании — не мысль, ему место в конце. Лучшая фраза не первая — поставь её в keep первой.',
    'Картинку и музыку называй путём из команды files: "music": "Музыка/спокойная.mp3". source — только у чужой цифры. Ещё можно format, replacements, а по просьбе человека — crop и camera.',
    'style — название стиля из styles. look — только то, что в нём поменять: {"colors":{"accent":"#…"},"fonts":{…},"captions":{…}}. Можно пропустить.',
    'Графика (поля со звёздочкой обязательны):',
    ...graphics.map(({ id, title, use, fields, example }) => '- ' + id.slice(2) + ' · ' + title + ' · ' + use + ' Поля: ' +
      fields.map(field => field.key + (field.required ? '*' : '') + ' ' + types[field.type] + (field.type === 'text' ? ' до ' + field.max : '')).join(', ') + '. Пример: ' + JSON.stringify(example)),
    'Сколько вставок: на 15 секунд 3–4 графики и 1–2 наезда. Не помещается — montage скажет, что убрать.'].join('\n')
}
