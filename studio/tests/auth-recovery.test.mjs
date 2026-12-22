import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionRequests } from '../packages/ui/session-request.mjs'
import { createSignIn } from '../apps/desktop/session.mjs'
import { supabase } from '../apps/web/server/supabase.mjs'

const initial = { accessToken: 'old', refreshToken: 'first' }
const fresh = { accessToken: 'new', refreshToken: 'second' }
const reply = (status, value = {}) => ({ response: { status, ok: status === 200 }, value })
const env = { SUPABASE_URL: 'https://studio.invalid', SUPABASE_ANON_KEY: 'mock', SUPABASE_SERVICE_ROLE_KEY: 'mock' }

test('Supabase distinguishes unavailable, throttled and rejected sessions', async () => {
  for (const [status, expected] of [[429, 429], [503, 503], [408, 503], [400, 401], [401, 401], [403, 401], [200, 503]]) {
    const store = supabase(env, async () => new Response('{}', { status }))
    for (const operation of ['login', 'refresh', 'user']) {
      await assert.rejects(store[operation]('sample', 'sample'), { status: expected })
    }
  }
})

test('simultaneous and late 401s refresh once, only retry rejected requests', async () => {
  const changes = []
  const client = sessionRequests(initial, next => changes.push(next))
  const slow = Promise.withResolvers()
  let refreshes = 0
  const send = async (path, options) => {
    if (path === 'session/refresh') {
      assert.equal(options.authorization, undefined)
      assert.equal(JSON.parse(options.payload).refreshToken, 'first')
      refreshes++
      return reply(200, fresh)
    }
    if (options.authorization === 'Bearer old') return path === 'slow' ? slow.promise : reply(401)
    assert.equal(options.authorization, 'Bearer new')
    return reply(200, { ok: true })
  }
  const pending = client.http('slow', {}, send)
  await Promise.all(['a', 'b'].map(path => client.http(path, {}, send)))
  slow.resolve(reply(401))
  assert.deepEqual(await pending, { ok: true })
  assert.equal(refreshes, 1)
  assert.deepEqual(changes, [fresh])
})

test('refresh failure keeps the session unless credentials were refused', async () => {
  for (const status of [429, 503, 0, 200, 401]) {
    const changes = []
    const client = sessionRequests(initial, next => changes.push(next))
    await assert.rejects(client.http('list', {}, async path => {
      if (path !== 'session/refresh') return reply(401)
      if (!status) throw new Error('offline')
      return reply(status)
    }))
    assert.deepEqual(changes, status === 401 ? [null] : [])
  }
})

test('network failures and 5xx do not replay POST', async () => {
  const client = sessionRequests(initial, assert.fail)
  let calls = 0
  await assert.rejects(client.http('projects', { method: 'POST' }, async () => {
    calls++
    return reply(503)
  }), { status: 503 })
  assert.equal(calls, 1)
})

test('a previous account cannot resume a refresh or retry a POST under another login', async () => {
  for (const status of [200, 401]) {
    const changes = []
    const client = sessionRequests(initial, next => changes.push(next))
    const gate = Promise.withResolvers()
    const started = Promise.withResolvers()
    let posts = 0
    const request = client.http('projects', { method: 'POST' }, async path => {
      if (path === 'session/refresh') { started.resolve(); return gate.promise }
      posts++
      return reply(401)
    })
    await started.promise
    client.replace(null)
    client.replace(fresh)
    gate.resolve(reply(status, initial))
    await assert.rejects(request, /Сессия изменилась/)
    assert.deepEqual(changes, [null, fresh])
    assert.equal(posts, 1)
  }
})

test('late successful UI responses are discarded on logout', async () => {
  const client = sessionRequests(initial, () => {})
  const pending = client.http('state', {}, async () => reply(200, { projects: [1] }))
  client.replace(null)
  await assert.rejects(pending, /Сессия изменилась/)
})

test('in-flight IPC responses cannot restore or erase CLI access after logout or token rotation', () => {
  const session = createSignIn()
  const old = session.version()
  session.clear()
  session.observe(200, 'Bearer previous', old)
  assert.equal(session.header(), null)
  const sameLogin = session.version()
  session.observe(200, 'Bearer current', sameLogin)
  session.observe(401, 'Bearer previous', sameLogin)
  session.observe(200, 'Bearer previous', sameLogin)
  assert.equal(session.header(), 'Bearer current')
})

test('transient refresh failure recovers on the next poll with the same refresh token', async () => {
  const changes = []
  const client = sessionRequests(initial, next => changes.push(next))
  let attempts = 0
  const send = async (path, { authorization, payload }) => {
    if (path !== 'session/refresh') return reply(authorization === 'Bearer new' ? 200 : 401, { ok: true })
    assert.equal(JSON.parse(payload).refreshToken, 'first')
    return ++attempts === 1 ? reply(503) : reply(200, fresh)
  }
  await assert.rejects(client.http('list', {}, send), { status: 503 })
  assert.deepEqual(await client.http('list', {}, send), { ok: true })
  assert.deepEqual(changes, [fresh])
})
