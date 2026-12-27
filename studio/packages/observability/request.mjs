import { diagnosticTraceId } from '../contracts/diagnostic-event.mjs'

export const traceHeader = 'x-studio-trace-id'
export const buildHeader = 'x-studio-api-build'

const id = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const projectRoute = new RegExp('^projects/(' + id + ')/(rename|trash|restore|purge|source|brief|draft|revisions|presets/apply)$')
const revisionRoute = new RegExp('^revisions/(' + id + ')(?:/(render|comments))?$')
const workerRoute = new RegExp('^worker/jobs/(' + id + ')/(heartbeat|upload|complete|fail)$')
const playback = new RegExp('^artifacts/' + id + '/play$')
const fixedRoutes = new Map(Object.entries({
  state: 'studio.state', login: 'session.login', 'session/refresh': 'session.refresh', 'session/end': 'session.end',
  projects: 'project.create', 'trash/preview-cleanup': 'trash.cleanup',
  'diagnostics/recent': 'diagnostics.read', 'diagnostics/events': 'diagnostics.write',
  'worker/diagnostics/events': 'worker.diagnostics', 'worker/jobs/claim': 'worker.claim', 'worker/jobs/cleanup': 'worker.cleanup',
  'worker/jobs/source-report': 'worker.source_report', 'styles/library': 'styles.library', usage: 'studio.usage', computers: 'studio.computers'
}))
const routes = new Set([...fixedRoutes.values(), 'unknown', 'artifact.play', 'revision.read',
  'revision.render', 'revision.comments', 'worker.heartbeat', 'worker.upload', 'worker.complete', 'worker.fail',
  'project.rename', 'project.trash', 'project.restore', 'project.purge', 'project.source', 'project.brief',
  'project.draft', 'project.revisions', 'project.presets.apply'])
const dependencies = new Set(['supabase.auth', 'supabase.membership', 'supabase.worker', 'supabase.rpc', 'supabase.storage', 'supabase.other', 'vercel.ai_gateway'])
const networkCodes = new Map(Object.entries({
  ENOTFOUND: 'dns', EAI_AGAIN: 'dns', EAI_FAIL: 'dns',
  ECONNREFUSED: 'connection_refused', ECONNRESET: 'connection_reset',
  EPIPE: 'connection_reset', UND_ERR_SOCKET: 'connection_reset',
  ENETUNREACH: 'unreachable', EHOSTUNREACH: 'unreachable', ENETDOWN: 'unreachable',
  UND_ERR_CONNECT_TIMEOUT: 'connect_timeout', ETIMEDOUT: 'timeout',
  UND_ERR_HEADERS_TIMEOUT: 'timeout', UND_ERR_BODY_TIMEOUT: 'timeout',
  CERT_HAS_EXPIRED: 'tls', DEPTH_ZERO_SELF_SIGNED_CERT: 'tls',
  SELF_SIGNED_CERT_IN_CHAIN: 'tls', UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'tls',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'tls', ERR_TLS_CERT_ALTNAME_INVALID: 'tls',
  EACCES: 'access_denied', EPERM: 'access_denied'
}))

export function diagnosticBuildId(value) {
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) ? value : undefined
}

export function requestFields(path, method) {
  const route = typeof path === 'string' ? path.replace(/^\/api\/v1\//, '').replace(/\/$/, '') : ''
  const project = projectRoute.exec(route)
  const revision = revisionRoute.exec(route)
  const worker = workerRoute.exec(route)
  const operation = project ? 'project.' + project[2].replace('/', '.') : revision ? 'revision.' + (revision[2] ?? 'read') :
    worker ? 'worker.' + worker[2] : playback.test(route) ? 'artifact.play' : fixedRoutes.get(route) ?? 'unknown'
  return {
    ...(project ? { project_id: project[1] } : revision ? { revision_id: revision[1] } : worker ? { job_id: worker[1] } : {}),
    attributes: { route: operation, method }
  }
}

export function networkFailure(error, { offline = false } = {}) {
  const cause = error?.cause
  const nested = Array.isArray(cause?.errors) ? cause.errors.map(entry => networkCodes.get(entry?.code)).find(Boolean) : undefined
  const reason = (error?.name === 'TimeoutError' ? 'timeout' : undefined) ??
    (error?.name === 'AbortError' ? 'aborted' : undefined) ??
    networkCodes.get(cause?.code) ?? networkCodes.get(error?.code) ??
    nested ??
    (offline ? 'offline' : 'unknown')
  const code = reason === 'timeout' || reason === 'connect_timeout' ? 'TIMEOUT' : reason === 'aborted' ? 'ABORTED' : 'NETWORK'
  return { reason, code }
}

export function copyRequestAttributes(input, result) {
  if (routes.has(input.route)) result.route = input.route
  if (dependencies.has(input.dependency)) result.dependency = input.dependency
  if (['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'].includes(input.method)) result.method = input.method
  if ([...networkCodes.values(), 'offline', 'aborted', 'unknown'].includes(input.network_reason)) {
    result.network_reason = input.network_reason
  }
  const build = diagnosticBuildId(input.build_id)
  if (build) result.build_id = build
}

export class StudioTransportError extends Error {
  constructor(traceId, message = 'Нет связи со Studio. Проверь подключение и попробуй ещё раз.') {
    const trace = diagnosticTraceId(traceId)
    super(trace ? message + ' Код запроса ' + trace + '.' : message)
    this.traceId = trace
  }
}
