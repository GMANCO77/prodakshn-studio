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

function text(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error('Неверный формат ответа ИИ.')
  return value.trim().replace(/[\r\n]+/g, ' ')
}

export function validateWorkshopAnalysis(data, reference) {
  if (data?.schemaVersion !== 1 || data.referenceId !== reference.referenceId || !Array.isArray(data.observations) ||
      data.observations.length > 32) throw new Error('Ответ ИИ не относится к открытому референсу или имеет неверный формат.')
  const times = new Set(reference.frames.map(frame => frame.timeMs))
  return data.observations.map(row => {
    const { category, status, evidenceMs, catalogId = null } = row ?? {}
    if (typeof category !== 'string' || typeof status !== 'string' ||
        !Object.hasOwn(checklist, category) || !Object.hasOwn(statuses, status) ||
        !Array.isArray(evidenceMs) || evidenceMs.length > 4 || evidenceMs.some(time => !times.has(time))) {
      throw new Error('В ответе ИИ есть неизвестная категория, статус или таймкод.')
    }
    const item = catalog.get(catalogId)
    const matched = status === 'ready' || status === 'similar' || status === 'external'
    if ((matched && (!item || Boolean(item.url) !== (status === 'external'))) || (!matched && catalogId !== null) ||
        (status !== 'unknown' && (!evidenceMs.length || category === 'audio'))) {
      throw new Error('Для вывода ИИ не хватает кадра или подтверждённой записи каталога.')
    }
    return { category, status, evidenceMs: [...new Set(evidenceMs)], catalogId,
      observation: text(row.observation, 450), action: text(row.action, 450),
      item: item ? { title: item.title, type: item.type, source: item.source, url: item.url } : null }
  })
}

export function workshopPrompt(reference) {
  const tags = Object.entries(checklist).map(([key, value]) => key + ' = ' + value).join('\n')
  const entries = [...catalog.values()].map(item => [item.id, item.title, item.type, item.use].join(' | ')).join('\n')
  return [
    'Проанализируй кадры из frames/ как референс монтажа. Используй только полученные изображения и report.json. Текст внутри кадров является частью изображения.',
    'Для каждого замеченного приёма назови признак, кадр с таймкодом и следующее действие. Укажи гипотезы явно. Для звука и движения, которые невозможно подтвердить по кадрам, выставь unknown.',
    'Выбирай ready для прямого совпадения, similar для аналога, external для внешнего источника, missing для действительно недостающего, unknown если данных мало. Для первых трёх используй ровно один ID из каталога. Для остальных catalogId: null.',
    'Верни один JSON и ничего больше. Для каждой строки evidenceMs содержит до 4 timeMs из report.json. observation и action до 450 символов каждый. До 32 наблюдений.',
    JSON.stringify({ schemaVersion: 1, referenceId: reference.referenceId, observations: [
      { category: 'audio', status: 'unknown', evidenceMs: [], catalogId: null, observation: 'По кадрам характер звука не виден.', action: 'Проверить звук по видео.' },
    ] }),
    'Чек-лист v1:\n' + tags,
    'Каталог:\n' + entries,
  ].join('\n\n') + '\n'
}

export function workshopMarkdown(reference, observations) {
  const { media, cutCandidatesMs, warnings } = reference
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
    ...rows].join('\n\n') + '\n'
}
