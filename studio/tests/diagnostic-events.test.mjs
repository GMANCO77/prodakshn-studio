import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDiagnosticLogger, prepareDiagnosticEvent } from '../packages/observability/events.mjs'

const eventId = '23a36016-386b-4ead-83bb-49903d893a2f'
const deviceId = '986d2aaa-fcb8-4608-8775-06ce8af697d7'
const sessionId = 'e7d69404-b5d2-49bd-a126-3ed4279d00a7'
const jobId = '67b4ce42-010f-4a1d-aab4-e35c572206bb'
const timestamp = '2026-12-10T16:37:54.670311Z'
const fixture = {
  schema_version: 1, event_id: eventId, device_id: deviceId, session_id: sessionId,
  sequence: 1, timestamp, component: 'worker', event: 'source.waiting', level: 'WARN',
  job_id: jobId, engine_release: 'a'.repeat(40), duration_ms: 210
}

test('preserves the shared Worker envelope, including UTC and correlation fields', () => {
  const error = { code: 'SOURCE_WAITING', operation: 'probe', retryable: true }
  const attributes = { platform: 'darwin', stage: 'checking', source_duration_ms: 4200 }
  assert.deepEqual(prepareDiagnosticEvent({ ...fixture, error, attributes }), { ...fixture, error, attributes })
})

test('accepts Worker JSONL when queue context has no device ID', () => {
  const { device_id, ...worker } = fixture
  const trace_id = '421afaf903934f53be3e388824a49169'
  const attributes = { profile: 'preview', bytes: 10240, duration_ms: 1000 }
  const entry = prepareDiagnosticEvent({ ...worker, trace_id, attributes, error: null })
  assert.deepEqual(entry, { ...worker, trace_id, attributes })
  assert.equal(prepareDiagnosticEvent({ ...worker, component: 'desktop' }), null)
})

test('projects into a closed data shape before serializing to the sink', async () => {
  const lines = []
  const logger = createDiagnosticLogger({
    component: 'desktop', deviceId, sessionId, write: line => lines.push(line),
    now: () => Date.parse(timestamp), randomId: () => eventId
  })
  const privateText = 'https://example.test/source?token=private-value'
  const logged = await logger.record('WARN', 'source.failed', {
    schema_version: 99, event_id: jobId, component: 'other',
    authorization: 'Bearer private-token',
    error: Object.assign(new Error(privateText), { code: privateText, operation: 'import' }),
    attributes: { platform: 'win32', href: privateText, status: privateText, count: 2,
      nested: { path: 'C:/private/source.mov' }, toJSON: () => privateText }
  })
  assert.equal(logged, true)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].split('\n').length, 2)
  assert.doesNotMatch(lines[0], /private|authorization|stack|message/)
  assert.deepEqual(JSON.parse(lines[0]), {
    schema_version: 1, event_id: eventId, timestamp: '2026-12-10T16:37:54.670Z', component: 'desktop',
    level: 'WARN', event: 'source.failed', device_id: deviceId, session_id: sessionId, sequence: 1,
    error: { code: 'UNCLASSIFIED', operation: 'import' }, attributes: { platform: 'win32', count: 2 }
  })
})

test('rejects invalid envelopes instead of emitting unbounded or ambiguous metadata', () => {
  for (const change of [
    { schema_version: 2 }, { event: 'client@example.test' }, { timestamp: '2026-02-31T00:00:00Z' },
    { timestamp: '2026-12-10T16:37:54+01:00' }, { sequence: 0 }, { level: 'FATAL' },
    { trace_id: 'raw header' }, { engine_release: 'main' }, { duration_ms: -1 }
  ]) assert.equal(prepareDiagnosticEvent({ ...fixture, ...change }), null)
})

test('failed sinks and invalid events are isolated and sequences remain monotonic', async () => {
  const seen = []
  const checked = createDiagnosticLogger({
    component: 'api', deviceId, sessionId,
    write: async line => {
      const { sequence } = JSON.parse(line)
      seen.push(sequence)
      if (sequence === 1) throw new Error('fixture sink unavailable')
    }
  })
  assert.equal(await checked.record('ERROR', 'request.failed'), false)
  assert.equal(await checked.record('INFO', 'invalid event'), false)
  assert.equal(await checked.record('INFO', 'request.finished'), true)
  assert.deepEqual(seen, [1, 3])
})
