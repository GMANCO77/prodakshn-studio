import assert from 'node:assert/strict'
import { test } from 'node:test'
import { explainRevision } from '../packages/contracts/explain.mjs'

const projectId = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const sourceId = '791ef3fa-e37d-4b22-a206-b645c7560c70'
const draft = {
  schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId: 'a'.repeat(40),
  compositionId: 'studio-demo', sourceAssetId: sourceId,
  assets: [{ id: sourceId, path: 'Исходники/служебный.mp4', sha256: 'd'.repeat(64), size: 120 }],
  cut: { segments: [{ start: 0, end: 2 }] }, captions: [], inserts: [], audioCues: []
}
const insert = (startMs, endMs) => ({ startMs, endMs, text: 'Подпись' })

test('a valid card is summarised in one line', () => {
  const result = explainRevision({ ...draft, captions: [insert(0, 900)], inserts: [insert(100, 900)] })
  assert.equal(result.ok, true)
  assert.ok(result.text.startsWith('Карта в порядке. Длительность монтажа 2,0 с'), result.text)
  assert.match(result.text, /отрезков 1, титров 1, вставок 1, звуков 0\./)
  assert.equal(result.revision.engineReleaseId, 'a'.repeat(40))
})

test('the broken insert is named by number with the current duration', () => {
  const result = explainRevision({ ...draft, inserts: [insert(0, 500), insert(500, 900), insert(1000, 5000)] })
  assert.equal(result.ok, false)
  assert.ok(result.text.startsWith('Карта не прошла проверку:'), result.text)
  assert.match(result.text, /Вставка №3/)
  assert.doesNotMatch(result.text, /Вставка №[12]/)
  assert.match(result.text, /длительность монтажа 2,0 с/)
})

test('a technique insert on the source clock gets the timeline hint', () => {
  const result = explainRevision({ ...draft, inserts: [{ ...insert(0, 1500), presetId: 'vox-v08', anchor: 'source',
    parameters: { place: [37.62, 55.75], text: 'Москва' } }] })
  assert.equal(result.ok, false)
  assert.match(result.text, /Вставка №1 \(vox-v08, 0,0–1,5 с\)/)
  assert.match(result.text, /anchor.*timeline/)
  assert.match(result.text, /parameters/)
})

test('problems in two sections are both reported', () => {
  const result = explainRevision({ ...draft, captions: [insert(0, 9000)], audioCues: [{ assetId: sourceId, startMs: 9000 }] })
  assert.equal(result.ok, false)
  assert.match(result.text, /Титр №1/)
  assert.match(result.text, /Звук №1/)
})

test('garbage input is explained, not thrown', () => {
  const result = explainRevision('не объект')
  assert.equal(result.ok, false)
  assert.ok(result.text.startsWith('Карта не прошла проверку:'))
  assert.equal(explainRevision({ ...draft, inserts: 'много' }).ok, false)
})
