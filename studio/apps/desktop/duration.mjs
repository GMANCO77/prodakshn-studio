const maxTimelineMs = 1_200_000
export const durationFile = 'studio-duration.json'
export const sourceTimingFile = 'studio-source-timing.json'

const positiveMs = value => Number.isSafeInteger(value) && value > 0 ? value : null
const measuredMs = value => Number.isSafeInteger(value) && value >= 0 ? value : null
const targetMs = value => positiveMs(value) && value <= maxTimelineMs ? value : null

export function targetFromSeconds(value) {
  if (typeof value !== 'string' || !/^\d{1,4}(?:[.,]\d{1,3})?$/.test(value)) return null
  return targetMs(Math.round(Number(value.replace(',', '.')) * 1000))
}

// The result of probeMedia is a source measurement. The requested length comes from the draft.
export function initialSourceTiming(sourceAssetId, probeResult, targetDurationMs) {
  const { numerator, denominator } = probeResult?.durationExactSeconds ?? {}
  const exact = Number(numerator) / Number(denominator)
  const sourceSeconds = Number.isFinite(exact) && exact > 0 ? exact : positiveMs(probeResult?.durationMs) / 1000
  if (sourceSeconds <= 0) throw new Error('Не удалось определить длительность исходника.')
  const sourceDurationMs = measuredMs(probeResult?.durationMs) ?? Math.round(sourceSeconds * 1000)
  const target = targetMs(targetDurationMs)
  const end = Math.min(sourceSeconds, (target ?? maxTimelineMs) / 1000)
  return {
    cut: { segments: [{ start: 0, end }] },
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
    sourceDurationMs: sourceTiming?.sourceAssetId === card.sourceAssetId ? measuredMs(sourceTiming?.sourceDurationMs) : null,
    targetDurationMs: targetMs(targetDurationMs),
    timelineDurationMs: positiveMs(Math.round(seconds * 1000)),
    exportedDurationMs: artifact?.profile === 'final' && artifact.revision_id === card.parentRevisionId
      ? positiveMs(artifact.duration_ms) : null
  }
}

export function editBaseline(card, targetDurationMs) {
  return { sourceAssetId: card.sourceAssetId, targetDurationMs: targetMs(targetDurationMs),
    ranges: card.cut.segments.map(({ start, end }) => [start, end]) }
}

export function reviewTiming(card, { timing, preference, baseline }) {
  const target = preference?.targetDurationMs
  const { timelineDurationMs: actual, targetDurationMs: goal, sourceDurationMs: source } =
    describeDraftDurations(card, { sourceTiming: timing, targetDurationMs: target })
  const seconds = ms => String(ms / 1000).replace('.', ',') + ' с'
  const next = editBaseline(card, goal)
  const previous = baseline?.sourceAssetId === card.sourceAssetId && Array.isArray(baseline.ranges) ? baseline : null
  const warnings = []
  // Allow rounding at frame boundaries. A changed cut still needs review even with an equal total.
  if (goal && Math.abs(actual - goal) > 100) {
    warnings.push('Цель ' + seconds(goal) + ', монтажная карта ' + seconds(actual) + '.')
  }
  if (previous && JSON.stringify(previous.ranges) !== JSON.stringify(next.ranges)) {
    const index = next.ranges.findIndex((range, i) => JSON.stringify(range) !== JSON.stringify(previous.ranges[i]))
    const at = index < 0 ? next.ranges.length : index
    const range = pair => pair ? pair.join('–') + ' с' : 'нет'
    warnings.push('Изменились отрезки исходника. Отрезок №' + (at + 1) + ' был ' + range(previous.ranges[at]) +
      ', стал ' + range(next.ranges[at]) + '. Если менялось только оформление, отмени сборку и восстанови нарезку.')
  } else if (!previous && actual <= 1100 && (!source || source > actual + 100) && goal !== actual) {
    warnings.push('Очень короткая карта (' + seconds(actual) + '). Проверь, что это задумано.')
  }
  return { next, warning: warnings.join('\n') }
}
