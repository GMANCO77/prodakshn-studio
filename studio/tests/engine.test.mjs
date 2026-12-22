import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currentEngine, withCurrentEngine } from '../packages/contracts/engine.mjs'
import { StudioError } from '../packages/contracts/revision.mjs'

const draft = { schemaVersion: 1, engineReleaseId: 'a'.repeat(40), cut: { segments: [{ start: 0, end: 2 }] } }

test('the engine comes from the builder seen most recently', () => {
  assert.equal(currentEngine([
    { engineReleaseId: 'A'.repeat(40), lastSeen: '2026-12-01T10:00:00Z' },
    { engineReleaseId: 'b'.repeat(40), lastSeen: '2026-12-02T10:00:00Z' }
  ]), 'b'.repeat(40))
  assert.equal(currentEngine([
    { engineReleaseId: 'A'.repeat(40), lastSeen: '2026-12-03T10:00:00Z' },
    { engineReleaseId: 'b'.repeat(40), lastSeen: '2026-12-02T10:00:00Z' }
  ]), 'a'.repeat(40))
})

test('two builders on different engines do not make the choice random', () => {
  const pair = (mac, windows) => [{ engineReleaseId: 'a'.repeat(40), lastSeen: mac }, { engineReleaseId: 'b'.repeat(40), lastSeen: windows }]
  for (const workers of [pair('2026-12-22T10:00:05Z', '2026-12-22T10:00:01Z'), pair('2026-12-22T10:00:01Z', '2026-12-22T10:00:05Z')]) {
    assert.equal(currentEngine(workers, 'B'.repeat(40)), 'b'.repeat(40))
  }
  // The expected engine went offline long ago: the living builder is better than waiting for it.
  assert.equal(currentEngine(pair('2026-12-22T10:10:00Z', '2026-12-22T10:00:00Z'), 'b'.repeat(40)), 'a'.repeat(40))
  assert.equal(currentEngine(pair('2026-12-22T10:10:00Z', '2026-12-22T10:00:00Z'), 'c'.repeat(40)), 'a'.repeat(40))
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

test('a builder that never connected stops the save with a clear message', () => {
  assert.throws(() => withCurrentEngine(draft, []), error => error instanceof StudioError && error.status === 409 &&
    error.message === 'Сборщик ещё не подключался к студии. Запусти его на Mac или Windows и повтори.')
})
