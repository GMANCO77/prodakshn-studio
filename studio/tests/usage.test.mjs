import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { gatewayCredits, planLimits } from '../apps/web/server/gateway.mjs'
import { bytes, dollars, spendingDays, usageTiles } from '../packages/ui/model.mjs'

const actor = randomUUID()
const usageRequest = (headers = {}) => new Request('https://studio.example/api/v1/usage', { headers })
const answer = (value, status = 200) => async () => new Response(JSON.stringify(value), { status })
const nbsp = '\u00a0'

test('asks Vercel for the balance with the pass of the current request', async () => {
  const seen = []
  const observed = []
  const money = await gatewayCredits(usageRequest({ 'x-vercel-oidc-token': 'pass-from-request' }), { VERCEL_OIDC_TOKEN: 'older' },
    async (url, options) => { seen.push([url, options.headers.authorization, options.redirect]); return Response.json({ balance: '13.64', total_used: '11.36' }) },
    event => observed.push(event))
  assert.deepEqual(money, { left: 13.64, spent: 11.36 })
  assert.deepEqual(seen, [['https://ai-gateway.vercel.sh/v1/credits', 'Bearer pass-from-request', 'error']])
  assert.equal(observed.length, 1)
  assert.deepEqual([observed[0].dependency, observed[0].status], ['vercel.ai_gateway', 200])
  assert.doesNotMatch(JSON.stringify(observed), /pass-from-request/)
})

test('says nothing about money rather than something wrong', async () => {
  const pass = { VERCEL_OIDC_TOKEN: 'pass' }
  assert.equal(await gatewayCredits(usageRequest(), {}, () => assert.fail('no pass, no request')), null)
  for (const send of [answer({}, 401), answer({}), answer({ balance: '1' }), answer({ balance: '', total_used: '2' }), answer({ balance: 'x', total_used: '2' }),
    answer({ balance: '1', total_used: '-2' }), async () => new Response('<html>'), async () => { throw new TypeError('fetch failed') }]) {
    assert.equal(await gatewayCredits(usageRequest(), pass, send), null)
  }
  assert.deepEqual(await gatewayCredits(usageRequest(), pass, answer({ balance: '-0.2', total_used: '25.2' })), { left: -0.2, spent: 25.2 })
})

test('gives usage only to a signed-in person and keeps the rest when Vercel is silent', async () => {
  const calls = []
  const store = money => ({
    user: async token => { if (token !== 'fixture') throw Object.assign(new Error('denied'), { status: 401 }); return { id: actor } },
    credits: async () => money,
    rpc: async (name, args) => { calls.push([name, args]); return { databaseBytes: 1, spending: [] } }
  })
  const signedIn = usageRequest({ authorization: 'Bearer fixture' })
  const full = await dispatch(signedIn, store({ left: 5, spent: 20 }))
  assert.equal(full.status, 200)
  assert.deepEqual(await full.json(), { databaseBytes: 1, spending: [], money: { left: 5, spent: 20 }, limits: planLimits })
  const silent = await (await dispatch(signedIn, store(null))).json()
  assert.equal(silent.money, null)
  assert.deepEqual(calls, [['studio_usage', { actor, spent: 20 }], ['studio_usage', { actor, spent: null }]])
  const stranger = await dispatch(usageRequest(), store({ left: 5, spent: 20 }))
  assert.equal(stranger.status, 401)
  assert.equal(calls.length, 2)
})

test('splits a growing total into days', () => {
  const now = new Date(2026, 11, 24, 15)
  const at = (day, hour) => new Date(2026, 11, day, hour).toISOString()
  const days = spendingDays([{ at: at(20, 10), total: 10 }, { at: at(20, 18), total: 10.5 }, { at: at(22, 0), total: 12 }, { at: at(24, 9), total: 12.25 }], 7, now)
  assert.deepEqual(days.map(day => day.date.getDate()), [18, 19, 20, 21, 22, 23, 24])
  assert.deepEqual(days.map(day => day.spent), [null, null, 0.5, 0, 1.5, 0, 0.25])
  assert.deepEqual(spendingDays([], 2, now).map(day => day.spent), [null, null])
  // The number from before the window opens the first day, a credited refund is not a negative day.
  assert.deepEqual(spendingDays([{ at: at(1, 1), total: 3 }, { at: at(23, 1), total: 4 }, { at: at(24, 1), total: 3.5 }], 2, now).map(day => day.spent), [1, 0])
})

test('writes sizes and money the way people read them', () => {
  assert.deepEqual([bytes(28487541), bytes(500 * 1024 ** 2), bytes(1024 ** 3), bytes(1.5 * 1024 ** 3), bytes(0), bytes(1000 * 1024 ** 2)],
    ['27' + nbsp + 'МБ', '500' + nbsp + 'МБ', '1' + nbsp + 'ГБ', '1,5' + nbsp + 'ГБ', '0' + nbsp + 'МБ', '1' + nbsp + 'ГБ'])
  assert.deepEqual([dollars(13.64), dollars(0), dollars(0.004)], ['13,64' + nbsp + '$', '0,00' + nbsp + '$', 'меньше 0,01 $'])
})

test('warns only when something has to be done', () => {
  const value = { money: { left: 13.64, spent: 11.36 }, databaseBytes: 28487541, fileBytes: 56561953, files: 23, connections: 11, maxConnections: 60, limits: planLimits }
  const calm = usageTiles(value)
  assert.deepEqual(calm.map(tile => tile.warning), [null, null, null, null])
  assert.match(calm[2].about, /влезет ещё около 413 превью/)
  const full = usageTiles({ ...value, money: { left: -1, spent: 26 }, databaseBytes: 600 * 1024 ** 2, fileBytes: 1024 ** 3, connections: 55 })
  assert.ok(full.every(tile => tile.warning && tile.share >= 0 && tile.share <= 1))
  assert.doesNotMatch(full[2].about, /влезет/)
  const silent = usageTiles({ ...value, money: null, files: 0, fileBytes: 0 })
  assert.deepEqual([silent[0].value, silent[0].warning], ['—', null])
  assert.doesNotMatch(silent[2].about, /влезет/)
})
