import { presets } from './presets.mjs'
import { StudioError } from './revision.mjs'
import { styleTechniques, styles } from './style-techniques.mjs'
import { fonts, lookOf, looks } from './looks.mjs'
import { wordy, captionBand, enters, icons, kinds, loops, sketchColors, sounds } from './sketch.mjs'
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
    'Заголовок, число, имя, тезис и призыв стоят прямо на видео, остальное — рядом с человеком. place "full" — весь экран, раз за ролик.',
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

const backgroundIsFull = sketch => !sketch.place && !['none', 'dim', 'shade'].includes(sketch.background)
export function graphicText(code, { look, styleId, vertical = true, own = [] } = {}) {
  const key = String(code ?? '').trim().toLowerCase()
  const mine = own.find(sketch => sketch.name.toLowerCase() === key)
  if (mine) {
    const texts = JSON.stringify(mine.elements.filter(wordy).map(item => item.text))
    const picture = mine.elements.some(item => item.kind === 'image')
    return 'Заготовка клиента «' + mine.name + '». Рисовать её заново не нужно, меняй только слова' + (picture ? ' и картинку' : '') + '.\n' +
      (backgroundIsFull(mine) ? 'Экран без голоса — строка в keep: {"screen":' : 'На фразе — строка в show: {"phrase":1,"drawing":') + JSON.stringify(mine.name) + ',"texts":' + texts + (picture ? ',"image":"клиент/…"' : '') + '}\n' +
      'texts — по порядку; лишние надписи уйдут, если список короче.' + (picture ? ' Без image останется картинка заготовки.' : '')
  }
  const item = findGraphic(key) ?? findGraphic('g-' + key)
  if (!item) throw new StudioError(404, 'Графика не найдена: ' + code + '. Список — команда catalog.')
  const sketch = graphicSketch(item, vertical, lookOf({ look, styleId }))
  return [item.id + ' · ' + item.title, 'Для чего: ' + item.use, 'durationMs ' + item.durationMs, 'Поля parameters:',
    ...item.fields.map(field => '- ' + field.key + ' (' + lineTypes[field.type] + limits(field) + ', ' + (field.required ? 'обязательно' : 'можно пропустить') + ') — ' + field.label),
    'Вставка: ' + JSON.stringify({ presetId: item.id, anchor: 'timeline', startMs: 0, endMs: item.durationMs, text: item.title, assetId: null, parameters: item.example }),
    '', 'Хочешь другую композицию — возьми как заготовку своего рисунка (presetId "sketch", поле sketch):',
    '{"background":' + JSON.stringify(sketch.background) + (sketch.place ? ',"place":' + JSON.stringify(sketch.place) : '') + ',"elements":[\n' + compact(sketch.elements) + '\n]}'].join('\n')
}

// Чашка в разрезе: слои наливаются снизу вверх, у каждого подпись на своей высоте.
function cup(x, y, size, labelX, labelW) {
  const at = { x, y, size }
  const step = labelW > 30 ? size * 0.5625 / 100 : size / 100
  const label = (text, level, time) => ({ kind: 'text', text, x: labelX, y: Math.round((y + (level - 50) * step) * 10) / 10, w: labelW, size: labelW > 30 ? 6.5 : 5.2, align: 'left', font: 'body', weight: 700, at: time })
  return [
    { kind: 'path', d: 'M12 20 H76 V60 C76 80 64 90 44 90 C24 90 12 80 12 60 Z M76 34 C96 32 96 64 74 62', ...at, stroke: 'ink', line: 1, at: 60 },
    { kind: 'path', d: 'M15 66 H73 C71 80 62 87 44 87 C26 87 17 80 15 66 Z', ...at, fill: '#4A2C1A', at: 600, enter: 'fade', sound: 'pop' }, label('Эспрессо', 76, 700),
    { kind: 'path', d: 'M15 42 H73 V64 H15 Z', ...at, fill: '#C08E5E', at: 1200, enter: 'fade' }, label('Молоко', 53, 1300),
    { kind: 'path', d: 'M15 23 H73 V40 H15 Z', ...at, fill: '#EBD0A8', at: 1800, enter: 'fade' }, label('Пенка', 31, 1900)
  ]
}

