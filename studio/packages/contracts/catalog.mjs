import { presets } from './presets.mjs'
import { StudioError } from './revision.mjs'
import { styleTechniques, styles } from './style-techniques.mjs'
import { fonts, lookOf, looks } from './looks.mjs'
import { captionBand, enters, icons, kinds, loops, sketchColors, sounds } from './sketch.mjs'
import { findGraphic, graphics, graphicSketch } from './graphics.mjs'

// Короткий каталог для Claude: одна строка на приём, чтобы не читать библиотеку стиля целиком.
const typeNames = { point: 'точка', anchor: 'якорь', number: 'число', zoom: 'масштаб', series: 'ряд чисел',
  region: 'регион', image: 'изображение', text: 'текст' }
const examples = { point: [37.62, 55.75], anchor: [0.5, 0.5], number: 10, zoom: 20, series: [10, 25, 40],
  region: 'RUS', image: '<id ассета>', text: '…' }
const fieldText = field => field.key + ' (' + typeNames[field.type] + ', ' + (field.required ? 'обязательно' : 'можно пропустить') + ')'
const fieldsText = fields => fields.length ? fields.map(fieldText).join(', ') : 'нет'

function stylesBlock() {
  return ['Стили:', ...styles.map(style => style.id + ' — ' + style.title + ': ' + style.description)].join('\n')
}

export function catalogText(styleId, look) {
  const blocks = [stylesBlock() + '\nГотовые стили и стили клиентов — команда styles.']
  const show = id => !styles.some(style => style.id === styleId) || styleId === id
  blocks.push(['Графика в любом стиле, без фото (поля и пример — команда graphic <код>):',
    ...graphics.map(item => item.id + ' · ' + item.title + ' · ' + item.use),
    'Обычно графика встаёт рядом с человеком. place "full" — весь экран, раз за ролик, для главной мысли.',
    'Нужного нет — нарисуй сам: команда drawing.'].join('\n'))
  if (show('vox')) {
    blocks.push(['Быстрые вставки (presetId · название · для чего · поле text):',
      ...presets.map(preset => preset.id + ' · ' + preset.title + ' · ' + preset.use),
      'Место — поле placement: auto (по умолчанию, где нет лица), top, bottom, left, right. ' +
      'Если человек сказал, что вставка закрыла лицо, — поставь место вручную.'].join('\n'))
    blocks.push(['Приёмы VOX, журнальный коллаж (presetId = vox-<код>; подробно — команда technique <код>)' +
      (look ? '. В стиле «' + look.name + '» уместны карты V05 и V08, остальное чужое по виду' : '') + ':',
      ...styleTechniques.map(item => item.code + ' · ' + item.title + ' · ' + item.use + ' · поля: ' + fieldsText(item.fields))].join('\n'))
  }
  if (show('demo')) blocks.push('Demo: отдельных приёмов нет, стиль применяется ко всему ролику (styleId "demo").')
  return blocks.join('\n\n')
}

// clients — стили клиентов из общей папки: [{ look, notes, graphics }].
export function stylesText(clients = [], current) {
  return [
    ...(current ? ['Сейчас: ' + current + '.', ''] : []),
    'Стили клиентов:', ...(clients.length ? clients.map(({ look, notes, graphics: own }) => '«' + look.name + '» · правил ' + notes.length + ' · своей графики ' + own.length) : ['пока нет — сохрани первый: style-save <клиент>']),
    '', 'Готовые стили (код · название · для кого):', ...looks.map(item => item.id + ' · ' + item.title + ' · ' + item.use),
    ...styles.map(style => style.id + ' · ' + style.title + ' · прежний стиль: ' + style.description),
    '', 'Поставить: style <код или название>. Изменить под клиента: правь поле look в карте.',
    'Шрифты: ' + Object.entries(fonts).map(([id, font]) => id + ' (' + font.title.split(' — ')[1] + ')').join(', ') + '.'
  ].join('\n')
}

