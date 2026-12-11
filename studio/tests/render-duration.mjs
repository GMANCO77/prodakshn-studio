import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describeDraftDurations, initialSourceTiming } from '../apps/desktop/duration.mjs'
import { probeMedia } from '../packages/media-probe/probe.mjs'

const [revisionPath, media, output] = process.argv.slice(2)
const draft = JSON.parse(await readFile(revisionPath, 'utf8'))
const original = draft.assets.find(asset => asset.id === draft.sourceAssetId)
const source = await probeMedia(join(media, original.path))
const { sourceTiming } = initialSourceTiming(original.id, source)
const { timelineDurationMs } = describeDraftDurations(draft)
const { durationMs: exportedDurationMs } = await probeMedia(output)
assert.equal(sourceTiming.sourceDurationMs, 3000)
assert.equal(timelineDurationMs, 2500)
assert.ok(Math.abs(exportedDurationMs - timelineDurationMs) <= 34,
  'The exported video must match the cut within one 30 fps frame')
console.log({ ...sourceTiming, timelineDurationMs, exportedDurationMs })
