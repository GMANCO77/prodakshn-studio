const maxTimelineMs = 1_200_000
export const durationFile = 'studio-duration.json'
export const sourceTimingFile = 'studio-source-timing.json'

const positiveMs = value => Number.isSafeInteger(value) && value > 0 ? value : null
const targetMs = value => positiveMs(value) && value <= maxTimelineMs ? value : null

export function targetFromSeconds(value) {
  if (typeof value !== 'string' || !/^\d{1,4}(?:[.,]\d{1,3})?$/.test(value)) return null
  return targetMs(Math.round(Number(value.replace(',', '.')) * 1000))
}

// The result of probeMedia is a source measurement. The requested length comes from the draft.
export function initialSourceTiming(sourceAssetId, probeResult, targetDurationMs) {
  const sourceDurationMs = positiveMs(probeResult?.durationMs)
  const target = targetMs(targetDurationMs)
  const end = sourceDurationMs ? Math.min(sourceDurationMs, target ?? maxTimelineMs, maxTimelineMs) : 1000
  return {
    cut: { segments: [{ start: 0, end: end / 1000 }] },
    sourceTiming: { schemaVersion: 1, sourceAssetId, sourceDurationMs }
  }
}

export function describeDraftDurations(card, { sourceTiming, targetDurationMs, artifact } = {}) {
  const segments = Array.isArray(card.cut?.segments) ? card.cut.segments : []
  const seconds = segments.reduce((total, item) => {
    if (!Number.isFinite(item?.start) || !Number.isFinite(item?.end) || item.end <= item.start) return total
    return total + (item.end - item.start)
  }, 0)
  return {
    sourceDurationMs: sourceTiming?.sourceAssetId === card.sourceAssetId ? positiveMs(sourceTiming?.sourceDurationMs) : null,
    targetDurationMs: targetMs(targetDurationMs),
    timelineDurationMs: positiveMs(Math.round(seconds * 1000)),
    exportedDurationMs: artifact?.profile === 'final' && artifact.revision_id === card.parentRevisionId
      ? positiveMs(artifact.duration_ms) : null
  }
}
