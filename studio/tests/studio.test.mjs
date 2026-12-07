import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { revision, mediaPath, StudioError } from '../packages/contracts/revision.mjs'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { styleTechniques } from '../packages/contracts/style-techniques.mjs'

const projectId = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const sourceId = '791ef3fa-e37d-4b22-a206-b645c7560c70'
const asset = { id: sourceId, path: 'Исходники/служебный.mp4', sha256: 'd'.repeat(64), size: 120 }
const draft = {
  schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId: 'a'.repeat(40),
  compositionId: 'studio-demo', sourceAssetId: sourceId, assets: [asset],
  cut: { segments: [{ start: 0, end: 2 }] }, captions: [], inserts: [], audioCues: []
}

test('the style library keeps all original VOX entries behind studio sign-in', async () => {
  const url = 'https://studio.example/api/v1/styles/library'
  const store = { user: async () => ({ id: sourceId }) }
  const anonymous = await dispatch(new Request(url), store)
  assert.equal(anonymous.status, 401)
  const response = await dispatch(new Request(url, { headers: { authorization: 'Bearer fixture' } }), store)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { vox, demo } = await response.json()
  const ids = vox.groups.flatMap(group => group.entries.map(entry => entry.id))
  assert.equal(ids.length, 25)
  assert.equal(new Set(ids).size, 25)
  assert.deepEqual(ids, styleTechniques.map(item => item.code))
  assert.equal(vox.demos.length, 7)
  assert.ok(demo.storyboard)
  // У каждого приёма — кадр, собранный движком студии (editor/scripts/studio-demos.mjs) и лежащий на сайте.
  for (const entry of vox.groups.flatMap(group => group.entries)) {
    assert.equal(entry.frame, 'https://studio.example.invalid/techniques/' + entry.id + '.jpg')
    assert.ok(existsSync(new URL('../apps/web/public/techniques/' + entry.id + '.jpg', import.meta.url)), entry.id)
  }
  // Ссылки на правила и код — на основную ветку, а не на старую ветку разработки.
  for (const href of [vox.rules, vox.library, vox.reference, vox.assets, demo.rules, demo.storyboard]) {
    assert.ok(href.startsWith('https://github.com/GMANCO77/prodakshn-studio/blob/main/'), href)
  }
})

test('whole-video styles and image techniques create compatible child revisions', async () => {
  const pending = []
  const store = {
    user: async () => ({ id: sourceId }),
    rpc: async (name, payload) => {
      if (name === 'studio_revision_body') return draft
      assert.equal(name, 'studio_save_revision')
      pending.push(payload)
      return { revisionId: sourceId }
    }
  }
  const styleEngine = 'b'.repeat(40)
  const env = { STUDIO_STYLE_LIBRARY_ENGINE_RELEASE: styleEngine }
  const imageId = '12345678-1234-4934-8234-123456789abc'
  const image = { ...asset, id: imageId, path: 'Изображения/архив.jpg' }
  const apply = (fields, config = env) => dispatch(new Request('https://studio.example/api/v1/projects/' + projectId + '/presets/apply', {
    method: 'POST', headers: { authorization: 'Bearer fixture' },
    body: JSON.stringify({ baseRevisionId: sourceId, operationId: sourceId, ...fields })
  }), store, config)
  assert.equal((await apply({ styleId: 'demo' })).status, 201)
  const technique = { presetId: 'vox-v15', startMs: 0, endMs: 1400, assets: [image],
    parameters: { image: imageId, text: 'Архив', date: '1939' } }
  assert.equal((await apply(technique)).status, 201)
  assert.equal((await apply(technique, { STUDIO_PRESET_ENGINE_RELEASE: 'c'.repeat(40) })).status, 503)
  assert.equal((await apply({ ...technique, parameters: { image: sourceId, text: 'Архив' }, assets: [] })).status, 400)
  assert.equal((await apply({ ...technique, assets: [{ ...image, path: '../local.jpg' }] })).status, 400)
  assert.equal(pending.length, 2)
  assert.equal(pending[0].body.styleId, 'demo')
  assert.equal(pending[0].body.compositionId, draft.compositionId)
  assert.equal(pending[0].body.engineReleaseId, styleEngine)
  assert.deepEqual(pending[1].body.inserts[0].parameters, technique.parameters)
  assert.equal(pending[1].body.assets[1].id, imageId)
  assert.equal(pending[1].body.parentRevisionId, sourceId)
  assert.equal(pending[1].enqueue_preview, true)
})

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

const presetInput = { baseRevisionId: sourceId, operationId: projectId,
  presetId: 'vox-big-number', text: ' 25% ', startMs: 1000, endMs: 2000 }
const presetEnv = { STUDIO_PRESET_ENGINE_RELEASE: 'b'.repeat(40) }
function presetRequest(body = presetInput, authorized = true) {
  return new Request('https://studio.example/api/v1/projects/' + projectId + '/presets/apply', {
    method: 'POST', headers: authorized ? { authorization: 'Bearer test' } : {}, body: JSON.stringify(body)
  })
}

