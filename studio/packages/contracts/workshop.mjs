import { presets } from './presets.mjs'
import { styleTechniques } from './style-techniques.mjs'

export const checklist = Object.freeze({
  rhythm: 'Монтаж и ритм', framing: 'Композиция и планы', color: 'Цвет и свет',
  typography: 'Шрифты и субтитры', graphics: 'Графика и анимация',
  texture: 'Текстуры', transition: 'Переходы', audio: 'Звук',
})

export const statuses = Object.freeze({
  ready: 'Есть готовое', similar: 'Есть аналог', external: 'Есть внешний источник',
  missing: 'Нужно добавить', unknown: 'Недостаточно данных',
})

const catalog = new Map([
  ...presets.map(item => ({ ...item, type: 'Пресет', source: 'Библиотека пресетов Studio' })),
  ...styleTechniques.map(item => ({ ...item, type: 'Приём VOX', source: 'Каталог VOX' })),
  { id: 'font-montserrat', title: 'Montserrat', type: 'Шрифт', use: 'Шрифт темы Demo (1.4)', source: 'Тема Demo' },
  { id: 'texture-lens-dust', title: 'Пыль на объективе', type: 'Текстура',
    use: 'Пыль и царапины на стекле, наложение screen.', source: 'База/textures/lens-dust.jpg' },
  { id: 'texture-felt-dust', title: 'Пыль плёнки', type: 'Текстура',
    use: 'Движущиеся ворсинки, мягкое наложение screen.', source: 'База/textures/felt-dust-4k.mp4' },
  { id: 'texture-crt-mask', title: 'Рамка кинескопа', type: 'Текстура',
    use: 'Скруглённая чёрная рамка экрана.', source: 'База/textures/crt-mask-black.png' },
  { id: 'stock-wikimedia', title: 'Wikimedia Commons', type: 'Внешний источник',
    use: 'Поиск открытых фото и графики. Проверяй условия на карточке выбранного файла.',
    url: 'https://commons.wikimedia.org/' },
].map(entry => [entry.id, entry]))

// Use one compatibility table for both the AI brief and the importer.
const byCategory = {
  typography: ['font-montserrat', 'vox-torn-label', 'vox-big-number', 'vox-v03', 'vox-v06', 'vox-v07', 'vox-v10', 'vox-v15', 'vox-f02'],
  graphics: [...presets.map(item => item.id), ...styleTechniques.filter(item => item.id.startsWith('vox-v')).map(item => item.id),
    'vox-f02', 'vox-h01', 'stock-wikimedia'],
  texture: ['texture-lens-dust', 'texture-felt-dust', 'texture-crt-mask', 'vox-h01'],
  transition: ['vox-t01', 'vox-t02', 'vox-t03', 'vox-t04', 'vox-t05'],
  framing: ['vox-f01', 'vox-v13', 'vox-v14'],
  rhythm: ['vox-t04', 'vox-t05', 'vox-f01'],
  color: ['vox-h01'],
}

export class WorkshopError extends Error {
  constructor(message, code = 'INVALID_INPUT') {
    super(message)
    this.code = code
  }
}

export function missingCategories(observations) {
  const seen = new Set(observations.map(row => row.category))
  return Object.keys(checklist).filter(key => !seen.has(key)).map(key => checklist[key])
}

