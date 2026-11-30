import assert from 'node:assert/strict'
import { test } from 'node:test'
import { revision, mediaPath } from '../packages/contracts/revision.mjs'
import { dispatch } from '../apps/web/server/dispatch.mjs'

const projectId = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const sourceId = '791ef3fa-e37d-4b22-a206-b645c7560c70'
const asset = { id: sourceId, path: 'Исходники/служебный.mp4', sha256: 'd'.repeat(64), size: 120 }
const draft = {
  schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId: 'a'.repeat(40),
  compositionId: 'studio-demo', sourceAssetId: sourceId, assets: [asset],
  cut: { segments: [{ start: 0, end: 2 }] }, captions: [], inserts: [], audioCues: []
}

test('preserves Unicode media names and normalizes optional cut data', () => {
  const saved = revision(draft)
  assert.equal(saved.assets[0].path, asset.path)
  assert.equal(saved.cut.words_per_caption, 3)
})

test('rejects path escape, Windows drive and ADS names', () => {
  for (const path of ['../secret', 'D:/secret', 'media\\clip.mp4', 'media/a:b', 'media/CON.txt']) {
    assert.throws(() => mediaPath(path))
  }
})

test('rejects unknown assets, invalid timings and supplied commands', () => {
  assert.throws(() => revision({ ...draft, sourceAssetId: projectId }))
  assert.throws(() => revision({ ...draft, cut: { segments: [{ start: 3, end: 1 }] } }))
  assert.throws(() => revision({ ...draft, command: 'unapproved-action' }))
})

test('saves a revision and its preview request in one database call', async () => {
  const store = {
    user: async () => ({ id: sourceId }),
    rpc: async (name, params) => {
      assert.equal(name, 'studio_save_revision')
      assert.equal(params.actor, sourceId)
      assert.equal(params.body.projectId, projectId)
      assert.equal(params.enqueue_preview, true)
      return { revisionId: sourceId }
    }
  }
  const req = new Request('https://studio.example/api/v1/projects/' + projectId + '/revisions', {
    method: 'POST', headers: { authorization: 'Bearer test' },
    body: JSON.stringify({ revision: draft, operationId: sourceId, enqueuePreview: true })
  })
  assert.equal((await dispatch(req, store)).status, 201)
})

test('worker routes reject anonymous clients and expired attempts cannot be finalized', async () => {
  const url = 'https://studio.example/api/v1/worker/jobs/' + projectId + '/complete'
  assert.equal((await dispatch(new Request(url, { method: 'POST' }), {})).status, 401)
  const store = {
    worker: async () => ({ id: sourceId }),
    rpc: async () => null,
    exists: async () => { throw new Error('expired jobs may not query storage') }
  }
  const request = new Request(url, {
    method: 'POST', headers: { authorization: 'Bearer test' },
    body: JSON.stringify({ attemptId: sourceId, durationMs: 2000, sha256: asset.sha256, size: 120 })
  })
  assert.equal((await dispatch(request, store)).status, 409)
})
