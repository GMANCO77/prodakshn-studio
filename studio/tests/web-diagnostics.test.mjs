import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { withApiDiagnostics } from '../apps/web/server/diagnostics.mjs'
import { createBrowserDiagnostics } from '../apps/web/src/diagnostics.mjs'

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
  await assert.rejects(client.request('/api/v1/state'), error => error === failure)
  assert.deepEqual(client.snapshot().map(line => JSON.parse(line).event), ['app.error', 'request.failed'])
  assert.doesNotMatch(client.snapshot().join(''), /fixture-secret/)
})