const lineTypes = { text: 'текст', lines: 'список строк', number: 'число', series: 'список чисел', choice: 'выбор' }
const limits = field => field.type === 'choice' ? ' ' + field.options.join(' или ') + ', обычно ' + field.options[0] : field.type === 'text' ? ' до ' + field.max + ' символов' : field.type === 'lines' ? ' ' + field.min + '–' + field.max + ', каждая до ' + field.length : field.type === 'series' ? ' ' + field.min + '–' + field.max : ''
const compact = elements => elements.map(item => '  ' + JSON.stringify(item)).join(',\n')

export function graphicText(code, { look, styleId, vertical = true, own = [] } = {}) {
  const key = String(code ?? '').trim().toLowerCase()
  const mine = own.find(sketch => sketch.name.toLowerCase() === key)
  if (mine) return 'Своя графика клиента «' + mine.name + '». Вставь и поменяй текст:\n{"presetId":"sketch","anchor":"timeline","startMs":…,"endMs":…,"text":"…","assetId":null,"sketch":{"name":' +
    JSON.stringify(mine.name) + ',"background":' + JSON.stringify(mine.background) + (mine.place ? ',"place":' + JSON.stringify(mine.place) : '') + ',"elements":[\n' + compact(mine.elements) + '\n]}}'
  const item = findGraphic(key) ?? findGraphic('g-' + key)
  if (!item) throw new StudioError(404, 'Графика не найдена: ' + code + '. Список — команда catalog.')
  const sketch = graphicSketch(item, vertical, lookOf({ look, styleId }))
  return [item.id + ' · ' + item.title, 'Для чего: ' + item.use, 'durationMs ' + item.durationMs, 'Поля parameters:',
    ...item.fields.map(field => '- ' + field.key + ' (' + lineTypes[field.type] + limits(field) + ', ' + (field.required ? 'обязательно' : 'можно пропустить') + ') — ' + field.label),
    'Вставка: ' + JSON.stringify({ presetId: item.id, anchor: 'timeline', startMs: 0, endMs: item.durationMs, text: item.title, assetId: null, parameters: item.example }),
    '', 'Хочешь другую композицию — возьми как заготовку своего рисунка (presetId "sketch", поле sketch):',
    '{"background":' + JSON.stringify(sketch.background) + (sketch.place ? ',"place":' + JSON.stringify(sketch.place) : '') + ',"elements":[\n' + compact(sketch.elements) + '\n]}'].join('\n')
}

