import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeDraftDurations, initialSourceTiming } from '../apps/desktop/duration.mjs'

test('initial cut from mock Media Probe metadata uses the source or a shorter target', () => {
  const probe = { schemaVersion: 1, durationMs: 10_003, durationSource: 'container', hasAudio: true }
  assert.deepEqual(initialSourceTiming('source', probe).cut.segments, [{ start: 0, end: 10.003 }])
  assert.deepEqual(initialSourceTiming('source', probe, 8125).cut.segments, [{ start: 0, end: 8.125 }])
  assert.equal(initialSourceTiming('source', { durationMs: 800 }).cut.segments[0].end, 0.8)
  assert.equal(initialSourceTiming('source', { durationMs: 2_000_000 }).cut.segments[0].end, 1200)
  assert.throws(() => initialSourceTiming('source'), /длительность/)
})

test('the initial cut uses the exact measured fraction even when rounded milliseconds are zero', () => {
  const measurement = { durationMs: 0, durationExactSeconds: { numerator: '1', denominator: '3000' } }
  const { sourceTiming, cut } = initialSourceTiming('source', measurement)
  assert.equal(sourceTiming.sourceDurationMs, 0)
  assert.equal(cut.segments[0].end, 1 / 3000)
})

test('keeps source, target, montage, and measured final length independent', () => {
  const sourceTiming = { sourceAssetId: 'asset', sourceDurationMs: 10_003 }
  const card = { sourceAssetId: 'asset', parentRevisionId: 'base', cut: { segments: [{ start: 1, end: 9 }] } }
  const artifact = { revision_id: 'base', profile: 'final', duration_ms: 7990 }
  assert.deepEqual(describeDraftDurations(card, { sourceTiming, targetDurationMs: 8125, artifact }), {
    sourceDurationMs: 10_003, targetDurationMs: 8125, timelineDurationMs: 8000, exportedDurationMs: 7990
  })
  const other = describeDraftDurations({ ...card, sourceAssetId: 'new' },
    { sourceTiming, artifact: { ...artifact, revision_id: 'other' } })
  assert.equal(other.sourceDurationMs, null)
  assert.equal(other.exportedDurationMs, null)
})
