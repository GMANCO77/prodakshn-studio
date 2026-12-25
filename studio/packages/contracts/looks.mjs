import { refuse } from './errors.mjs'

// Стиль ролика как данные: цвета, шрифты, субтитры, вид плашек и характер движения.
// Новый стиль — это новый набор значений в карте ролика, а не новая версия программы.
// Рисует стиль один модуль — packages/graphics/scene.mjs: и в сборщике, и на экране «Стили и приёмы».

const range = {
  cyrillic: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
}
const web = (slug, weight, style = 'normal') => Object.entries(range).map(([subset, unicodeRange]) =>
  ({ file: 'looks/fonts/' + slug + '-' + subset + '-' + weight + '-' + style + '.woff2', weight: String(weight), style, unicodeRange }))

// glyph — ширина буквы в долях кегля, строчной и заглавной (замер на русских словах): по ней текст ужимается,
// чтобы самое длинное слово не вылезло за край и не разорвалось. space — ширина пробела: у моноширинного она как у буквы,
// и запаса в glyph там нет. small — во сколько раз крупнее ставить мелкий текст: у рукописного строчные совсем низкие.
export const spaceOf = font => fonts[font].space ?? 0.26
// Предлог не висит в конце строки: «у дома», а не «у / дома». Слова делим только по обычному пробелу.
export const tidy = text => String(text).replace(/(^|[\s«(])(\p{L}{1,2}) (?=\S)/gu, '$1$2\u00a0')
export const wordsOf = text => tidy(text).split(/[ \n]+/)
export const slackOf = (font, loose) => fonts[font].space ? 1 : loose
// Кегль не больше того, при котором самое длинное слово помещается в ширину.
export const wordWidth = (word, font, upper) => word.length * fonts[font].glyph[upper || (word.length > 1 && word === word.toUpperCase() && /\p{L}/u.test(word)) ? 1 : 0]
export const fitted = (text, size, maxWidth, font, upper) =>
  Math.min(size, maxWidth / Math.max(0.1, ...wordsOf(text).map(word => wordWidth(word, font, upper))))

// Ещё и по высоте: сколько строк займёт текст при таком кегле. Длинный заголовок становится мельче, а не наезжает на соседей.
export function fittedBox(text, size, maxWidth, maxHeight, font, upper, lineHeight) {
  let result = fitted(text, size, maxWidth, font, upper)
  if (!maxHeight) return result
  const words = wordsOf(text).map(word => wordWidth(word, font, upper) * slackOf(font, 0.94))
  const space = spaceOf(font)
  const linesAt = value => words.reduce(([lines, used], word) => used && (used + word + space) * value > maxWidth ? [lines + 1, word] : [lines, used ? used + word + space : word], [1, 0])[0]
  while (result > size * 0.3 && linesAt(result) * result * lineHeight > maxHeight) result *= 0.96
  return result
}
// Строки текста при таком кегле, поровну: последнее слово не остаётся одно.
export function linesOf(text, size, maxWidth, font, upper) {
  const words = wordsOf(text)
  const wide = words.map(word => wordWidth(word, font, upper) * slackOf(font, 0.94) * size)
  const space = spaceOf(font) * size
  const cut = limit => words.reduce((lines, word, index) => {
    const last = lines.at(-1)
    if (last && last.width + space + wide[index] <= limit) { last.words.push(word); last.width += space + wide[index] } else lines.push({ words: [word], width: wide[index] })
    return lines
  }, [])
  const count = cut(maxWidth).length
  let limit = maxWidth
  while (limit > maxWidth * 0.4 && cut(limit * 0.96).length === count) limit *= 0.96
  return cut(limit).map(line => line.words.join(' '))
}

export const fonts = {
  golos: { family: 'Golos Text', title: 'Golos — ровный современный', glyph: [0.66, 0.8],
    files: [...web('golos-text', 500), ...web('golos-text', 700), ...web('golos-text', 900)] },
  montserrat: { family: 'Montserrat', title: 'Montserrat — широкий, заметный', glyph: [0.75, 0.85],
    files: [{ file: 'fonts/Montserrat.ttf', weight: '100 900' }] },
  oswald: { family: 'Oswald', title: 'Oswald — узкий, плакатный', glyph: [0.53, 0.62],
    files: [{ file: 'styles/vox/fonts/Oswald.ttf', weight: '200 700' }] },
  playfair: { family: 'Playfair Display', title: 'Playfair — журнальный с засечками', glyph: [0.67, 0.85],
    files: [{ file: 'styles/vox/fonts/PlayfairDisplay.ttf', weight: '400 900' },
      { file: 'styles/vox/fonts/PlayfairDisplay-Italic.ttf', weight: '400 900', style: 'italic' }] },
  oldstandard: { family: 'Old Standard TT', title: 'Old Standard — старинный, изящный', glyph: [0.66, 0.84],
    files: [{ file: 'styles/vox/fonts/OldStandard-Regular.ttf', weight: '400' }, { file: 'styles/vox/fonts/OldStandard-Bold.ttf', weight: '700' },
      { file: 'styles/vox/fonts/OldStandard-Italic.ttf', weight: '400', style: 'italic' }] },
  spectral: { family: 'Spectral', title: 'Spectral — книжный, спокойный', glyph: [0.65, 0.84],
    files: [...web('spectral', 400), ...web('spectral', 400, 'italic'), ...web('spectral', 700)] },
  martian: { family: 'Martian Mono', title: 'Martian Mono — технический', glyph: [0.7, 0.7], space: 0.7,
    files: [...web('martian-mono', 400), ...web('martian-mono', 700)] },
  caveat: { family: 'Caveat', title: 'Caveat — от руки', glyph: [0.46, 0.64], small: 1.3,
    files: [{ file: 'styles/vox/fonts/Caveat.ttf', weight: '400 700' }] },
  // Фирменный шрифт клиента: файл лежит в его папке, путь — look.fontFile. Ширину букв берём с запасом.
  own: { family: 'Studio Own', title: 'Свой шрифт клиента', glyph: [0.7, 0.84], files: [] }
}
// У каждого файла своё имя семейства: на одном экране бывают стили разных клиентов.
export const ownFamily = file => 'Own ' + [...String(file)].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) >>> 0, 7).toString(36)
export const usesOwnFont = look => Boolean(look) && [look.fonts.head, look.fonts.body].includes('own')
export const isFontPath = path => typeof path === 'string' && path.length <= 500 && /\.(ttf|otf|woff2)$/i.test(path) &&
  !/[\\\u0000-\u001f]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..')

