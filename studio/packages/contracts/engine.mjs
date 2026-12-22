import { StudioError } from './revision.mjs'

const together = 35_000

// Версию движка знает только сборщик: он сообщает её при каждом опросе очереди. Если на связи несколько сборщиков
// с разными версиями, берём ту, которую ждёт сайт (preferred): иначе выбор зависел бы от того, кто ответил последним.
export function currentEngine(workers, preferred) {
  let best = null
  let expected = null
  for (const worker of Array.isArray(workers) ? workers : []) {
    const engine = worker?.engineReleaseId
    const seen = Date.parse(worker?.lastSeen)
    if (typeof engine !== 'string' || !/^[0-9a-f]{40}$/i.test(engine) || !Number.isFinite(seen)) continue
    const found = { engine: engine.toLowerCase(), seen }
    if (!best || seen > best.seen) best = found
    if (found.engine === preferred?.toLowerCase() && (!expected || seen > expected.seen)) expected = found
  }
  if (expected && best.seen - expected.seen < together) return expected.engine
  return best?.engine ?? null
}

export function withCurrentEngine(draft, workers, preferred) {
  const engine = currentEngine(workers, preferred)
  if (!engine) throw new StudioError(409, 'Сборщик ещё не подключался к студии. Запусти его на Mac или Windows и повтори.')
  return { ...draft, engineReleaseId: engine }
}
