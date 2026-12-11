import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { supabase } from '../apps/web/server/supabase.mjs'

const actor = randomUUID()
const worker = randomUUID()
const projectId = randomUUID()
const now = '2026-12-10T16:37:54.670Z'
const event = {
  schema_version: 1, event_id: randomUUID(), timestamp: now,
  component: 'web', level: 'INFO', event: 'app.started', device_id: randomUUID(), session_id: randomUUID(), sequence: 1
}
const req = (path, body, auth = 'Bearer fixture') => new Request('https://studio.example/api/v1/' + path, {
  method: 'POST', body: JSON.stringify(body), headers: auth ? { authorization: auth } : {}
})

test('authenticates both sender types and sends only sanitized data to the correct actor scope', async () => {
  const store = {
    user: async () => ({ id: actor }), worker: async () => ({ id: worker }),
    rpc: async (name, args) => {
      assert.equal(name, 'studio_diagnostic_ingest')
      assert.equal(args.scope_project, projectId)
      assert.equal(args.events[0].project_id, projectId)
      assert.doesNotMatch(JSON.stringify(args.events), /fixture-secret/)
      if (args.events[0].component === 'worker') assert.deepEqual([args.actor, args.sender_worker], [null, worker])
      else assert.deepEqual([args.actor, args.sender_worker], [actor, null])
      return { stored: 1, duplicates: 0 }
    }
  }
  const browser = { ...event, attributes: { url: 'fixture-secret', count: 1 } }
  const { device_id, ...workerEvent } = event
  const hardware = { ...workerEvent, component: 'worker', event: 'worker.started', error: new Error('fixture-secret') }
  assert.equal((await dispatch(req('diagnostics/events', { projectId, events: [browser] }, null), store)).status, 401)
  assert.equal((await dispatch(req('worker/diagnostics/events', { projectId, events: [hardware] }, null), store)).status, 401)
  assert.equal((await dispatch(req('diagnostics/events', { projectId, events: [hardware] }), store)).status, 400)
  assert.equal((await dispatch(req('worker/diagnostics/events', { projectId, events: [browser] }), store)).status, 400)
  assert.equal((await dispatch(req('diagnostics/events', { projectId, events: [browser] }), store)).status, 202)
  assert.equal((await dispatch(req('worker/diagnostics/events', { projectId, events: [hardware] }), store)).status, 202)
})

test('rejects oversized batches, inconsistent scope and unregistered event names before writing', async () => {
  const store = { user: async () => ({ id: actor }), rpc: () => assert.fail('Unexpected storage call') }
  for (const [events, status] of [
    [Array(51).fill(event), 400],
    [[{ ...event, attributes: { raw: 'x'.repeat(65 * 1024) } }], 413],
    [[{ ...event, project_id: randomUUID() }], 400],
    [[{ ...event, event: 'unknown.fixture' }], 400]
  ]) assert.equal((await dispatch(req('diagnostics/events', { projectId, events }), store)).status, status)
})

test('passes recent event queries to the server with the authenticated actor', async () => {
  const store = {
    user: async () => ({ id: actor }),
    rpc: async (name, args) => {
      assert.equal(name, 'studio_diagnostic_recent')
      assert.deepEqual(args, { actor, scope_project: projectId, row_limit: 7 })
      return [event]
    }
  }
  const response = await dispatch(req('diagnostics/recent', { projectId, limit: 7 }), store)
  assert.deepEqual(await response.json(), { events: [event] })
})

test('maps the database quota to an HTTP 429 without leaking its error payload', async () => {
  const env = { SUPABASE_URL: 'https://supabase.example', SUPABASE_SERVICE_ROLE_KEY: 'fixture', SUPABASE_ANON_KEY: 'fixture' }
  const store = supabase(env, async () => Response.json({ code: 'PT429', message: 'fixture-private' }, { status: 429 }))
  await assert.rejects(store.rpc('studio_diagnostic_ingest', {}), error =>
    error.status === 429 && !error.message.includes('fixture-private'))
})

test('central admission accepts IL-02 and IL-04 events, preserving only safe technical data', async () => {
  const { device_id, ...base } = event
  const source = { result: 'waiting', source_step: 'source_realpath', source_reason: 'SOURCE_NOT_FOUND' }
  const timeline = { duration_source: 'container', calculated_duration_ms: 2000,
    requested_duration_ms: 2001, duration_delta_ms: -1 }
  const process = { process_outcome: 'exit_nonzero', exit_code: 17, emitter_pid: 123, process_index: 4 }
  const entries = [
    ['source.check.resolved', source, 'ENOENT'],
    ['render.timeline.calculated', timeline, undefined],
    ['render.remotion.failed', process, 'RENDER_EXIT']
  ].map(([name, attributes, code]) => ({
    ...base, event_id: randomUUID(), component: 'worker', event: name,
    attributes: { ...attributes, path: '/private/asset.mov', actual_sha256: 'a'.repeat(64), line: 'fixture-secret' },
    error: code ? { code, message: 'fixture-secret' } : null
  }))
  const store = { worker: async () => ({ id: worker }), rpc: async (_name, { events }) => {
    assert.deepEqual(events.map(entry => entry.attributes), [source, timeline, process])
    assert.deepEqual(events.map(entry => entry.error?.code), ['ENOENT', undefined, 'RENDER_EXIT'])
    assert.doesNotMatch(JSON.stringify(events), /fixture-secret|private|sha256/)
    return { stored: events.length }
  } }
  assert.equal((await dispatch(req('worker/diagnostics/events', { events: entries }), store)).status, 202)
})