export function drawingText(vertical = true) {
  const [top, bottom] = captionBand(vertical)
  const [nearBand, nearBottom] = captionBand(vertical, 50)
  const nearTop = nearBand - (vertical ? 1 : 0) // запас на плашку субтитра, как в sketchWarnings
  return ['Рисунок — вставка presetId "sketch" с полем sketch: {"name","background","place","elements":[…]}. До 40 элементов.',
    'place: beside — графика на половине экрана, человек виден рядом. Бери её почти всегда. Рисуй ' + (vertical ? 'в верхней половине: x 8–90, y 12–41' : 'в левой половине: x 4–46, y 10–90') + '.',
    'place: full — весь экран без человека, одна такая вставка на ролик. background: paper, ink, accent, accent2; none — поверх видео, dim — видео темнее (им place не нужен); shade — видео темнеет только под надписями; если надпись заняла место субтитра, он прячется.',
    'half — сколько процентов кадра занять рядом с человеком, 34–50 (обычно 50; для одной мысли хватит 38). open — slide (выезжает) или cut (склейкой). Меняй их от вставки к вставке. Субтитры в вертикальном кадре стоят у нижнего края: от half−8 до half.',
    'Кадр ' + (vertical ? 'вертикальный' : 'горизонтальный') + '. x и w — % ширины, y и h — % высоты, (x, y) — центр. size, line, radius — % короткой стороны.',
    'Место субтитров: y ' + top + '–' + bottom + (vertical ? ', при beside — y ' + nearTop + '–' + nearBottom : '') + ', туда текст не ставь.' + (vertical ? ' Выше 11, ниже 75 и правее 86 — кнопки соцсети.' : ''),
    'Цвета: ' + sketchColors.join(', ') + ' — берутся из стиля, поэтому рисунок подойдёт клиенту. onaccent — буквы на accent. Свой цвет #RRGGBB — только если без него никак.',
    'Общие поля: at (мс появления), out (мс ухода), enter (' + enters.join(', ') + '), enterMs, rotate, opacity, loop (' + loops.join(', ') + '), sound (' + sounds.join(', ') + '),',
    'to — движение: {"x","y","scale","rotate","opacity","at","ms"}, любые поля можно пропустить.',
    'Элементы:', ...Object.entries(kinds).map(([kind, fields]) => '- ' + kind + ': ' + fields.join(', ')),
    'text: size от 4, крупно 9–16; h — сколько высоты можно занять, длинный текст сам ужмётся; font head или body; plate auto — плашка стиля, accent — маркер или черта; valign top/bottom — к какому краю прижать; strikeAt — в какую мс зачеркнуть (было → стало); plate marker + markMs — маркер проходит по строкам за это время. line: points [[x,y],…], arrow, curve, dashed, рисуется сама.',
    'path: d — контур SVG в поле 100×100, так рисуй предметы: чашку, дом, машину. Займи поле целиком, контурам одного предмета ставь одинаковые x, y, size; главный предмет — size 40–55 при beside и 45–70 на весь экран: поверх видео он мелкий и спорит с лицом. icon.name: ' + Object.keys(icons).join(', ') + '.',
    'Как рисовать хорошо: одна мысль на экран; 3–8 элементов; главное крупно; появление по очереди под слова, шаг 250–600 мс; предмет собирай из 2–5 контуров; 1 звук на вставку.',
    'Рисунок объясняет: из чего, сколько, как устроено, что за чем. Предмет с подписью, которая его называет, — значок, а не рисунок. Встал — замри: loop не нужен. Не повторяй надписью то, что уже в субтитре.',
    'Пример — рисунок, который объясняет (из чего капучино):',
    JSON.stringify({ name: 'Капучино в разрезе', background: 'paper', place: 'beside', elements: vertical ? cup(30, 25.5, 40, 71, 36) : cup(15, 47, 44, 37.5, 17) })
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
