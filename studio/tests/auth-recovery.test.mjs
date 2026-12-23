import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionRequests } from '../packages/ui/session-request.mjs'
import { createSignIn, createVault } from '../apps/desktop/session.mjs'
import { supabase } from '../apps/web/server/supabase.mjs'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import site from '../apps/web/api/studio.mjs'

const initial = { accessToken: 'old' }
const fresh = { accessToken: 'new' }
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
      assert.equal(options.payload, '{}', 'the page has no renewal key to send')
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

test('transient refresh failure recovers on the next poll', async () => {
  const changes = []
  const client = sessionRequests(initial, next => changes.push(next))
  let attempts = 0
  const send = async (path, { authorization }) => {
    if (path !== 'session/refresh') return reply(authorization === 'Bearer new' ? 200 : 401, { ok: true })
    return ++attempts === 1 ? reply(503) : reply(200, fresh)
  }
  await assert.rejects(client.http('list', {}, send), { status: 503 })
  assert.deepEqual(await client.http('list', {}, send), { ok: true })
  assert.deepEqual(changes, [fresh])
})

const day = 24 * 60 * 60 * 1000
const jwt = signedInAt => 'h.' + Buffer.from(JSON.stringify({ amr: [{ method: 'password', timestamp: Math.floor(signedInAt / 1000) }] })).toString('base64url') + '.s'
function auth(signedInAt, calls = [], { token = 200, logout = 204, member = [{ user_id: 'u' }] } = {}) {
  return supabase(env, async (url, { body, headers }) => {
    const path = url.replace('https://studio.invalid', '')
    calls.push([path, body && JSON.parse(body), headers.authorization])
    if (path.includes('/token')) return token === 200 ? Response.json({ access_token: jwt(signedInAt), refresh_token: 'next' }) : Response.json({}, { status: token })
    if (path.includes('/logout')) return new Response(null, { status: logout })
    if (path.includes('/user')) return Response.json({ id: 'u' })
    return Response.json(member)
  })
}

test('a sign-in lasts 30 days from the password, renewals do not extend it', async () => {
  const signedInAt = Math.floor((Date.now() - 29 * day) / 1000) * 1000
  const session = await auth(signedInAt).refresh('first')
  assert.deepEqual([session.refreshToken, session.expiresAt], ['next', signedInAt + 30 * day])
  for (const late of [Date.now() - 30 * day - 1000, NaN]) {
    const calls = []
    await assert.rejects(auth(late, calls).refresh('first'), { status: 401 })
    assert.equal(calls.at(-1)[0], '/auth/v1/logout?scope=local', 'an expired sign-in is revoked on the server')
    assert.equal(calls.at(-1)[2], 'Bearer ' + jwt(late))
  }
})

test('signing out revokes only this sign-in; an already dead key is not an error', async () => {
  const calls = []
  await auth(Date.now(), calls).logout('first')
  assert.deepEqual(calls.map(call => call[0]), ['/auth/v1/token?grant_type=refresh_token', '/auth/v1/logout?scope=local'])
  await auth(Date.now(), [], { token: 400 }).logout('first')
  await assert.rejects(auth(Date.now(), [], { token: 503 }).logout('first'), { status: 503 })
  await assert.rejects(auth(Date.now(), [], { logout: 500 }).logout('first'), { status: 503 })
})

function ask(path, body, headers = {}) {
  return new Request('https://studio.invalid/api/v1/' + path, { method: 'POST', body: JSON.stringify(body), headers })
}
const account = { email: 'a@example.com', password: 'p' }

test('the site gets the renewal key only as a cookie scripts cannot read', async () => {
  const signIn = await dispatch(ask('login', { ...account, cookie: true }, { 'sec-fetch-site': 'same-origin' }), auth(Date.now()))
  const set = signIn.headers.get('set-cookie')
  assert.deepEqual(Object.keys(await signIn.json()), ['accessToken'])
  assert.match(set, /^__Secure-studio-session=next; Path=\/api\/v1\/session; Max-Age=\d+; HttpOnly; Secure; SameSite=Strict$/)
  const age = Number(/Max-Age=(\d+)/.exec(set)[1])
  assert.ok(age > 30 * 86400 - 5 && age <= 30 * 86400)

  const calls = []
  const renewed = await dispatch(ask('session/refresh', {}, { cookie: 'x=1; __Secure-studio-session=first' }), auth(Date.now() - 20 * day, calls))
  assert.deepEqual(calls[0][1], { refresh_token: 'first' })
  assert.deepEqual(Object.keys(await renewed.json()), ['accessToken'])
  assert.ok(Number(/Max-Age=(\d+)/.exec(renewed.headers.get('set-cookie'))[1]) <= 10 * 86400)

  const ended = await dispatch(ask('session/end', {}, { cookie: '__Secure-studio-session=first' }), auth(Date.now()))
  assert.equal(ended.status, 200)
  assert.match(ended.headers.get('set-cookie'), /=; .*Max-Age=0;/)
})