export function drawingText(vertical = true) {
  const [top, bottom] = captionBand(vertical)
  const [nearTop, nearBottom] = captionBand(vertical, true)
  return ['Рисунок — вставка presetId "sketch" с полем sketch: {"name","background","place","elements":[…]}. До 40 элементов.',
    'place: beside — графика на половине экрана, человек виден рядом. Бери её почти всегда. Рисуй ' + (vertical ? 'в верхней половине: x 8–90, y 12–41' : 'в левой половине: x 4–46, y 10–90') + '.',
    'place: full — весь экран без человека, одна такая вставка на ролик. background: paper, ink, accent, accent2; none — поверх видео, dim — видео темнее (им place не нужен).',
    'Кадр ' + (vertical ? 'вертикальный' : 'горизонтальный') + '. x и w — % ширины, y и h — % высоты, (x, y) — центр. size, line, radius — % короткой стороны.',
    'Место субтитров: y ' + top + '–' + bottom + (vertical ? ', при beside — y ' + nearTop + '–' + nearBottom : '') + ', туда текст не ставь.' + (vertical ? ' Выше 11, ниже 75 и правее 86 — кнопки соцсети.' : ''),
    'Цвета: ' + sketchColors.join(', ') + ' — берутся из стиля, поэтому рисунок подойдёт клиенту. onaccent — буквы на accent. Свой цвет #RRGGBB — только если без него никак.',
    'Общие поля: at (мс появления), out (мс ухода), enter (' + enters.join(', ') + '), enterMs, rotate, opacity, loop (' + loops.join(', ') + '), sound (' + sounds.join(', ') + '),',
    'to — движение: {"x","y","scale","rotate","opacity","at","ms"}, любые поля можно пропустить.',
    'Элементы:', ...Object.entries(kinds).map(([kind, fields]) => '- ' + kind + ': ' + fields.join(', ')),
    'text: size от 4, крупно 9–16; h — сколько высоты можно занять, длинный текст сам ужмётся; font head или body; plate auto — плашка стиля, accent — маркер или черта; valign top/bottom — к какому краю прижать; strikeAt — в какую мс зачеркнуть (было → стало). line: points [[x,y],…], arrow, curve, dashed, рисуется сама.',
    'path: d — контур SVG в поле 100×100, так рисуй предметы: чашку, дом, машину. Займи поле целиком, контурам одного предмета ставь одинаковые x, y, size; главный предмет — size 40–55 при beside и 45–70 на весь экран: поверх видео он мелкий и спорит с лицом. icon.name: ' + Object.keys(icons).join(', ') + '.',
    'Как рисовать хорошо: одна мысль на экран; 3–8 элементов; главное крупно; появление по очереди под слова, шаг 250–600 мс; предмет собирай из 2–5 контуров; 1 звук на вставку.',
    'Покажи действие, а не подпись: чашка наполняется, старое зачёркивается, путь прокладывается. Встал — замри: loop не нужен. Не повторяй надписью то, что уже в субтитре.',
    'Пример — чашка с паром:',
    JSON.stringify({ name: 'Чашка', background: 'paper', place: 'beside', elements: [
      { kind: 'path', d: 'M18 38 H70 V62 C70 80 58 88 44 88 C30 88 18 80 18 62 Z', x: vertical ? 50 : 25, y: vertical ? 23 : 40, size: 42, fill: 'accent', at: 80, enter: 'rise', sound: 'pop' },
      { kind: 'path', d: 'M70 46 C90 44 90 70 68 68', x: vertical ? 50 : 25, y: vertical ? 23 : 40, size: 42, stroke: 'accent', line: 2.6, at: 260 },
      { kind: 'path', d: 'M34 30 C28 22 40 18 34 8 M52 30 C46 22 58 18 52 8', x: vertical ? 50 : 25, y: vertical ? 23 : 40, size: 42, stroke: 'ink', line: 1.2, at: 480 },
      { kind: 'text', text: 'Кофе за 3 минуты', x: vertical ? 50 : 25, y: vertical ? 38 : 74, w: vertical ? 84 : 40, h: vertical ? 6 : 16, size: 9, at: 620 }] })
  ].join('\n')
}

export function techniqueText(code) {
  const key = String(code ?? '').trim().toLowerCase().replace(/^vox-/, '')
  const item = styleTechniques.find(technique => technique.code.toLowerCase() === key)
  if (!item) throw new StudioError(404, 'Приём не найден: ' + code + '. Список — команда catalog.')
  const parameters = Object.fromEntries(item.fields.filter(field => field.required).map(field => [field.key, examples[field.type]]))
  const lines = [
    item.code + ' · ' + item.title,
    'Для чего: ' + item.use,
    'presetId ' + item.id + ' · durationMs ' + item.durationMs + ' · компонент ' + item.component,
    'Поля:',
    ...(item.fields.length ? item.fields.map(field => '- ' + fieldText(field) + ' — ' + field.label +
      (field.type === 'image' ? '; id ассета из карты; добавить файл — команда add-file' : '')) : ['- нет']),
    'Пример parameters: ' + JSON.stringify(parameters),
    'Вставка в карте: {"presetId":"' + item.id + '","startMs":…,"endMs":…,"anchor":"timeline","text":"…","assetId":null,"parameters":…}'
  ]
  return lines.join('\n')
}
