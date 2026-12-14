import { diagnosticEnvelope, diagnosticSchemaVersion } from '../contracts/diagnostic-event.mjs'
import { workerAttributes, workerErrorCode } from './worker-fields.mjs'
import { copyRequestAttributes } from './request.mjs'

const platforms = ['win32', 'darwin', 'linux', 'browser']
const stages = ['preparing', 'rendering', 'uploading', 'copying', 'checking', 'syncing', 'starting']
const statuses = [
  'ok', 'failed', 'skipped', 'pending', 'timeout', 'ready', 'offline', 'online',
  'waiting', 'checking', 'changed', 'unavailable', 'queued', 'running', 'succeeded', 'cancelled', 'conflict'
]
const errorCodes = new Set([
  'ABORTED', 'AUTH_REQUIRED', 'CONFLICT', 'ENGINE_MISMATCH', 'FORBIDDEN', 'HASH_MISMATCH',
  'INTERNAL', 'INVALID_INPUT', 'LEASE_EXPIRED', 'MEDIA_CHANGED', 'MEDIA_UNAVAILABLE',
  'NETWORK', 'NOT_FOUND', 'RATE_LIMITED', 'SOURCE_WAITING', 'STORAGE', 'TIMEOUT', 'UNAVAILABLE',
  'HTTP_ERROR', 'LEASE_LOST', 'RENDER_EXIT', 'RENDER_VALIDATION'
])
const operations = new Set([
  'boot', 'request', 'refresh', 'import', 'read', 'write', 'sync', 'probe',
  'claim', 'heartbeat', 'render', 'upload', 'export', 'cleanup'
])
const counts = ['attempt', 'count', 'dropped_count', 'size_bytes', 'source_duration_ms',
  'target_duration_ms', 'timeline_duration_ms', 'exported_duration_ms',
  'bytes', 'duration_ms', 'dropped', 'queue_dropped', 'write_dropped', 'retry_delay_ms']
const semver = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/

function safeAttributes(input, isWorker) {
  const result = {}
  if (!input || typeof input !== 'object') return result
  if (platforms.includes(input.platform)) result.platform = input.platform
  if (stages.includes(input.stage)) result.stage = input.stage
  if (statuses.includes(input.status)) result.status = input.status
  if (['preview', 'final'].includes(input.profile)) result.profile = input.profile
  if (typeof input.app_version === 'string' && semver.test(input.app_version)) result.app_version = input.app_version
  if (Number.isInteger(input.http_status) && input.http_status >= 100 && input.http_status <= 599) {
    result.http_status = input.http_status
  }
  for (const key of counts) {
    if (Number.isSafeInteger(input[key]) && input[key] >= 0) result[key] = input[key]
  }
  copyRequestAttributes(input, result)
  if (isWorker) Object.assign(result, workerAttributes(input))
  return result
}

function safeError(input, isWorker) {
  if (input == null) return undefined
  const code = errorCodes.has(input.code) || (isWorker && workerErrorCode(input.code)) ? input.code : 'UNCLASSIFIED'
  const result = { code }
  if (operations.has(input.operation)) result.operation = input.operation
  if (typeof input.retryable === 'boolean') result.retryable = input.retryable
  return result
}

export function prepareDiagnosticEvent(input) {
  const event = diagnosticEnvelope(input)
  if (!event) return null
  const isWorker = event.component === 'worker'
  const error = safeError(input.error, isWorker)
  if (error) event.error = error
  event.attributes = safeAttributes(input.attributes, isWorker)
  return event
}

// Event names are app constants. Keep raw errors and request content out of diagnostic sinks.
export function createDiagnosticLogger({
  component, deviceId, sessionId, write,
  now = Date.now, randomId = () => globalThis.crypto.randomUUID()
}) {
  let sequence = 0
  return {
    async record(level, event, fields = {}) {
      try {
        const diagnostic = prepareDiagnosticEvent({
          ...fields, schema_version: diagnosticSchemaVersion, event_id: randomId(),
          timestamp: new Date(now()).toISOString(), component, device_id: deviceId,
          session_id: sessionId, level, event, sequence: ++sequence
        })
        if (!diagnostic) return false
        await write(JSON.stringify(diagnostic) + '\n')
        return true
      } catch {
        return false
      }
    }
  }
}
