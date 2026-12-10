import { diagnosticTraceId } from '../../../packages/contracts/diagnostic-event.mjs'
import { createDiagnosticLogger } from '../../../packages/observability/events.mjs'

const deviceKey = 'prodakshn-studio-diagnostics-device'
const devicePattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const traceHeader = 'x-studio-trace-id'

export function createBrowserDiagnostics(browser, { capacity = 100 } = {}) {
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
  const record = (level, event, fields) => void log.record(level, event, fields)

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
      const headers = new Headers(options?.headers)
      headers.set(traceHeader, traceId)
      const started = performance.now()
      try {
        const response = await browser.fetch(url, { ...options, headers })
        if (collect && current === generation && (!response.ok || options?.method === 'POST')) {
          record(response.ok ? 'INFO' : 'WARN', 'request.completed', {
            trace_id: diagnosticTraceId(response.headers.get(traceHeader)) ?? traceId,
            duration_ms: Math.round(performance.now() - started),
            attributes: { http_status: response.status }
          })
        }
        return response
      } catch (error) {
        if (collect && current === generation) record('WARN', 'request.failed', {
          trace_id: traceId, duration_ms: Math.round(performance.now() - started),
          error: { code: error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK', operation: 'request', retryable: true }
        })
        throw error
      }
    }
  }
}