test('applies a preset to an immutable base with a pinned engine and stable retry arguments', async () => {
  const legacyInsert = { text: 'Оригинал', startMs: 100, endMs: 500, anchor: 'source', assetId: null }
  const base = { ...draft, inserts: [legacyInsert] }
  const saves = []
  const store = { user: async () => ({ id: sourceId }), rpc: async (name, params) => {
    if (name === 'studio_revision_body') {
      assert.deepEqual(params, { actor: sourceId, rev: sourceId })
      return base
    }
    assert.equal(name, 'studio_save_revision')
    saves.push(params)
    return { revisionId: sourceId, jobId: projectId }
  } }
  const requests = await Promise.all([dispatch(presetRequest(), store, presetEnv), dispatch(presetRequest(), store, presetEnv)])
  for (const response of requests) {
    assert.equal(response.status, 201)
    assert.deepEqual(await response.json(), { revisionId: sourceId, jobId: projectId })
  }
  assert.deepEqual(saves[0], saves[1])
  assert.equal(saves[0].enqueue_preview, true)
  assert.equal(saves[0].op, projectId)
  assert.equal(saves[0].body.parentRevisionId, sourceId)
  assert.equal(saves[0].body.engineReleaseId, presetEnv.STUDIO_PRESET_ENGINE_RELEASE)
  assert.equal(saves[0].body.compositionId, draft.compositionId)
  assert.deepEqual(saves[0].body.inserts, [legacyInsert, {
    text: '25%', startMs: 1000, endMs: 2000, anchor: 'timeline', assetId: null, presetId: 'vox-big-number'
  }])
  assert.deepEqual(base.inserts, [legacyInsert])
})

test('preset requests require access, a released engine and a valid timeline', async () => {
  let base = draft
  const store = { user: async () => ({ id: sourceId }), rpc: async name => {
    assert.equal(name, 'studio_revision_body')
    return base
  } }
  assert.equal((await dispatch(presetRequest(presetInput, false), store, presetEnv)).status, 401)
  assert.equal((await dispatch(presetRequest(), store, {})).status, 503)
  for (const invalid of [
    { presetId: 'unknown' }, { text: ' ' }, { text: 'a'.repeat(201) }, { endMs: 2001 },
    { startMs: 2000 }, { startMs: 0.5 }
  ]) {
    assert.equal((await dispatch(presetRequest({ ...presetInput, ...invalid }), store, presetEnv)).status, 400)
  }
  for (const inaccessible of [null, { ...draft, projectId: sourceId }]) {
    base = inaccessible
    assert.equal((await dispatch(presetRequest(), store, presetEnv)).status, 404)
  }
  const denied = { ...store, rpc: async () => { throw new StudioError(403, 'Нет доступа.') } }
  assert.equal((await dispatch(presetRequest(), denied, presetEnv)).status, 403)
})

test('quick inserts keep a chosen place; techniques and unknown places are rejected', () => {
  const insert = { presetId: 'vox-big-number', text: '25%', startMs: 100, endMs: 1000 }
  for (const placement of ['auto', 'top', 'bottom', 'left', 'right']) {
    assert.equal(revision({ ...draft, inserts: [{ ...insert, placement }] }).inserts[0].placement, placement)
  }
  assert.equal('placement' in revision({ ...draft, inserts: [insert] }).inserts[0], false, 'без выбора — авто, поле не пишется')
  for (const invalid of [{ placement: 'middle' }, { placement: 3 }, { presetId: 'vox-v08', placement: 'top' }, { presetId: undefined, placement: 'top' }]) {
    assert.throws(() => revision({ ...draft, inserts: [{ ...insert, ...invalid }] }))
  }
})

test('applying a quick preset passes the chosen place to the new version', async () => {
  const saves = []
  const store = { user: async () => ({ id: sourceId }), rpc: async (name, params) => {
    if (name === 'studio_revision_body') return draft
    saves.push(params)
    return { revisionId: sourceId, jobId: projectId }
  } }
  assert.equal((await dispatch(presetRequest({ ...presetInput, placement: 'left' }), store, presetEnv)).status, 201)
  assert.equal(saves[0].body.inserts.at(-1).placement, 'left')
  assert.equal((await dispatch(presetRequest({ ...presetInput, operationId: sourceId, placement: 'middle' }), store, presetEnv)).status, 400)
})

test('manually imported insertions preserve known timeline presets and reject unsupported combinations', () => {
  const insert = { presetId: 'vox-torn-label', text: 'Центр города', startMs: 100, endMs: 1000 }
  assert.equal(revision({ ...draft, inserts: [insert] }).inserts[0].presetId, insert.presetId)
  for (const invalid of [{ presetId: 'unknown' }, { assetId: sourceId }, { anchor: 'source' }, { endMs: 2001 }]) {
    assert.throws(() => revision({ ...draft, inserts: [{ ...insert, ...invalid }] }))
  }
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

test('names, archives and restores projects through the authenticated API', async () => {
  const calls = []
  const store = {
    user: async () => ({ id: sourceId }),
    rpc: async (name, params) => {
      assert.equal(name, 'studio_change_project')
      calls.push(params)
      return { id: params.proj, title: params.new_title ?? 'Studio project' }
    }
  }
  const request = (action, title, authenticated = true) => new Request(
    'https://studio.example/api/v1/projects/' + projectId + '/' + action,
    { method: 'POST', headers: authenticated ? { authorization: 'Bearer test' } : {},
      body: title === undefined ? undefined : JSON.stringify({ title }) }
  )
  assert.equal((await dispatch(request('trash', undefined, false), store)).status, 401)
  assert.equal((await dispatch(request('rename', '   '), store)).status, 400)
  for (const [action, title] of [['rename', ' Studio project '], ['trash'], ['restore']]) {
    const response = await dispatch(request(action, title), store)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { id: projectId, title: 'Studio project' })
  }
  assert.deepEqual(calls, [
    { actor: sourceId, proj: projectId, action: 'rename', new_title: 'Studio project' },
    { actor: sourceId, proj: projectId, action: 'trash' },
    { actor: sourceId, proj: projectId, action: 'restore' }
  ])
})
