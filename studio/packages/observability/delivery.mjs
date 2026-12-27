import { prepareDiagnosticEvent } from './events.mjs'

// Что уходит в общий журнал само: все ошибки и несколько вех, по которым видно, что беда прошла.
const milestones = new Set(['worker.started', 'worker.ready', 'worker.shutdown.completed', 'job.completed', 'source.speech.completed',
  'source.check.completed', 'source_import.finished', 'source_use.finished', 'claude.finished', 'style_save.finished', 'builder_start.finished', 'computer.seen'])
export const isImportant = event => event.level === 'WARN' || event.level === 'ERROR' || milestones.has(event.event)

const maxBatchEvents = 50
const maxBatchBytes = 60 * 1024
const quietMs = 10 * 60 * 1000 // без связи сборщик пишет одно и то же каждые 10 секунд: в журнал хватит одной записи
const repeats = event => [event.event, event.error?.code, event.attributes.route, event.job_id, event.project_id, event.session_id].join()

// send(projectId | null, events) бросает ошибку; её `status` — ответ сервера. Повтор безопасен: сервер узнаёт событие по номеру.
export function createDelivery({ send, capacity = 200, every = false }) {
  const queue = []
  const seen = new Set()
  const last = new Map()
  let sending

  function add(input) {
    const event = prepareDiagnosticEvent(input)
    if (!event || seen.has(event.event_id) || !(every || isImportant(event))) return false
    seen.add(event.event_id)
    const at = Date.parse(event.timestamp)
    const key = repeats(event)
    if (!every && ['WARN', 'ERROR'].includes(event.level)) {
      if (Math.abs(at - (last.get(key) ?? -Infinity)) < quietMs) return false
      last.set(key, at)
    }
    // Сервер сверяет версию и задание с проектом. Без проекта сверить не с чем, и он вернул бы весь пакет.
    if (!event.project_id) for (const field of ['revision_id', 'job_id', 'source_id', 'attempt_id']) delete event[field]
    else if (!event.job_id && !event.source_id) delete event.attempt_id
    queue.push(event)
    if (queue.length > capacity) queue.shift()
    return true
  }

  function batch(limit) {
    const project = queue[0].project_id
    const events = []
    let bytes = 0
    for (const event of queue) {
      if (event.project_id !== project) continue
      bytes += new TextEncoder().encode(JSON.stringify(event)).length + 1
      if (events.length === limit || (events.length && bytes > maxBatchBytes)) break
      events.push(event)
    }
    return { project: project ?? null, events }
  }

  async function drain() {
    const result = { stored: 0, refused: 0, waiting: 0 }
    let limit = maxBatchEvents
    while (queue.length) {
      const { project, events } = batch(limit)
      try {
        result.stored += (await send(project, events))?.stored ?? 0
        limit = maxBatchEvents
      } catch (error) {
        // Нет связи или сервер занят — ждём следующего раза. Отказ повтором не исправить: ищем незнакомое событие половинами,
        // чтобы из-за него одного не пропали остальные. Чужой или удалённый проект отбрасываем сразу.
        if (!(error?.status >= 400 && error.status < 500) || [401, 408, 429].includes(error.status)) break
        if (error.status === 400 && events.length > 1) { limit = Math.ceil(events.length / 2); continue }
        result.refused += events.length
      }
      for (const event of events) {
        const index = queue.indexOf(event)
        if (index !== -1) queue.splice(index, 1)
      }
    }
    result.waiting = queue.length
    return result
  }
  const flush = () => sending ??= drain().finally(() => { sending = undefined })
  return { add, flush }
}
