import { randomUUID } from 'node:crypto'
import { diagnosticTraceId } from '../../../packages/contracts/diagnostic-event.mjs'
import { createDiagnosticLogger } from '../../../packages/observability/events.mjs'
import { buildHeader, diagnosticBuildId, requestFields, traceHeader } from '../../../packages/observability/request.mjs'
const polling = /^(?:state|diagnostics\/(?:events|recent)|worker\/(?:diagnostics\/events|jobs\/claim|jobs\/[^/]+\/heartbeat))$/

export function withApiDiagnostics(handle, write = line => console.info(line.trimEnd()), build = process.env.VERCEL_GIT_COMMIT_SHA) {
  const log = createDiagnosticLogger({ component: 'api', deviceId: randomUUID(), sessionId: randomUUID(), write })
  const buildId = diagnosticBuildId(build)
  return async request => {
    const started = performance.now()
    const traceId = diagnosticTraceId(request.headers.get(traceHeader)) ?? randomUUID()
    const duration = () => Math.round(performance.now() - started)
    const route = new URL(request.url).pathname.replace(/^\/api\/v1\/|\/$/g, '')
    const fields = requestFields(route, request.method)
    const dependencies = []
    const observe = sample => { if (dependencies.length < 12) dependencies.push(sample) }
    const context = {}
    const correlate = next => Object.assign(context, next)
    const record = (level, event, durationMs, attributes, error) => void log.record(level, event, {
      ...fields, ...context, trace_id: traceId, duration_ms: durationMs, error,
      attributes: { ...fields.attributes, ...attributes, build_id: buildId }
    })
    const recordDependencies = () => {
      for (const { durationMs, dependency, status, failure } of dependencies) {
        record(failure || status >= 500 ? 'WARN' : 'DEBUG', 'dependency.completed', durationMs,
          { dependency, http_status: status, network_reason: failure?.reason },
          failure ? { code: failure.code, operation: 'request' } : undefined)
      }
    }
    try {
      const response = await handle(request, observe, correlate)
      if (!response.ok || !polling.test(route)) {
        recordDependencies()
        record(response.status >= 500 ? 'ERROR' : response.ok ? 'INFO' : 'WARN', 'request.completed',
          duration(), { http_status: response.status })
      }
      const headers = new Headers(response.headers)
      headers.set(traceHeader, traceId)
      if (buildId) headers.set(buildHeader, buildId)
      return new Response(response.body, { headers, status: response.status, statusText: response.statusText })
    } catch (error) {
      recordDependencies()
      record('ERROR', 'request.failed', duration(), {}, { code: 'INTERNAL', operation: 'request' })
      throw error
    }
  }
}
