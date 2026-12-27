import { StudioError, uuid } from '../../../packages/contracts/revision.mjs'
import { prepareDiagnosticEvent } from '../../../packages/observability/events.mjs'
import { isDiagnosticEventName } from '../../worker/diagnostics/logger.mjs'

const desktop = new Set([
  'app.started', 'app.start_failed', 'computer.seen', 'request.rejected', 'request.completed', 'request.failed', 'command_channel.ready',
  'command_channel.failed', 'source_import.finished', 'source_import.failed', 'source_use.finished',
  'source_use.failed', 'claude.finished', 'claude.failed',
  ...['style_save', 'style_remove', 'style_return', 'client_create', 'client_rules', 'client_files', 'builder_start', 'builder_stop',
    ...['video', 'open', 'package', 'import', 'terminal', 'terminal_answer', 'analysis', 'report'].map(name => 'workshop.' + name)
  ].flatMap(name => [name + '.finished', name + '.failed'])
])
const web = new Set(['app.started', 'app.error', 'app.rejection', 'request.completed', 'request.failed'])

export function diagnosticBatch(body, sender) {
  if (Buffer.byteLength(JSON.stringify(body)) > 64 * 1024) throw new StudioError(413, 'Пакет диагностики слишком большой.')
  if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 50) {
    throw new StudioError(400, 'Ожидается от 1 до 50 событий.')
  }
  const projectId = body.projectId == null ? null : uuid(body.projectId, 'идентификатор проекта')
  const events = body.events.map(input => {
    const event = prepareDiagnosticEvent(input)
    const allowed = event && (sender === 'worker'
      ? event.component === 'worker' && isDiagnosticEventName(event.event)
      : (event.component === 'web' && web.has(event.event)) || (event.component === 'desktop' && desktop.has(event.event)))
    if (!allowed) throw new StudioError(400, 'Неизвестное событие диагностики.')
    if (event.project_id && event.project_id !== projectId) throw new StudioError(400, 'Пакет относится к другому проекту.')
    if (projectId) event.project_id = projectId
    return event
  })
  return { scope_project: projectId, events }
}
