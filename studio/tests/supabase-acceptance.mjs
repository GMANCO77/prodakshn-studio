import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { supabase } from '../apps/web/server/supabase.mjs'

const config = JSON.parse(await readFile(process.argv[2], 'utf8'))
const base = new URL(config.API_URL)
assert.ok(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname),
  'Acceptance requires a local Supabase stack')
const service = config.SERVICE_ROLE_KEY
const anonymous = config.ANON_KEY
assert.ok(service && anonymous, 'Local API credentials are missing')
const store = supabase({ SUPABASE_URL: base.origin, SUPABASE_ANON_KEY: anonymous, SUPABASE_SERVICE_ROLE_KEY: service })
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

async function admin(path, body, method = 'POST') {
  const response = await fetch(new URL(path, base), { method, body: JSON.stringify(body),
    headers: { apikey: service, authorization: 'Bearer ' + service, 'content-type': 'application/json' } })
  assert.ok(response.ok, 'Fixture setup failed: ' + path.split('?')[0] + ' HTTP ' + response.status)
  return response.json().catch(() => null)
}

async function api(path, body, token, status = 200) {
  const response = await dispatch(new Request(new URL('/api/v1/' + path, base), {
    method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
    headers: token ? { authorization: 'Bearer ' + token } : {}
  }), store)
  const result = await response.json()
  assert.equal(response.status, status, path + ': ' + (result?.error ?? 'unexpected response'))
  return result
}

async function login(name, workspace) {
  const credentials = { email: name + '-' + randomUUID() + '@example.com', password: randomUUID() }
  const { id } = await admin('/auth/v1/admin/users', { ...credentials, email_confirm: true })
  await admin('/rest/v1/studio_members', { workspace_id: workspace, user_id: id, display_name: name })
  return (await api('login', credentials)).accessToken
}

const workspace = randomUUID()
await admin('/rest/v1/studio_workspaces', { id: workspace, name: 'Isolated preview acceptance' })
const [first, second] = await Promise.all([login('first', workspace), login('second', workspace)])
const workerToken = randomUUID()
const engineReleaseId = 'c'.repeat(40)
await admin('/rest/v1/studio_workers', { workspace_id: workspace, name: 'Fixture worker', token_hash: digest(workerToken) })

async function createPreview(title) {
  const { id: projectId } = await api('projects', { title }, first, 201)
  const route = 'projects/' + projectId
  const sourceAssetId = randomUUID()
  const revision = {
    schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId,
    compositionId: 'studio-demo', sourceAssetId,
    assets: [{ id: sourceAssetId, path: 'fixture.mp4', sha256: 'b'.repeat(64), size: 12 }],
    cut: { segments: [{ start: 0, end: 10 }] }
  }
  const draft = { revision, expectedGeneration: 0, operationId: randomUUID(), targetDurationMs: 8100 }
  assert.equal((await api(route + '/draft', draft, first)).generation, 1)
  await api(route + '/draft', { ...draft, operationId: randomUUID() }, second, 409)
  const read = await api(route + '/draft', undefined, second)
  assert.equal(read.draft.targetDurationMs, 8100)
  assert.equal((await api(route + '/draft', { ...draft, expectedGeneration: 1, operationId: randomUUID() }, second)).generation, 2)
  await api(route + '/revisions', { revision, operationId: randomUUID(), enqueuePreview: true }, first, 201)
  const { job } = await api('worker/jobs/claim', { engineReleaseId }, workerToken)
  const jobPath = 'worker/jobs/' + job.id
  const { key, signed } = await api(jobPath + '/upload', { attemptId: job.attemptId }, workerToken)
  const bytes = Buffer.from('isolated-storage-fixture')
  const put = await fetch(signed, { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: bytes })
  assert.ok(put.ok, 'Signed Storage upload failed: HTTP ' + put.status)
  await api(jobPath + '/complete', { attemptId: job.attemptId, size: bytes.length, durationMs: 10000, sha256: digest(bytes) }, workerToken)
  assert.ok(await store.exists(key, bytes.length))
  return { projectId, route, job, key, size: bytes.length }
}

const deleted = await createPreview('Deleted project')
const kept = await createPreview('Kept project')
const event = {
  schema_version: 1, event_id: randomUUID(), timestamp: new Date().toISOString(), component: 'worker',
  level: 'ERROR', event: 'render.remotion.failed', session_id: randomUUID(), sequence: 1,
  project_id: deleted.projectId, job_id: deleted.job.id, attempt_id: deleted.job.attemptId,
  error: { code: 'RENDER_EXIT', message: 'fixture-private' },
  attributes: { exit_code: 17, process_outcome: 'exit_nonzero' }
}
const body = { projectId: deleted.projectId, events: [event] }
assert.equal((await api('worker/diagnostics/events', body, workerToken, 202)).stored, 1)
assert.equal((await api('worker/diagnostics/events', body, workerToken, 202)).duplicates, 1)
const recent = await api('diagnostics/recent', { projectId: deleted.projectId, limit: 10 }, second)
assert.equal(recent.events[0].attributes.exit_code, 17)
assert.doesNotMatch(JSON.stringify(recent), /fixture-private/)

const { archived_at: archivedAt } = await api(deleted.route + '/trash', {}, first)
const purge = { confirm: true, archivedAt }
assert.equal((await api(deleted.route + '/purge', purge, second)).previewCleanupPending, 1)
assert.equal((await api(deleted.route + '/purge', purge, first)).alreadyDeleted, true)
await api(deleted.route + '/draft', undefined, first, 403)
assert.equal((await api('diagnostics/recent', { limit: 10 }, second)).events.length, 0)
assert.ok(await store.exists(deleted.key, deleted.size))
assert.equal((await api('trash/preview-cleanup', { confirm: true }, first)).status, 'waiting')
await admin('/rest/v1/studio_preview_cleanup?job_id=eq.' + deleted.job.id, { not_before: '2000-01-01T00:00:00Z' }, 'PATCH')
assert.deepEqual(await api('trash/preview-cleanup', { confirm: true }, second), { status: 'empty', pending: 0 })
assert.equal(await store.exists(deleted.key, deleted.size), false)
assert.ok(await store.exists(kept.key, kept.size))
console.log('Passed two-user draft conflict, Worker journal delivery, project purge and signed Storage cleanup.')