export const colorTokens = ['accent', 'accent2', 'ink', 'paper', 'text']
export const plates = ['solid', 'pill', 'outline', 'torn', 'marker', 'underline', 'none']
export const textures = ['none', 'paper', 'grain', 'grid', 'dots']
export const motions = ['calm', 'snappy', 'bouncy', 'typed']
const caseNames = ['normal', 'upper']
const captionBacks = ['shadow', 'outline', 'box', 'none']
const captionActives = ['none', 'color', 'box', 'scale', 'underline']
const captionEnters = ['none', 'fade', 'pop', 'rise']

const look = (id, title, use, value) => ({ id, title, use, look: { name: title, ...value } })

export const looks = [
  look('expert', 'Эксперт', 'Врач, юрист, наставник: спокойно, чисто, доверие.', {
    colors: { accent: '#1F5EFF', accent2: '#BFD3FF', ink: '#10203F', paper: '#FFFFFF', text: '#FFFFFF' },
    fonts: { head: 'spectral', body: 'golos' }, headWeight: 700, headCase: 'normal', align: 'left', scale: 1, headItalic: false,
    captions: { font: 'body', size: 6.2, weight: 700, case: 'normal', color: 'text', back: 'shadow', active: 'none', activeColor: 'accent2', enter: 'fade', words: 4 },
    plate: 'solid', radius: 1.6, tilt: 0, texture: 'none', line: 0.7, rough: false, motion: 'calm', frame: 'none' }),
  look('loud', 'Громкий', 'Рилсы про деньги, продажи, блог: крупно, быстро, по слову.', {
    colors: { accent: '#FF5A1F', accent2: '#1B1B1B', ink: '#111111', paper: '#FFFFFF', text: '#FFFFFF' },
    fonts: { head: 'playfair', body: 'golos' }, headWeight: 900, headCase: 'normal', align: 'left', scale: 1.15, headItalic: false,
    captions: { font: 'body', size: 7, weight: 900, case: 'normal', color: 'text', back: 'shadow', active: 'none', activeColor: 'accent', enter: 'none', words: 3 },
    plate: 'solid', radius: 0, tilt: 0, texture: 'none', line: 1.4, rough: false, motion: 'snappy', frame: 'none' }),
  look('journal', 'Журнал', 'История, интервью, личный бренд: дорого и неторопливо.', {
    colors: { accent: '#8C1D2F', accent2: '#D9B8A0', ink: '#241A17', paper: '#F7F7F8', text: '#FFFFFF' },
    fonts: { head: 'playfair', body: 'spectral' }, headWeight: 700, headCase: 'normal', align: 'left', scale: 1.05, headItalic: true,
    captions: { font: 'body', size: 6, weight: 700, case: 'normal', color: 'text', back: 'shadow', active: 'none', activeColor: 'accent2', enter: 'fade', words: 5 },
    plate: 'underline', radius: 0, tilt: 0, texture: 'none', line: 0.35, rough: false, motion: 'calm', frame: 'none' }),
  look('tech', 'Технологии', 'Сервисы, нейросети, разборы экрана: сетка и печатная машинка.', {
    colors: { accent: '#0B8F6B', accent2: '#BFE3D8', ink: '#13212B', paper: '#EDF2F4', text: '#FFFFFF' },
    fonts: { head: 'martian', body: 'martian' }, headWeight: 700, headCase: 'normal', align: 'left', scale: 0.95, headItalic: false,
    captions: { font: 'body', size: 4.8, weight: 700, case: 'normal', color: 'text', back: 'box', active: 'none', activeColor: 'accent', enter: 'none', words: 4 },
    plate: 'outline', radius: 0.5, tilt: 0, texture: 'grid', line: 0.5, rough: false, motion: 'typed', frame: 'none' }),
  look('sketchbook', 'От руки', 'Обучение, дети, объяснение сложного: рисунки маркером.', {
    colors: { accent: '#D6336C', accent2: '#F3BFD1', ink: '#1F2A37', paper: '#FFFFFF', text: '#FFFFFF' },
    fonts: { head: 'caveat', body: 'caveat' }, headWeight: 700, headCase: 'normal', align: 'center', scale: 1.25, headItalic: false,
    captions: { font: 'body', size: 8.6, weight: 700, case: 'normal', color: 'text', back: 'shadow', active: 'none', activeColor: 'accent', enter: 'fade', words: 4 },
    plate: 'marker', radius: 0, tilt: 1.5, texture: 'dots', line: 0.9, rough: true, motion: 'calm', frame: 'none' }),
  look('poster', 'Плакат', 'Спорт, события, мнение: узкие буквы и резкие смены.', {
    colors: { accent: '#E5261F', accent2: '#1A1A1A', ink: '#1A1A1A', paper: '#E3E4E4', text: '#FFFFFF' },
    fonts: { head: 'oswald', body: 'oswald' }, headWeight: 700, headCase: 'upper', align: 'left', scale: 1.4, headItalic: false,
    captions: { font: 'head', size: 8, weight: 700, case: 'upper', color: 'text', back: 'shadow', active: 'none', activeColor: 'accent', enter: 'none', words: 3 },
    plate: 'solid', radius: 0, tilt: 3, texture: 'grain', line: 1.2, rough: false, motion: 'snappy', frame: 'none' }),
  look('soft', 'Мягкий', 'Красота, психология, семья: тёплые цвета и круглые формы.', {
    colors: { accent: '#F2A7B5', accent2: '#8E5B7A', ink: '#4A2B40', paper: '#FFF1F0', text: '#FFFFFF' },
    fonts: { head: 'oldstandard', body: 'golos' }, headWeight: 700, headCase: 'normal', align: 'left', scale: 1.1, headItalic: false,
    captions: { font: 'body', size: 6, weight: 700, case: 'normal', color: 'ink', back: 'box', active: 'none', activeColor: 'accent2', enter: 'rise', words: 4 },
    plate: 'pill', radius: 5, tilt: 0, texture: 'none', line: 0.8, rough: false, motion: 'calm', frame: 'none' }),
  look('cinema', 'Кино', 'Путешествия, атмосфера, рассказ: полосы сверху и снизу, мало графики.', {
    colors: { accent: '#9A5B2E', accent2: '#5F726D', ink: '#1B2220', paper: '#D9DDDC', text: '#F4EBDD' },
    fonts: { head: 'spectral', body: 'spectral' }, headWeight: 400, headCase: 'normal', align: 'left', scale: 0.95, headItalic: true,
    captions: { font: 'body', size: 5.4, weight: 700, case: 'normal', color: 'text', back: 'shadow', active: 'none', activeColor: 'accent', enter: 'fade', words: 6 },
    plate: 'none', radius: 0, tilt: 0, texture: 'grain', line: 0.25, rough: false, motion: 'calm', frame: 'cinema' })
]

