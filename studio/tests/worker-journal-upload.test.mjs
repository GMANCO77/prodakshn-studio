import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { uploadWorkerJournal } from '../packages/observability/upload-worker-journal.mjs'
import { diagnosticBatch } from '../apps/web/server/diagnostic-batch.mjs'

const origin = 'https://studio.example'
const project_id = randomUUID()
const session_id = randomUUID()
const source_id = randomUUID()
const workerEvent = fields => ({
  schema_version: 1, session_id, event_id: randomUUID(), sequence: 1,
  timestamp: '2026-12-11T09:00:00.000Z', component: 'worker', level: 'WARN', ...fields
})
const jsonl = entries => entries.map(entry => JSON.stringify(entry) + '\n').join('')

test('upload groups Worker events by project, strips private fields and preserves retry IDs', async () => {
  const generic = workerEvent({ event: 'worker.ready' })
  const source = workerEvent({ event: 'source.check.resolved', project_id, source_id,
    error: { code: 'ENOENT', message: 'fixture-secret' },
    attributes: { source_step: 'source_realpath', source_reason: 'SOURCE_NOT_FOUND', path: 'fixture-secret' } })
  const journal = jsonl([generic, source, { ...source, project_id: null }]) + '{unfinished'
  const saved = new Set()
  const batches = []
  const request = async (url, init) => {
    assert.equal(String(url), origin + '/api/v1/worker/diagnostics/events')
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers.authorization, 'Bearer fixture-token')
    assert.doesNotMatch(init.body, /fixture-secret/)
    const batch = diagnosticBatch(JSON.parse(init.body), 'worker')
    batches.push(batch)
    let stored = 0
    for (const entry of batch.events) {
      if (!saved.has(entry.event_id)) stored++
      saved.add(entry.event_id)
    }
    return Response.json({ stored, duplicates: batch.events.length - stored }, { status: 202 })
  }
  const options = { origin, token: 'fixture-token', request }
  assert.deepEqual(await uploadWorkerJournal(journal, options), { stored: 2, duplicates: 0, skipped: 2 })
  assert.deepEqual(await uploadWorkerJournal(journal, options), { stored: 0, duplicates: 2, skipped: 2 })
  assert.deepEqual(batches.map(batch => batch.scope_project), [null, project_id, null, project_id])
  assert.equal(batches[1].events[0].error.code, 'ENOENT')
})

test('transport refuses non-HTTPS origins and stops on a server quota', async () => {
  const journal = jsonl([workerEvent({ event: 'worker.ready' })])
  await assert.rejects(uploadWorkerJournal(journal, {
    origin: 'http://studio.example', token: 'fixture-token', request: () => assert.fail('No request expected')
  }), /HTTPS/)
  await assert.rejects(uploadWorkerJournal(journal, {
    origin, token: 'fixture-token', request: async () => new Response('fixture-secret', { status: 429 })
  }), error => error.message.includes('429') && !error.message.includes('fixture-secret'))
})
