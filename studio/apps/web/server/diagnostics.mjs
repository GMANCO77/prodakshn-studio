import { randomUUID } from 'node:crypto'
import { diagnosticTraceId } from '../../../packages/contracts/diagnostic-event.mjs'
import { createDiagnosticLogger } from '../../../packages/observability/events.mjs'

const traceHeader = 'x-studio-trace-id'
const polling = /^(?:state|diagnostics\/(?:events|recent)|worker\/(?:diagnostics\/events|jobs\/claim|jobs\/[^/]+\/heartbeat))$/

export function withApiDiagnostics(handle, write = line => console.info(line.trimEnd())) {
  const log = createDiagnosticLogger({ component: 'api', deviceId: randomUUID(), sessionId: randomUUID(), write })
  return async request => {
    const started = performance.now()
    const traceId = diagnosticTraceId(request.headers.get(traceHeader)) ?? randomUUID()
    const duration = () => Math.round(performance.now() - started)
    try {
      const response = await handle(request)
      const route = new URL(request.url).pathname.replace(/^\/api\/v1\/|\/$/g, '')
      if (!response.ok || !polling.test(route)) {
        void log.record(response.status >= 500 ? 'ERROR' : response.ok ? 'INFO' : 'WARN', 'request.completed', {
          trace_id: traceId, duration_ms: duration(), attributes: { http_status: response.status }
        })
      }
      const headers = new Headers(response.headers)
      headers.set(traceHeader, traceId)
      return new Response(response.body, { headers, status: response.status, statusText: response.statusText })
    } catch (error) {
      void log.record('ERROR', 'request.failed', {
        trace_id: traceId, duration_ms: duration(), error: { code: 'INTERNAL', operation: 'request' }
      })
      throw error
    }
  }
}
