import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { withApiDiagnostics } from '../apps/web/server/diagnostics.mjs'
import { createBrowserDiagnostics } from '../apps/web/src/diagnostics.mjs'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { supabase } from '../apps/web/server/supabase.mjs'
import { createTransport } from '../apps/worker/transport.mjs'
import { diagnosticTraceId } from '../packages/contracts/diagnostic-event.mjs'
import { StudioTransportError, networkFailure, requestFields } from '../packages/observability/request.mjs'
import { archiveWithReadback } from '../packages/ui/model.mjs'

const origin = 'https://studio.example'
const header = 'x-studio-trace-id'
const trace = '67b4ce42-010f-4a1d-aab4-e35c572206bb'
const sleepTurn = () => new Promise(resolve => setImmediate(resolve))

function mockBrowser(fetch) {
  const browser = new EventTarget()
  browser.fetch = fetch
  browser.crypto = { randomUUID }
  const stored = new Map()
  browser.localStorage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) }
  return browser
}

test('correlates browser and API events without recording the URL, body or headers', async () => {
  const serverLog = []
  const api = withApiDiagnostics(async request => {
    assert.equal(request.headers.get('authorization'), 'Bearer fixture-secret')
    assert.equal(await request.text(), 'fixture-secret')
    return Response.json({ revisionId: 'fixture-raw' }, { status: 201, headers: { 'cache-control': 'no-store' } })
  }, line => serverLog.push(line))
  const browser = mockBrowser((url, options) => api(new Request(origin + url, options)))
  const client = createBrowserDiagnostics(browser)
  const response = await client.request('/api/v1/revisions?fixture-secret', {
    method: 'POST', body: 'fixture-secret', headers: { authorization: 'Bearer fixture-secret' }
  })
  assert.equal(response.status, 201)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { revisionId: 'fixture-raw' })
  const [server] = serverLog.map(JSON.parse)
  const [startup, request] = client.snapshot().map(JSON.parse)
  assert.equal(startup.event, 'app.started')
  assert.equal(server.trace_id, request.trace_id)
  assert.equal(server.trace_id, response.headers.get(header))
  assert.equal(request.attributes.http_status, 201)
  assert.doesNotMatch([...serverLog, ...client.snapshot()].join(''), /fixture|authorization|studio\.example/)
})

test('healthy API polling stays quiet and an error retains its status and trace', async () => {
  const lines = []
  const api = withApiDiagnostics(request => new Response(null, { status: request.headers.has('authorized') ? 200 : 503 }),
    line => lines.push(line))
  const path = origin + '/api/v1/state'
  const healthy = await api(new Request(path, { headers: { authorized: 'true', [header]: 'fixture-secret' } }))
  assert.notEqual(healthy.headers.get(header), 'fixture-secret')
  assert.equal(lines.length, 0)
  assert.equal((await api(new Request(path, { headers: { [header]: trace } }))).status, 503)
  const logged = JSON.parse(lines[0])
  assert.equal(logged.trace_id, trace)
  assert.equal(logged.level, 'ERROR')
})

test('survives an unavailable API log sink and preserves the existing response', async () => {
  const failing = withApiDiagnostics(() => new Response('ok'), async () => { throw new Error('sink down') })
  assert.equal(await (await failing(new Request(origin + '/api/v1/projects'))).text(), 'ok')
  await sleepTurn()
})

test('the browser captures failures and runtime errors in a bounded in-memory journal', async () => {
  const failure = new Error('fixture-secret')
  const browser = mockBrowser(async () => { throw failure })
  const client = createBrowserDiagnostics(browser, { capacity: 2 })
  browser.dispatchEvent(new Event('error'))
  await assert.rejects(client.request('/api/v1/state'), error =>
    error instanceof StudioTransportError && Boolean(diagnosticTraceId(error.traceId)))
  assert.deepEqual(client.snapshot().map(line => JSON.parse(line).event), ['app.error', 'request.failed'])
  assert.doesNotMatch(client.snapshot().join(''), /fixture-secret/)
})