// Стиль VOX теми же данными: по нему рисуется новая графика в роликах с прежним стилем VOX.
const voxLook = { name: 'VOX', colors: { accent: '#F5C518', accent2: '#2B2B2B', ink: '#111111', paper: '#EFE6D2', text: '#F5F2EA' },
  fonts: { head: 'playfair', body: 'oswald' }, headWeight: 800, headCase: 'normal', align: 'center', scale: 1, headItalic: true,
  captions: { font: 'body', size: 5.6, weight: 500, case: 'normal', color: 'text', back: 'shadow', active: 'none', activeColor: 'accent', enter: 'fade', words: 4 },
  plate: 'torn', radius: 0, tilt: 3, texture: 'paper', line: 0.8, rough: false, motion: 'snappy', frame: 'none' }

// Каким стилем рисовать графику ролика, если своего look у него нет.
export const lookOf = ({ look, styleId }) => look ?? (styleId === 'vox' ? voxLook : looks[0].look)

export const findLook = id => looks.find(item => item.id === id)

const plain = value => value && typeof value === 'object' && !Array.isArray(value)
function exact(value, where, keys) {
  if (!plain(value)) refuse(where + ': нужен набор полей ' + keys.join(', ') + '.')
  const extra = Object.keys(value).find(key => !keys.includes(key))
  if (extra) refuse(where + ': поля «' + String(extra).slice(0, 40) + '» нет. Есть: ' + keys.join(', ') + '.')
}
function choice(value, where, options) {
  if (!options.includes(value)) refuse(where + ': выбери одно из ' + options.join(', ') + '.')
  return value
}
function amount(value, where, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) refuse(where + ': число от ' + min + ' до ' + max + '.')
  return value
}
function flag(value, where) {
  if (typeof value !== 'boolean') refuse(where + ': true или false.')
  return value
}
function color(value, where) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) refuse(where + ': цвет вида #1F5EFF.')
  return value.toUpperCase()
}

