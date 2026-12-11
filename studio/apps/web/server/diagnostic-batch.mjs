import { StudioError, uuid } from '../../../packages/contracts/revision.mjs'
import { prepareDiagnosticEvent } from '../../../packages/observability/events.mjs'

const desktop = new Set([
  'app.started', 'app.start_failed', 'request.rejected', 'request.failed', 'command_channel.ready',
  'command_channel.failed', 'source_import.finished', 'source_import.failed', 'source_use.finished',
  'source_use.failed', 'claude.finished', 'claude.failed'
])
const web = new Set(['app.started', 'app.error', 'app.rejection', 'request.completed', 'request.failed'])
const worker = new Set([
  'worker.started', 'worker.configuration.checked', 'worker.ready', 'worker.shutdown.started',
  'worker.shutdown.completed', 'worker.unhandled_error', 'job.claim.started', 'job.claim.completed',
  'job.claim.failed', 'job.claim.empty', 'job.accepted', 'job.rejected', 'job.lease.lost', 'job.completed',
  'job.failed', 'job.aborted', 'heartbeat.failed', 'heartbeat.recovered', 'heartbeat.lease_rejected',
  'heartbeat.aborted', 'source.check.started', 'source.check.observed', 'source.check.completed',
  'source.check.failed', 'source.check.aborted', 'render.preparing', 'render.process.started',
  'render.process.exited', 'render.process.failed', 'render.process.output', 'render.process.output_truncated',
  'render.completed', 'render.validation.failed', 'artifact.upload.started', 'artifact.upload.completed',
  'artifact.upload.failed', 'artifact.report.completed', 'artifact.report.failed', 'workspace.created',
  'workspace.cleanup.started', 'workspace.cleanup.completed', 'workspace.cleanup.failed',
  'api.request.completed', 'api.request.failed', 'diagnostics.events_dropped'
])

export function diagnosticBatch(body, sender) {
  if (Buffer.byteLength(JSON.stringify(body)) > 64 * 1024) throw new StudioError(413, 'Пакет диагностики слишком большой.')
  if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 50) {
    throw new StudioError(400, 'Ожидается от 1 до 50 событий.')
  }
  const projectId = body.projectId == null ? null : uuid(body.projectId, 'идентификатор проекта')
  const events = body.events.map(input => {
    const event = prepareDiagnosticEvent(input)
    const names = sender === 'worker' ? event?.component === 'worker' && worker :
      event?.component === 'web' ? web : event?.component === 'desktop' && desktop
    if (!names || !names.has(event.event)) throw new StudioError(400, 'Неизвестное событие диагностики.')
    if (event.project_id && event.project_id !== projectId) throw new StudioError(400, 'Пакет относится к другому проекту.')
    if (projectId) event.project_id = projectId
    return event
  })
  return { scope_project: projectId, events }
}
