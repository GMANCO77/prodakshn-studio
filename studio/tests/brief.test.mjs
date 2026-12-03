import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatch } from '../apps/web/server/dispatch.mjs'

const actor = '791ef3fa-e37d-4b22-a206-b645c7560c70'
const projectId = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const url = 'https://studio.example/api/v1/projects/' + projectId + '/brief'
const send = (body, store, headers = { authorization: 'Bearer fixture' }) =>
  dispatch(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }), store)

function fakeStore(calls = []) {
  return {
    user: async () => ({ id: actor }),
    rpc: async (name, payload) => { calls.push({ name, payload }); return { id: payload.proj, brief: payload.new_brief } }
  }
}

test('saving a brief needs a studio sign-in', async () => {
  const response = await send({ brief: 'x' }, fakeStore(), {})
  assert.equal(response.status, 401)
})

test('the brief reaches the database exactly as typed, line breaks included', async () => {
  const calls = []
  const text = 'Субтитры снизу,\nстиль VOX'
  const response = await send({ brief: text }, fakeStore(calls))
  assert.equal(response.status, 200)
  assert.deepEqual(calls, [{ name: 'studio_set_brief', payload: { actor, proj: projectId, new_brief: text } }])
  assert.deepEqual(await response.json(), { id: projectId, brief: text })
})

test('an empty brief is allowed', async () => {
  const calls = []
  const response = await send({ brief: '' }, fakeStore(calls))
  assert.equal(response.status, 200)
  assert.equal(calls[0].payload.new_brief, '')
})

test('a brief longer than 4000 characters or with control characters is refused', async () => {
  const calls = []
  assert.equal((await send({ brief: 'x'.repeat(4001) }, fakeStore(calls))).status, 400)
  assert.equal((await send({ brief: 'a\u0007b' }, fakeStore(calls))).status, 400)
  assert.equal((await send({ brief: 42 }, fakeStore(calls))).status, 400)
  assert.equal((await send({ brief: 'x'.repeat(4000) }, fakeStore(calls))).status, 200)
  assert.equal(calls.length, 1)
})
