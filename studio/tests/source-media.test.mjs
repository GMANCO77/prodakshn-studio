import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { importSource } from '../apps/desktop/import-source.mjs'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { checkSource, verifyPendingSource } from '../apps/worker/source-check.mjs'
import { sourceAsset } from '../packages/contracts/source-media.mjs'

test('imports an outside video to an isolated project path and the Mac checks the copied bytes', async t => {
  const area = await mkdtemp(join(tmpdir(), 'studio-source-'))
  t.after(() => rm(area, { recursive: true, force: true }))
  const root = join(area, 'StudioMedia')
  const mac = join(area, 'Mac')
  await mkdir(root)
  await mkdir(mac)
  const file = join(area, 'Мой ролик.MOV')
  const data = 'video bytes'
  await writeFile(file, data)
  const projectId = randomUUID()
  const progress = []
  const asset = await importSource(root, file, projectId, value => progress.push(value))
  assert.ok(asset.path.startsWith('Проекты/' + projectId + '/Исходники/'))
  assert.ok(asset.path.endsWith('/Мой ролик.MOV'))
  assert.equal(await readFile(file, 'utf8'), data)
  assert.equal(await readFile(join(root, asset.path), 'utf8'), data)
  assert.equal(asset.sha256, createHash('sha256').update(data).digest('hex'))
  assert.deepEqual(progress[0], { phase: 'copying', percent: 0 })
  const repeat = await importSource(root, file, projectId)
  assert.notEqual(repeat.path, asset.path)
  assert.equal(repeat.sha256, asset.sha256)
  const registered = await importSource(root, join(root, asset.path), projectId)
  assert.equal(registered.path, asset.path)
  assert.equal(registered.sha256, asset.sha256)

  assert.equal(await checkSource(mac, asset), 'waiting')
  const macDirectory = asset.path.slice(0, asset.path.lastIndexOf('/'))
  await mkdir(join(mac, macDirectory), { recursive: true })
  const macFile = join(mac, asset.path)
  await writeFile(macFile, data.slice(0, 3))
  assert.equal(await checkSource(mac, asset), 'waiting')
  await writeFile(macFile, data.replace('v', 'x'))
  assert.equal(await checkSource(mac, asset), 'changed')
  await writeFile(macFile, data)
  assert.equal(await checkSource(mac, asset), 'ready')
  assert.equal(await checkSource(join(area, 'no-drive'), asset), 'unavailable')
  const reports = []
  const attemptId = randomUUID()
  await verifyPendingSource(mac, (route, body) => reports.push({ route, ...body }), { projectId, attemptId, asset })
  assert.deepEqual(reports, [{ route: 'source-report', projectId, attemptId, sourceId: asset.id, result: 'ready' }])
})

test('an interrupted copy leaves no published or partial video', async t => {
  const area = await mkdtemp(join(tmpdir(), 'studio-source-'))
  t.after(() => rm(area, { recursive: true, force: true }))
  const root = join(area, 'StudioMedia')
  await mkdir(root)
  const file = join(area, 'clip.mp4')
  await writeFile(file, 'video bytes')
  const projectId = randomUUID()
  await assert.rejects(importSource(root, file, projectId, ({ percent }) => {
    if (percent > 0) throw new Error('copy interrupted')
  }), /copy interrupted/)
  assert.deepEqual(await readdir(join(root, 'Проекты', projectId, 'Исходники')), [])
})

test('the same file can be sent again with names for speech recognition', () => {
  const asset = { id: randomUUID(), path: 'Проекты/Клип.mp4', size: 45, sha256: 'a'.repeat(64) }
  assert.deepEqual(sourceAsset(asset), asset)
  assert.equal(sourceAsset({ ...asset, names: ' Патонг,\nБанг\t Тао; Патонг,, ' }).names, 'Патонг, Банг Тао')
  assert.equal(sourceAsset({ ...asset, names: '' }).names, '')
  assert.throws(() => sourceAsset({ ...asset, names: 'а'.repeat(401) }), /до 400 символов/)
  assert.throws(() => sourceAsset({ ...asset, names: ['Патонг'] }), /текстом/)
})

test('source routes authenticate, reject invalid paths and support older workers', async () => {
  const projectId = randomUUID()
  const actor = randomUUID()
  const worker = randomUUID()
  const attemptId = randomUUID()
  const asset = { id: randomUUID(), path: 'Проекты/Клип.mp4', size: 45, sha256: 'a'.repeat(64) }
  const engineReleaseId = 'a'.repeat(40)
  const rpc = []
  const store = {
    user: async () => ({ id: actor }),
    worker: async () => ({ id: worker }),
    rpc: async (name, payload) => { rpc.push({ name, payload }); return {} }
  }
  function request(route, value, authorized = true) {
    return dispatch(new Request('https://studio.example/api/v1/' + route, {
      method: 'POST', headers: authorized ? { authorization: 'Bearer fixture' } : {}, body: JSON.stringify(value)
    }), store)
  }
  const projectRoute = 'projects/' + projectId + '/source'
  assert.equal((await request(projectRoute, asset, false)).status, 401)
  assert.equal((await request(projectRoute, { ...asset, path: '../clip.mp4' })).status, 400)
  assert.equal((await request(projectRoute, { ...asset, path: 'clip.png' })).status, 400)
  assert.equal((await request(projectRoute, asset)).status, 201)
  assert.equal((await request('worker/jobs/claim', { engineReleaseId })).status, 200)
  assert.equal((await request('worker/jobs/claim', { engineReleaseId, sourceChecks: true })).status, 200)
  assert.equal((await request('worker/jobs/claim', { engineReleaseId, sourceChecks: true, canExport: false })).status, 200)
  assert.equal((await request('worker/jobs/source-report', { projectId, sourceId: asset.id, attemptId, result: 'nope' })).status, 400)
  assert.equal((await request('worker/jobs/source-report', { projectId, sourceId: asset.id, attemptId, result: 'ready' })).status, 200)
  assert.deepEqual(rpc, [
    { name: 'studio_register_source', payload: { actor, proj: projectId, source_id: asset.id, source_asset: asset } },
    { name: 'studio_claim', payload: { worker_id: worker, engine_release: engineReleaseId } },
    { name: 'studio_worker_next', payload: { worker_id: worker, engine_release: engineReleaseId } },
    { name: 'studio_worker_next', payload: { worker_id: worker, engine_release: engineReleaseId, can_export: false } },
    { name: 'studio_report_source', payload: { worker_id: worker, proj: projectId, source_id: asset.id, attempt_id: attemptId, result: 'ready' } }
  ])
})
