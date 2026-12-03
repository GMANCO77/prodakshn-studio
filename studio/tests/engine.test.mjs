import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currentEngine, withCurrentEngine } from '../packages/contracts/engine.mjs'
import { StudioError } from '../packages/contracts/revision.mjs'

const draft = { schemaVersion: 1, engineReleaseId: 'a'.repeat(40), cut: { segments: [{ start: 0, end: 2 }] } }

test('the engine comes from the Mac worker seen most recently', () => {
  assert.equal(currentEngine([
    { engineReleaseId: 'A'.repeat(40), lastSeen: '2026-12-01T10:00:00Z' },
    { engineReleaseId: 'b'.repeat(40), lastSeen: '2026-12-02T10:00:00Z' }
  ]), 'b'.repeat(40))
  assert.equal(currentEngine([
    { engineReleaseId: 'A'.repeat(40), lastSeen: '2026-12-03T10:00:00Z' },
    { engineReleaseId: 'b'.repeat(40), lastSeen: '2026-12-02T10:00:00Z' }
  ]), 'a'.repeat(40))
})

test('no usable worker means no engine', () => {
  assert.equal(currentEngine([]), null)
  assert.equal(currentEngine(undefined), null)
  assert.equal(currentEngine([{ engineReleaseId: 'xyz', lastSeen: '2026-12-02T10:00:00Z' }]), null)
  assert.equal(currentEngine([{ engineReleaseId: 'c'.repeat(40), lastSeen: 'вчера' }]), null)
})

test('a draft is moved to the current engine without touching the original', () => {
  const workers = [{ engineReleaseId: 'c'.repeat(40), lastSeen: '2026-12-02T10:00:00Z' }]
  const next = withCurrentEngine({ ...draft }, workers)
  assert.equal(next.engineReleaseId, 'c'.repeat(40))
  assert.equal(draft.engineReleaseId, 'a'.repeat(40))
  assert.deepEqual(next.cut, draft.cut)
})

test('a Mac that never connected stops the save with a clear message', () => {
  assert.throws(() => withCurrentEngine(draft, []), error => error instanceof StudioError && error.status === 409 &&
    error.message === 'Mac ещё не подключался к студии. Запусти сборщик на Mac и повтори.')
})
