export const diagnosticSchemaVersion = 1
export const diagnosticComponents = Object.freeze(['desktop', 'web', 'api', 'worker'])
export const diagnosticLevels = Object.freeze(['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR'])
export const diagnosticCorrelationFields = Object.freeze([
  'trace_id', 'project_id', 'revision_id', 'job_id', 'attempt_id', 'source_id'
])

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const eventName = /^[a-z][a-z0-9_]{0,23}(?:\.[a-z][a-z0-9_]{0,23}){1,3}$/
const utcTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/
const engineSha = /^[0-9a-f]{40}$/i

function id(value) {
  return typeof value === 'string' && uuid.test(value) ? value.toLowerCase() : undefined
}

export function diagnosticTraceId(value) {
  return id(value) ?? (typeof value === 'string' && /^[0-9a-f]{32}$/i.test(value) ? value.toLowerCase() : undefined)
}

// Copy only the envelope fields. The observability package handles error and attributes.
export function diagnosticEnvelope(input) {
  if (!input || input.schema_version !== diagnosticSchemaVersion) return null
  const eventId = id(input.event_id)
  const deviceId = id(input.device_id)
  const sessionId = id(input.session_id)
  const { timestamp, component, level, event, sequence } = input
  if (!eventId || !sessionId || (!deviceId && (component !== 'worker' || input.device_id != null)) ||
      !Number.isSafeInteger(sequence) || sequence < 1 ||
      !diagnosticComponents.includes(component) || !diagnosticLevels.includes(level) ||
      typeof event !== 'string' || !eventName.test(event) ||
      typeof timestamp !== 'string' || !utcTime.test(timestamp)) return null

  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== timestamp.slice(0, 19)) return null
  const result = {
    schema_version: diagnosticSchemaVersion, event_id: eventId, timestamp,
    component, level, event, ...(deviceId ? { device_id: deviceId } : {}), session_id: sessionId, sequence
  }
  for (const key of diagnosticCorrelationFields) {
    if (input[key] == null) continue
    const value = key === 'trace_id' ? diagnosticTraceId(input[key]) : id(input[key])
    if (!value) return null
    result[key] = value
  }
  if (input.engine_release != null) {
    if (typeof input.engine_release !== 'string' || !engineSha.test(input.engine_release)) return null
    result.engine_release = input.engine_release.toLowerCase()
  }
  if (input.duration_ms != null) {
    if (!Number.isSafeInteger(input.duration_ms) || input.duration_ms < 0) return null
    result.duration_ms = input.duration_ms
  }
  return result
}
