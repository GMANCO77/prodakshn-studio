import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { diagnosticReport, diagnosticJsonl, readDiagnosticLines } from '../packages/observability/report.mjs'
import { createBrowserDiagnostics } from '../apps/web/src/diagnostics.mjs'

const session_id = randomUUID()
const device_id = randomUUID()
const event = {
  schema_version: 1, event_id: randomUUID(), timestamp: '2026-12-10T12:00:00Z',
  component: 'web', level: 'WARN', event: 'request.completed', session_id, device_id, sequence: 1
}

test('diagnostic reports filter and deduplicate accepted events, preserving fractional UTC ordering', () => {
  const newer = { ...event, event_id: randomUUID(), timestamp: '2026-12-10T12:00:00.000001Z', level: 'ERROR' }
  const entries = [event, newer, event, { ...event, timestamp: 'not a time' }]
  assert.deepEqual(diagnosticReport(entries).map(entry => entry.event_id), [newer.event_id, event.event_id])
  assert.deepEqual(diagnosticReport(entries, { component: 'web', level: 'ERROR' }).map(entry => entry.event_id), [newer.event_id])
})

test('export rechecks the data shape and returns JSONL for sharing', () => {
  const jsonl = diagnosticJsonl([{ ...event, attributes: { http_status: 503, url: 'fixture-secret' } }, event])
  assert.doesNotMatch(jsonl, /fixture-secret|url/)
  const lines = readDiagnosticLines([jsonl, '{unfinished'])
  assert.deepEqual(lines, [{ ...event, attributes: { http_status: 503 } }])
})

test('sign-out empties the local journal and drops replies from an earlier session', async () => {
  let resolve
  const browser = new EventTarget()
  browser.crypto = { randomUUID }
  browser.fetch = () => new Promise(done => { resolve = done })
  const logger = createBrowserDiagnostics(browser)
  const earlier = logger.request('/api/v1/projects', { method: 'POST' })
  logger.clear()
  resolve(new Response(null, { status: 201 }))
  await earlier
  const diagnostics = logger.request('/api/v1/diagnostics/events', { method: 'POST' })
  resolve(new Response(null, { status: 202 }))
  await diagnostics
  assert.deepEqual(logger.snapshot(), [])
})