test('a refused cookie is erased, a temporary failure keeps it, a foreign page gets nothing', async () => {
  const send = (options, headers = {}) => dispatch(ask('session/refresh', {}, { cookie: '__Secure-studio-session=first', ...headers }), auth(Date.now(), [], options))
  for (const [options, status] of [[{ token: 400 }, 401], [{ member: [] }, 403]]) {
    const refused = await send(options)
    assert.equal(refused.status, status)
    assert.match(refused.headers.get('set-cookie'), /Max-Age=0/)
  }
  const down = await send({ token: 503 })
  assert.deepEqual([down.status, down.headers.get('set-cookie')], [503, null])
  const calls = []
  for (const path of ['session/refresh', 'session/end', 'login']) {
    const foreign = await dispatch(ask(path, { ...account, cookie: true }, { cookie: '__Secure-studio-session=first', 'sec-fetch-site': 'cross-site' }), auth(Date.now(), calls))
    assert.equal(foreign.status, 403)
  }
  assert.equal(calls.length, 0)
  assert.equal((await dispatch(ask('session/refresh', {}), auth(Date.now()))).status, 401)
})

test('programs that send the key themselves keep getting it back, without a cookie', async () => {
  for (const [path, body] of [['login', account], ['session/refresh', { refreshToken: 'first' }]]) {
    const response = await dispatch(ask(path, body), auth(Date.now()))
    assert.equal(response.headers.get('set-cookie'), null)
    assert.equal((await response.json()).refreshToken, 'next')
  }
})

test('the cookie passes through the Vercel address rewrite', async () => {
  const saved = { fetch: globalThis.fetch, info: console.info, env: { ...process.env } }
  Object.assign(process.env, env)
  console.info = () => {}
  globalThis.fetch = async () => Response.json({}, { status: 400 })
  try {
    const response = await site.fetch(new Request('https://studio.invalid/api/studio?studioPath=session/refresh',
      { method: 'POST', body: '{}', headers: { cookie: '__Secure-studio-session=first' } }))
    assert.equal(response.status, 401)
    assert.match(response.headers.get('set-cookie'), /Max-Age=0/)
  } finally {
    globalThis.fetch = saved.fetch
    console.info = saved.info
    for (const name of Object.keys(env)) if (saved.env[name] === undefined) delete process.env[name]; else process.env[name] = saved.env[name]
  }
})

function disk(content) {
  const file = { content, read: async () => { if (file.content == null) throw new Error('ENOENT'); return file.content },
    write: async text => { file.content = text }, remove: async () => { file.content = null } }
  return file
}
const cipher = { available: () => true, encrypt: text => Buffer.from('sealed ' + text).toString('base64'),
  decrypt: text => { const open = Buffer.from(text, 'base64').toString(); if (!open.startsWith('sealed ')) throw new Error('foreign'); return open.slice(7) } }

test('the program keeps the key encrypted between launches and only for its server', async () => {
  const file = disk()
  const first = createVault({ file, cipher })
  assert.equal(await first.token('https://a'), null)
  assert.equal(await first.keep('https://a', 'secret-key', first.version()), true)
  assert.ok(!file.content.includes('secret-key'))
  const next = createVault({ file, cipher })
  assert.equal(await next.token('https://a'), 'secret-key')
  assert.equal(await next.token('https://b'), null)
  assert.deepEqual(await next.forget(), { server: 'https://a', token: 'secret-key' })
  assert.equal(file.content, null)
  assert.equal(await next.token('https://a'), null)
})

test('the program never writes the key in the open and survives a damaged file', async () => {
  const file = disk('{"server":"https://a","token":"' + Buffer.from('other').toString('base64') + '"}')
  const vault = createVault({ file, cipher: { ...cipher, available: () => false } })
  assert.equal(await vault.token('https://a'), null)
  await vault.keep('https://a', 'secret-key', vault.version())
  assert.equal(await vault.token('https://a'), 'secret-key')
  assert.equal(file.content, null)
})

test('a late answer cannot bring a sign-in back after signing out', async () => {
  const file = disk()
  const vault = createVault({ file, cipher })
  await vault.keep('https://a', 'one', vault.version())
  const started = vault.version()
  await vault.forget()
  assert.equal(await vault.keep('https://a', 'two', started), false)
  assert.equal(await vault.token('https://a'), null)
  assert.equal(file.content, null)
  await vault.keep('https://a', 'three', vault.version())
  assert.equal(await vault.forget(started), null)
  assert.equal(await vault.token('https://a'), 'three')
})
