import { StudioError } from './revision.mjs'

// Версию движка знает только сборщик Mac: он сообщает её при каждом опросе очереди.
export function currentEngine(workers) {
  let best = null
  for (const worker of Array.isArray(workers) ? workers : []) {
    const engine = worker?.engineReleaseId
    const seen = Date.parse(worker?.lastSeen)
    if (typeof engine !== 'string' || !/^[0-9a-f]{40}$/i.test(engine) || !Number.isFinite(seen)) continue
    if (!best || seen > best.seen) best = { engine: engine.toLowerCase(), seen }
  }
  return best?.engine ?? null
}

export function withCurrentEngine(draft, workers) {
  const engine = currentEngine(workers)
  if (!engine) throw new StudioError(409, 'Mac ещё не подключался к студии. Запусти сборщик на Mac и повтори.')
  return { ...draft, engineReleaseId: engine }
}
