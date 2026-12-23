import { revision, timelineDurationMs } from './revision.mjs'

// Объясняет, что не так с монтажной картой: какой элемент какого раздела не прошёл проверку.
const sections = [['captions', 'Титр'], ['inserts', 'Вставка'], ['audioCues', 'Звук']]
const seconds = ms => (ms / 1000).toFixed(1).replace('.', ',')
const isObject = value => value && typeof value === 'object' && !Array.isArray(value)

function attempt(value) {
  try {
    return { revision: revision(value) }
  } catch (error) {
    return { error: error?.message ?? 'Неизвестная ошибка.' }
  }
}

function hints(message, durationMs) {
  const extra = []
  if (message.includes('вставка с пресетом')) {
    extra.push('у вставок приёмов anchor должен быть timeline, endMs — не больше длительности монтажа, а assetId — null; картинки передаются через parameters')
  }
  if (message.includes('за пределами монтажа')) extra.push('сейчас длительность монтажа ' + seconds(durationMs) + ' с')
  return extra.length ? ' — ' + extra.join('; ') + '.' : ''
}

function describe(item, index, name) {
  const parts = []
  if (isObject(item) && typeof item.presetId === 'string') parts.push(item.presetId)
  if (isObject(item) && Number.isFinite(item.startMs)) {
    parts.push(seconds(item.startMs) + (Number.isFinite(item.endMs) ? '–' + seconds(item.endMs) : '') + ' с')
  }
  return name + ' №' + (index + 1) + (parts.length ? ' (' + parts.join(', ') + ')' : '')
}

export function explainRevision(value) {
  const whole = attempt(value)
  if (whole.revision) {
    const card = whole.revision
    return { ok: true, revision: card, text: 'Карта в порядке. Длительность монтажа ' +
      seconds(timelineDurationMs(card.cut.segments)) + ' с, отрезков ' + card.cut.segments.length +
      ', титров ' + card.captions.length + ', вставок ' + card.inserts.length + ', звуков ' + card.audioCues.length + '. Стиль: ' + (card.look?.name ?? card.styleId ?? 'не выбран') + (card.format ? ', формат ' + card.format : '') + '.' }
  }
  const failed = text => ({ ok: false, text: 'Карта не прошла проверку:\n' + text })
  if (!isObject(value)) return failed('- ' + whole.error)
  const blank = { ...value, captions: [], inserts: [], audioCues: [] }
  const base = attempt(blank)
  if (!base.revision) return failed('- ' + base.error)
  const durationMs = timelineDurationMs(base.revision.cut.segments)
  const problems = []
  for (const [key, name] of sections) {
    const section = value[key]
    if (section === undefined) continue
    const alone = attempt({ ...blank, [key]: section })
    if (alone.revision) continue
    if (!Array.isArray(section)) {
      problems.push('- раздел ' + key + ': ' + alone.error)
      continue
    }
    const before = problems.length
    section.forEach((item, index) => {
      const single = attempt({ ...blank, [key]: [item] })
      if (single.error) problems.push('- ' + describe(item, index, name) + ': ' + single.error + hints(single.error, durationMs))
    })
    if (problems.length === before) problems.push('- раздел ' + key + ': ' + alone.error)
  }
  return failed(problems.length ? problems.join('\n') : '- ' + whole.error)
}