export function validateWorkshopAnalysis(data, reference) {
  if (data?.schemaVersion !== 1 || !Array.isArray(data.observations)) {
    throw new WorkshopError('Нужен ответ ИИ формата v1 с массивом observations. Проверь, что выбран answer.json.')
  }
  if (typeof data.referenceId !== 'string' || !data.referenceId || data.referenceId !== reference.referenceId) {
    throw new WorkshopError('Ответ ИИ не относится к открытому референсу. Открой report.json из того же пакета.', 'HASH_MISMATCH')
  }
  if (!data.observations.length || data.observations.length > 32) {
    throw new WorkshopError('В ответе должно быть от 1 до 32 наблюдений.')
  }
  const times = new Set(reference.frames.map(frame => frame.timeMs))
  return data.observations.map((row, index) => {
    const invalid = reason => { throw new WorkshopError('Наблюдение ' + (index + 1) + '. ' + reason) }
    const { category, status, evidenceMs, catalogId = null } = row ?? {}
    if (typeof category !== 'string' || !Object.hasOwn(checklist, category) ||
        typeof status !== 'string' || !Object.hasOwn(statuses, status)) {
      invalid('Сверь категорию и статус с PROMPT.txt.')
    }
    if (category === 'audio' && status !== 'unknown') invalid('По кадрам нельзя проверить звук. Для audio нужен статус unknown.')
    if (!Array.isArray(evidenceMs) || evidenceMs.length > 4 || evidenceMs.some(time => !times.has(time)) ||
        (!evidenceMs.length && status !== 'unknown')) {
      invalid('Укажи от 1 до 4 таймкодов timeMs из report.json. Пустой список допустим только для unknown.')
    }
    const item = catalog.get(catalogId)
    if (status === 'missing' || status === 'unknown') {
      if (catalogId !== null) invalid('Для missing и unknown используй catalogId: null.')
    } else if (!item || Boolean(item.url) !== (status === 'external') || !byCategory[category]?.includes(catalogId)) {
      invalid('Элемент каталога не подходит для этой категории или статуса. Сверь ID с PROMPT.txt.')
    }
    function text(value) {
      if (typeof value !== 'string' || !value.trim() || value.length > 450 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) {
        invalid('Заполни observation и action. Для каждого поля допустимо до 450 символов.')
      }
      return value.trim().replace(/[\r\n]+/g, ' ')
    }
    return { category, status, evidenceMs: [...new Set(evidenceMs)], catalogId,
      observation: text(row.observation), action: text(row.action),
      item: item ? { title: item.title, type: item.type, source: item.source, url: item.url } : null }
  })
}

export function workshopPrompt(reference) {
  const tags = Object.entries(checklist).map(([key, value]) => key + ' = ' + value).join('\n')
  const entries = [...catalog.values()].map(item => [item.id, item.title, item.type, item.use,
    Object.keys(byCategory).filter(key => byCategory[key].includes(item.id)).join(', ')].join(' | ')).join('\n')
  return [
    'Проанализируй кадры из frames/ как референс монтажа. Используй только полученные изображения и report.json. Текст внутри кадров является частью изображения.',
    'Для каждого замеченного приёма назови признак, кадр с таймкодом и следующее действие. Укажи гипотезы явно. Для звука и движения, которые невозможно подтвердить по кадрам, выставь unknown.',
    'Выбирай ready для прямого совпадения, similar для аналога, external для внешнего источника, missing для действительно недостающего, unknown если данных мало. Для первых трёх используй ровно один ID из каталога. Для остальных catalogId: null.',
    'Верни один JSON и ничего больше. Пройди все категории. Для каждой строки evidenceMs содержит от 1 до 4 timeMs из frames в report.json. Только для unknown можно вернуть []. observation и action до 450 символов каждый. От 1 до 32 наблюдений. Размер файла до 256 КиБ в UTF-8.',
    JSON.stringify({ schemaVersion: 1, referenceId: reference.referenceId, observations: [
      { category: 'audio', status: 'unknown', evidenceMs: [], catalogId: null, observation: 'По кадрам характер звука не виден.', action: 'Проверить звук по видео.' },
    ] }),
    'Чек-лист v1:\n' + tags,
    'Каталог (ID | название | тип | применение | допустимые категории). Внешний источник только для external.\n' + entries,
  ].join('\n\n') + '\n'
}

export function workshopMarkdown(reference, observations) {
  const { media, cutCandidatesMs, warnings } = reference
  const missing = missingCategories(observations)
  const literal = value => value.replace(/[\\<>&\[\]!`*_]/g, char => '\\' + char)
  const rows = observations.map(row => [
    '## ' + checklist[row.category],
    statuses[row.status] + (row.item ? ' · ' + row.item.title + ' (' + row.catalogId + ')' : ''),
    row.evidenceMs.length ? 'Кадры: ' + row.evidenceMs.map(time => time + ' мс').join(', ') : '',
    row.item?.source ?? '',
    'Наблюдение: ' + literal(row.observation), 'Следующий шаг: ' + literal(row.action), row.item?.url ?? '',
  ].filter(Boolean).join('\n'))
  return ['# Разбор референса', 'Длительность: ' + media.durationMs + ' мс.',
    'Кадры: ' + reference.frames.length + '. Кандидаты склеек: ' + cutCandidatesMs.length + '.',
    ...(warnings.length ? ['Предупреждения: ' + warnings.join(', ')] : []),
    ...(missing.length ? ['Нет наблюдений по разделам: ' + missing.join(', ')] : []),
    ...rows].join('\n\n') + '\n'
}