test('classifies Node transport failures and keeps the route stable without logging raw paths', () => {
  assert.deepEqual(networkFailure(new TypeError('fixture-secret', { cause: { code: 'ENOTFOUND' } })),
    { reason: 'dns', code: 'NETWORK' })
  assert.deepEqual(networkFailure({ cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }),
    { reason: 'connect_timeout', code: 'TIMEOUT' })
  assert.deepEqual(networkFailure({ cause: new AggregateError([{ code: 'ECONNRESET' }]) }),
    { reason: 'connection_reset', code: 'NETWORK' })
  assert.equal(networkFailure({ cause: { code: 'UNCHECKED_PROVIDER_MESSAGE' } }).reason, 'unknown')
  assert.deepEqual(requestFields('projects/' + trace + '/trash', 'POST'), {
    project_id: trace, attributes: { route: 'project.trash', method: 'POST' }
  })
  assert.equal(requestFields('/arbitrary/fixture-secret', 'GET').attributes.route, 'unknown')
})

test('correlates the API response, build and Supabase stages for an archive request', async () => {
  const records = []
  const fakeFetch = async url => {
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: trace })
    if (url.includes('/studio_members?')) return Response.json([{ user_id: trace }])
    assert.ok(url.endsWith('/rpc/studio_change_project'))
    return Response.json({ id: trace, archived_at: '2026-12-14T08:00:00Z' })
  }
  const api = withApiDiagnostics((req, observe) => dispatch(req, supabase({
    SUPABASE_URL: 'https://data.example', SUPABASE_ANON_KEY: 'fixture-token', SUPABASE_SERVICE_ROLE_KEY: 'fixture-token'
  }, fakeFetch, observe)), line => records.push(line), 'a'.repeat(40))
  const url = origin + '/api/v1/projects/' + trace + '/trash'
  const response = await api(new Request(url, { method: 'POST', headers: { authorization: 'Bearer fixture-token', [header]: trace } }))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-studio-api-build'), 'a'.repeat(40))
  const events = records.map(JSON.parse)
  assert.deepEqual(events.slice(0, -1).map(event => event.attributes.dependency),
    ['supabase.auth', 'supabase.membership', 'supabase.rpc'])
  assert.ok(events.every(event => event.trace_id === trace && event.project_id === trace && event.attributes.route === 'project.trash'))
  assert.doesNotMatch(records.join(''), /fixture-token|data\.example/)
})

test('uses the same request trace on Worker and API and preserves job and attempt context', async () => {
  const server = []
  const local = []
  const attempt = randomUUID()
  const api = withApiDiagnostics((req, _observe, correlate) => dispatch(req, {
    worker: async () => ({ id: randomUUID() }), rpc: async () => ({ ok: true })
  }, {}, correlate), line => server.push(JSON.parse(line)))
  const transport = createTransport({ origin, token: 'fixture-token' }, {
    emit: (_level, _event, fields) => local.push(fields)
  }, (url, options) => api(new Request(url, options)))
  await transport.request(trace + '/fail', { attemptId: attempt, explanation: 'fixture' },
    { job_id: trace, attempt_id: attempt })
  assert.equal(server[0].trace_id, local[0].context.trace_id)
  assert.equal(server[0].job_id, trace)
  assert.equal(server[0].attempt_id, attempt)
  assert.equal(server[0].attributes.route, 'worker.fail')
})

test('archive reads back a lost reply once and never sends another POST automatically', async () => {
  const item = { id: trace, archived_at: '2026-12-14T08:00:00Z' }
  const failure = new StudioTransportError(trace)
  let posts = 0
  const lost = async () => { posts++; throw failure }
  assert.equal(await archiveWithReadback(lost, async () => ({ trash: [item] }), trace), item)
  assert.equal(posts, 1)
  await assert.rejects(archiveWithReadback(lost, async () => ({ projects: [{ id: trace }] }), trace), /Можно повторить перенос/)
  await assert.rejects(archiveWithReadback(lost, async () => { throw failure }, trace), /проверь корзину/)
  assert.equal(posts, 3)
  await assert.rejects(archiveWithReadback(async () => { throw new Error('HTTP 409') },
    async () => assert.fail('HTTP rejections do not trigger read-back'), trace), /HTTP 409/)
})
