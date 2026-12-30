import { WorkshopError } from './workshop.mjs'

const operations = new Map([
  ['workshop-video', ['video', 'probe', 'Не удалось прочитать MP4. Проверь, что файл доступен локально.']],
  ['workshop-open', ['open', 'read', 'Не удалось открыть пакет. Проверь report.json и папку frames.']],
  ['workshop-ai-package', ['package', 'write', 'Не удалось сохранить пакет для ИИ. Проверь доступ к папке.']],
  ['workshop-answer', ['import', 'import', 'Не удалось прочитать ответ ИИ. Выбери доступный локальный файл.']],
  ['workshop-open-claude', ['terminal', 'boot', 'Не удалось открыть терминал. Проверь запуск claude в терминале.']],
  ['workshop-load-claude-answer', ['terminal_answer', 'import', 'Не удалось прочитать answer.json в папке Claude Code.']],
  ['workshop-claude', ['analysis', 'request', 'Не удалось запустить авторазбор. Проверь Claude Code.']],
  ['workshop-export', ['report', 'export', 'Не удалось сохранить отчёт. Проверь доступ к папке.']],
])

function failure(error, name, fallback) {
  if (error instanceof WorkshopError) return error
  if (error?.code === 'ENOENT') {
    if (name === 'workshop-load-claude-answer') {
      return new WorkshopError('Попроси Claude Code сохранить answer.json и загрузи ответ снова.', 'NOT_FOUND')
    }
    return new WorkshopError(fallback, 'NOT_FOUND')
  }
  if (error?.code === 'EEXIST') return new WorkshopError('Файл уже существует. Выбери другое имя.', 'CONFLICT')
  if (error?.code === 'ENOSPC') return new WorkshopError('Недостаточно места на диске.', 'STORAGE')
  if (['EACCES', 'EPERM'].includes(error?.code)) return new WorkshopError('Нет доступа к файлу или папке. Проверь разрешения.', 'FORBIDDEN')
  return new WorkshopError(fallback, 'INTERNAL')
}

// Only fixed operation names, counters and error codes cross into diagnostics.
export async function workshopOperation(name, task, record, buildId) {
  const operation = operations.get(name)
  if (!operation) return task() // Cancellation is recorded by the operation that was interrupted.
  const [event, action, fallback] = operation
  const started = performance.now()
  function log(level, stage, attributes, error) {
    try {
      record(level, 'workshop.' + event + '.' + stage, {
        duration_ms: Math.round(performance.now() - started),
        attributes: { ...attributes, build_id: buildId }, error,
      })
    } catch { /* diagnostics must not interfere with the result */ }
  }
  try {
    const result = await task()
    const attributes = { status: result === false || result == null ? 'cancelled' : 'ok' }
    if (Array.isArray(result)) attributes.count = result.length
    if (result?.references) attributes.count = result.references.length
    if (result?.frames) {
      attributes.count = result.frames.length
      attributes.source_duration_ms = result.media.durationMs
    }
    log('INFO', 'finished', attributes)
    return result
  } catch (error) {
    const safe = failure(error, name, fallback)
    log('ERROR', 'failed', { status: 'failed' }, { code: safe.code, operation: action })
    throw new Error(safe.message)
  }
}