export function lookValue(value) {
  exact(value, 'Стиль', ['name', 'colors', 'fonts', 'headWeight', 'headCase', 'align', 'scale', 'headItalic', 'captions', 'plate', 'radius',
    'tilt', 'texture', 'line', 'rough', 'motion', 'frame', 'fontFile'])
  exact(value.colors, 'Стиль, colors', colorTokens)
  exact(value.fonts, 'Стиль, fonts', ['head', 'body'])
  exact(value.captions, 'Стиль, captions', ['font', 'size', 'weight', 'case', 'color', 'back', 'active', 'activeColor', 'enter', 'words'])
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 60 || /[\u0000-\u001f\\/:*?"<>|]/.test(value.name)) {
    refuse('Стиль, name: название до 60 символов, без знаков \\ / : * ? " < > |.')
  }
  const captions = value.captions
  const own = usesOwnFont(value)
  if (own && !isFontPath(value.fontFile)) refuse('Стиль, fontFile: для шрифта own нужен путь к файлу ttf, otf или woff2 в общей папке.')
  return {
    name: value.name.trim(),
    colors: Object.fromEntries(colorTokens.map(key => [key, color(value.colors[key], 'Стиль, colors.' + key)])),
    fonts: { head: choice(value.fonts.head, 'Стиль, fonts.head', Object.keys(fonts)), body: choice(value.fonts.body, 'Стиль, fonts.body', Object.keys(fonts)) },
    headWeight: amount(value.headWeight, 'Стиль, headWeight', 100, 900),
    headCase: choice(value.headCase, 'Стиль, headCase', caseNames),
    align: choice(value.align, 'Стиль, align', ['center', 'left']),
    scale: amount(value.scale, 'Стиль, scale', 0.7, 1.6),
    headItalic: flag(value.headItalic, 'Стиль, headItalic'),
    captions: {
      font: choice(captions.font, 'Стиль, captions.font', ['head', 'body']),
      size: amount(captions.size, 'Стиль, captions.size', 3.5, 14),
      weight: amount(captions.weight, 'Стиль, captions.weight', 100, 900),
      case: choice(captions.case, 'Стиль, captions.case', caseNames),
      color: choice(captions.color, 'Стиль, captions.color', colorTokens),
      back: choice(captions.back, 'Стиль, captions.back', captionBacks),
      active: choice(captions.active, 'Стиль, captions.active', captionActives),
      activeColor: choice(captions.activeColor, 'Стиль, captions.activeColor', colorTokens),
      enter: choice(captions.enter, 'Стиль, captions.enter', captionEnters),
      words: Number.isInteger(captions.words) ? amount(captions.words, 'Стиль, captions.words', 1, 10) : refuse('Стиль, captions.words: целое число от 1 до 10.')
    },
    plate: choice(value.plate, 'Стиль, plate', plates),
    radius: amount(value.radius, 'Стиль, radius', 0, 8),
    tilt: amount(value.tilt, 'Стиль, tilt', 0, 8),
    texture: choice(value.texture, 'Стиль, texture', textures),
    line: amount(value.line, 'Стиль, line', 0.1, 4),
    rough: flag(value.rough, 'Стиль, rough'),
    motion: choice(value.motion, 'Стиль, motion', motions),
    frame: choice(value.frame, 'Стиль, frame', ['none', 'cinema']),
    ...(own ? { fontFile: value.fontFile } : {})
  }
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
// Доля первого цвета в смеси, #RRGGBB.
export const mix = (a, b, share) => '#' + [1, 3, 5].map(at => Math.round(parseInt(a.slice(at, at + 2), 16) * share +
  parseInt(b.slice(at, at + 2), 16) * (1 - share)).toString(16).padStart(2, '0')).join('')
export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}
// Цвет букв на цветной плашке: из стиля, а если оба не читаются — чёрный или белый.
export function readableOn(background, colors) {
  const own = [colors.ink, colors.paper, colors.text].map(value => [contrast(value, background), value]).sort((a, b) => b[0] - a[0])[0]
  if (own[0] >= 4.5) return own[1]
  return contrast('#FFFFFF', background) >= contrast('#111111', background) ? '#FFFFFF' : '#111111'
}

