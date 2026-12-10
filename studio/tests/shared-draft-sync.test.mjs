import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { syncSharedDraft } from '../apps/desktop/draft-sync.mjs'

const projectId = randomUUID()
const sourceAssetId = randomUUID()
const card = {
  schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId: 'a'.repeat(40),
  compositionId: 'studio-demo', sourceAssetId, assets: [
    { id: sourceAssetId, path: 'source.mp4', sha256: 'a'.repeat(64), size: 100 }
  ], cut: { segments: [{ start: 0, end: 9 }] }
}
const origin = 'https://studio.example'
const local = dir => readFile(join(dir, 'studio-revision.json'), 'utf8').then(JSON.parse)

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'shared-draft-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'studio-revision.json'), JSON.stringify(card))
  return { projectId, origin, directory, loadLocal: local }
}

test('a lost save response retries with the same operation ID and generation', async t => {
  const context = await workspace(t)
  const requests = []
  const api = async (_path, init) => {
    requests.push(init.body)
    if (requests.length === 1) throw new Error('fixture lost response')
    return { generation: requests.length === 2 ? 1 : 2 }
  }
  await assert.rejects(syncSharedDraft({ ...context, action: 'push', api }), /fixture lost response/)
  await syncSharedDraft({ ...context, action: 'push', api })
  await syncSharedDraft({ ...context, action: 'push', api })
  assert.deepEqual(requests[1], requests[0])
  assert.equal(requests[2].expectedGeneration, 1)
  assert.notEqual(requests[2].operationId, requests[1].operationId)
})

test('opening the latest shared draft preserves the overwritten map and rejects concurrent local edits', async t => {
  const context = await workspace(t)
  const remote = { ...card, cut: { segments: [{ start: 0, end: 8 }] } }
  const api = async () => ({ draft: { revision: remote, generation: 4, targetDurationMs: 8100 } })
  const draftPath = join(context.directory, 'studio-revision.json')
  const edited = { ...card, cut: { segments: [{ start: 0, end: 7 }] } }
  await assert.rejects(syncSharedDraft({ ...context, action: 'pull', api, confirm: async () => {
    await writeFile(draftPath, JSON.stringify(edited))
    return true
  } }), /Локальный черновик изменился/)
  assert.deepEqual(await local(context.directory), edited)
  assert.equal((await syncSharedDraft({ ...context, action: 'pull', api, confirm: async () => false })).status, 'cancelled')
  assert.equal((await syncSharedDraft({ ...context, action: 'pull', api, confirm: async () => true })).generation, 4)
  assert.deepEqual((await local(context.directory)).cut.segments, remote.cut.segments)
  const backup = (await readdir(context.directory)).find(name => name.startsWith('shared-draft-backup-'))
  assert.deepEqual(JSON.parse(await readFile(join(context.directory, backup), 'utf8')).revision, edited)
})

test('the authenticated endpoint binds the draft to its project and checks the expected generation', async () => {
  const actor = randomUUID()
  const store = { user: async () => ({ id: actor }), rpc: async (name, args) => {
    assert.equal(name, 'studio_shared_draft_save')
    assert.equal(args.actor, actor)
    assert.equal(args.proj, projectId)
    assert.equal(args.expected_generation, 0)
    assert.equal(args.target_ms, 8100)
    return { generation: 1 }
  } }
  const request = (other, headers = { authorization: 'Bearer fixture' }) => new Request(origin + '/api/v1/projects/' + projectId + '/draft', {
    method: 'POST', headers, body: JSON.stringify({ revision: card, operationId: randomUUID(),
      expectedGeneration: 0, targetDurationMs: 8100, ...other })
  })
  assert.equal((await dispatch(request({}, {}), store)).status, 401)
  assert.equal((await dispatch(request({ expectedGeneration: -1 }), store)).status, 400)
  assert.equal((await dispatch(request({ revision: { ...card, projectId: randomUUID() } }), store)).status, 400)
  assert.equal((await dispatch(request({}), store)).status, 200)
})
