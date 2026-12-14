import { diagnosticTraceId } from '../../../packages/contracts/diagnostic-event.mjs'
import { createDiagnosticLogger } from '../../../packages/observability/events.mjs'
import { diagnosticBuildId, networkFailure, requestFields, StudioTransportError, traceHeader } from '../../../packages/observability/request.mjs'

const deviceKey = 'prodakshn-studio-diagnostics-device'
const devicePattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export function createBrowserDiagnostics(browser, { capacity = 100, build } = {}) {
  const randomId = () => browser.crypto.randomUUID()
  const sessionId = randomId()
  let deviceId = randomId()
  try {
    const saved = browser.localStorage.getItem(deviceKey)
    if (typeof saved === 'string' && devicePattern.test(saved)) deviceId = saved
    else browser.localStorage.setItem(deviceKey, deviceId)
  } catch {}
  const lines = []
  let generation = 0
  const log = createDiagnosticLogger({
    component: 'web', deviceId, sessionId, randomId, write: line => {
      lines.push(line)
      if (lines.length > capacity) lines.shift()
    }
  })
  const record = (level, event, fields) => void log.record(level, event, {
    ...fields, attributes: { ...fields.attributes, build_id: diagnosticBuildId(build) }
  })

  browser.addEventListener('error', () => record('ERROR', 'app.error', { error: { code: 'INTERNAL' } }))
  browser.addEventListener('unhandledrejection', () => record('ERROR', 'app.rejection', { error: { code: 'INTERNAL' } }))
  record('INFO', 'app.started', { attributes: { platform: 'browser' } })

  return {
    snapshot: () => lines.slice(),
    clear() {
      generation++
      lines.length = 0
    },
    async request(url, options) {
      const current = generation
      const collect = typeof url !== 'string' || !url.startsWith('/api/v1/diagnostics/')
      const traceId = randomId()
      const method = options?.method ?? 'GET'
      const fields = requestFields(url, method)
      const headers = new Headers(options?.headers)
      headers.set(traceHeader, traceId)
      const started = performance.now()
      try {
        const response = await browser.fetch(url, { ...options, headers })
        if (collect && current === generation && (method === 'POST' || (!response.ok && response.status !== 401))) {
          record(response.ok ? 'INFO' : 'WARN', 'request.completed', {
            ...fields,
            trace_id: diagnosticTraceId(response.headers.get(traceHeader)) ?? traceId,
            duration_ms: Math.round(performance.now() - started),
            attributes: { ...fields.attributes, http_status: response.status }
          })
        }
        return response
      } catch (error) {
        const failure = networkFailure(error, { offline: browser.navigator?.onLine === false })
        if (collect && current === generation) record('WARN', 'request.failed', {
          ...fields,
          trace_id: traceId, duration_ms: Math.round(performance.now() - started),
          error: { code: failure.code, operation: 'request', retryable: method === 'GET' },
          attributes: { ...fields.attributes, network_reason: failure.reason }
        })
        throw new StudioTransportError(traceId)
      }
    }
  }
}