// Цвет text лежит на видео и на затемнении. Тёмный фирменный цвет там не виден (проба 2026-12-23: зелёный призыв на чёрном).
export const darkOnVideo = value => luminance(value.colors.text) < 0.4

// Что в стиле будет плохо читаться. Не запрет: человек мог так захотеть. Каждое замечание — дважды: нейросети (с названиями полей)
// и человеку в редакторе стиля.
export const lookWarnings = value => remarks(value).map(([forModel]) => forModel)
export const lookRemarks = value => remarks(value).map(([, forPerson]) => forPerson)
function remarks(value) {
  const found = []
  const say = (forModel, forPerson) => found.push([forModel, forPerson])
  if (contrast(value.colors.ink, value.colors.paper) < 4.5) say('буквы (ink) плохо видны на фоне графики (paper)', 'Буквы плохо видны на фоне графики. Сделай их темнее или фон светлее.')
  if (contrast(value.colors.accent, value.colors.paper) < 1.3) say('цвет accent сливается с фоном графики paper: значки и плашки не видны', 'Главный цвет сливается с фоном графики: значков и плашек не видно.')
  if (darkOnVideo(value)) say('цвет text слишком тёмный: им пишут поверх видео, возьми белый или почти белый', 'Буквы поверх видео слишком тёмные. Возьми белый или почти белый.')
  const { captions, colors } = value
  // База/знания/ai-tells.md: приёмы, по которым узнают шаблон.
  if (value.fonts.head === 'montserrat') say('Montserrat в заголовках — шрифт «как у всех»: возьми spectral, playfair, oswald или golos', 'Montserrat в заголовках сейчас у всех. Заметнее будут Playfair, Oswald, Spectral или Golos.')
  if (captions.case === 'upper' && captions.back === 'outline' && captions.active === 'color') say('субтитры как в шаблоне приложений: заглавные, обводка и цветное слово. Убери хотя бы обводку', 'Заглавные, обводка и цветное слово вместе — субтитры как в шаблоне. Убери хотя бы обводку.')
  const [r, g, b] = [1, 3, 5].map(at => parseInt(colors.paper.slice(at, at + 2), 16))
  if (r > 225 && g <= r && g - b >= 5 && r - b < 45) say('кремовый фон — первая примета шаблона от нейросети: если это не цвет клиента, возьми белый, серый или светлый оттенок его цвета',
    'Кремовый фон выдаёт работу нейросети. Если это не цвет клиента, возьми белый, серый или светлый оттенок его цвета.')
  if (luminance(colors.paper) < 0.03 && contrast(colors.accent, colors.paper) > 11) say('кислотный цвет на чёрном выглядит шаблоном: возьми светлый paper или спокойнее accent', 'Кислотный цвет на чёрном выглядит шаблоном. Возьми светлый фон или цвет спокойнее.')
  if (captions.back === 'box') {
    if (contrast(colors[captions.color], captionBox(value)) < 4.5) say('субтитры плохо видны на своей подложке', 'Субтитры плохо видны на своей подложке. Поменяй их цвет.')
  } else if (luminance(colors[captions.color]) < 0.4) say('тёмные субтитры без подложки потеряются на видео: поставь captions.back "box"', 'Тёмные субтитры потеряются на видео. Поставь им подложку «Плашка».')
  return found
}
// Подложка субтитров: светлый текст — на тёмной, тёмный — на светлой.
export function captionBox({ colors, captions }) {
  const own = [colors.paper, colors.ink].map(value => [contrast(value, colors[captions.color]), value]).sort((a, b) => b[0] - a[0])[0]
  return own[1]
}

export const formats = { '9:16': [9, 16], '4:5': [4, 5], '1:1': [1, 1], '16:9': [16, 9] }
export function nearestFormat(width, height) {
  if (!(width > 0) || !(height > 0)) return null
  return Object.entries(formats).map(([id, [w, h]]) => [Math.abs(Math.log(width / height / (w / h))), id]).sort((a, b) => a[0] - b[0])[0][1]
}
