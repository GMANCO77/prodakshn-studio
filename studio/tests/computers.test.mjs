import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { diagnosticBatch } from '../apps/web/server/diagnostic-batch.mjs'
import { supabase } from '../apps/web/server/supabase.mjs'
import { appVersion } from '../packages/contracts/app-version.mjs'
import { createDelivery } from '../packages/observability/delivery.mjs'
import { computerRows } from '../packages/ui/health.mjs'

const now = Date.parse('2026-12-27T13:00:00Z')
const ago = minutes => new Date(now - minutes * 60000).toISOString()
const fresh = 'a'.repeat(40), stale = 'b'.repeat(40)

test('the released version matches the program', async () => {
  const read = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'))
  assert.equal((await read('../apps/desktop/package.json')).version, appVersion)
  assert.equal((await read('../package-lock.json')).packages['apps/desktop'].version, appVersion)
})

test('the program reports itself without being asked and the server accepts it', async () => {
  const sent = []
  const delivery = createDelivery({ send: async (_project, events) => { sent.push(...diagnosticBatch({ events }, 'user').events); return { stored: events.length } } })
  assert.equal(delivery.add({ schema_version: 1, event_id: randomUUID(), session_id: randomUUID(), device_id: randomUUID(), sequence: 1, timestamp: ago(1),
    component: 'desktop', level: 'INFO', event: 'computer.seen', engine_release: fresh, attributes: { platform: 'darwin', app_version: '0.18.1', folder: '/Users/person' } }), true)
  await delivery.flush()
  assert.equal(sent[0].engine_release, fresh)
  assert.deepEqual(sent[0].attributes, { platform: 'darwin', app_version: '0.18.1' })
})

test('the server gives each computer once, only inside the workspace of the person', async () => {
  const workspace = randomUUID(), actor = randomUUID(), mac = randomUUID(), windows = randomUUID()
  const asked = []
  const env = { SUPABASE_URL: 'https://base.example', SUPABASE_SERVICE_ROLE_KEY: 'admin', SUPABASE_ANON_KEY: 'anon' }
  const answers = { studio_members: [{ workspace_id: workspace }],
    studio_diagnostic_events: [
      { device: mac, platform: 'darwin', version: '0.19.2', engine: null, received_at: ago(1) },
      { device: windows, platform: 'win32', version: '0.19.2', engine: fresh, received_at: ago(2) },
      { device: mac, platform: 'darwin', version: '0.18.1', engine: stale, received_at: ago(90) }],
    studio_workers: [{ id: 'w', name: 'Mac редактора', enabled: false, last_seen: ago(9000), engine_release: stale }] }
  const store = supabase(env, async url => {
    asked.push(decodeURIComponent(String(url)))
    if (String(url).includes('/auth/v1/user')) return Response.json({ id: actor })
    return Response.json(answers[/rest\/v1\/(\w+)/.exec(url)[1]])
  })
  const get = authorization => dispatch(new Request('https://studio.example/api/v1/computers', { headers: authorization ? { authorization } : {} }), store)
  assert.equal((await get()).status, 401)
  const body = await (await get('Bearer fixture')).json()
  assert.deepEqual(body, { latestVersion: appVersion,
    programs: [{ id: mac, platform: 'darwin', version: '0.19.2', seenAt: ago(1), builderRelease: stale },
      { id: windows, platform: 'win32', version: '0.19.2', seenAt: ago(2), builderRelease: fresh }],
    builders: [{ id: 'w', name: 'Mac редактора', enabled: false, lastSeen: ago(9000), engineReleaseId: stale }] })
  for (const url of asked.filter(value => /studio_(?:diagnostic_events|workers)/.test(value))) assert.ok(url.includes('workspace_id=in.(' + workspace + ')'), url)
  answers.studio_members = []
  assert.equal((await get('Bearer fixture')).status, 403)
})

test('the screen pairs a program with its builder and says what is old', () => {
  const worker = { id: 'win', name: 'Windows автора', lastSeen: ago(0), engineReleaseId: fresh }
  const known = { latestVersion: '0.19.10',
    programs: [{ id: 'p1', platform: 'darwin', version: '0.19.9', seenAt: ago(150), builderRelease: stale }, { id: 'p2', platform: 'win32', version: '0.19.10', seenAt: ago(3), builderRelease: stale }],
    builders: [{ id: 'mac', name: 'Mac редактора', enabled: false, lastSeen: ago(7000), engineReleaseId: fresh }, { ...worker, enabled: true, lastSeen: ago(30) }] }
  const rows = computerRows({ workers: [worker], known, expected: fresh, now })
  assert.deepEqual(rows.map(row => row.name), ['Mac редактора', 'Windows автора'])
  assert.deepEqual(rows[0].program, { version: '0.19.9', seenAt: ago(150), latest: '0.19.10' })
  assert.deepEqual([rows[0].builder.enabled, rows[0].builder.online, rows[0].builder.fresh], [false, false, false], 'версию выключенного сборщика говорит программа')
  assert.deepEqual([rows[1].program.latest, rows[1].builder.online, rows[1].builder.fresh], [null, true, true], 'сборщик в сети говорит о себе сам')

  // Второй Mac: чей сборщик, неизвестно, поэтому программы отдельно.
  const two = computerRows({ workers: [], known: { ...known, programs: [...known.programs, { ...known.programs[0], id: 'p3' }] }, expected: fresh, now })
  assert.deepEqual(two.map(row => [row.name, Boolean(row.program), Boolean(row.builder)]),
    [['Mac редактора', false, true], ['Windows автора', true, true], ['Mac', true, false], ['Mac', true, false]])
  assert.equal(two[0].builder.fresh, null)

  const before = computerRows({ workers: [worker], known: null, expected: fresh, now })
  assert.deepEqual([before.length, before[0].program, before[0].builder.enabled, before[0].builder.fresh], [1, null, true, true], 'прежний сайт')
})
