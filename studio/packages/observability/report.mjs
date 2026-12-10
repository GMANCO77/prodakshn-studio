import { prepareDiagnosticEvent } from './events.mjs'

const sortableUtc = value => value.replace(/(?:\.(\d+))?Z$/, (_, fraction = '') => '.' + fraction.padEnd(6, '0') + 'Z')

export function diagnosticReport(entries, filters = {}) {
  const byId = new Map()
  for (const entry of entries) {
    const event = prepareDiagnosticEvent(entry)
    if (!event || (filters.component && filters.component !== event.component) ||
        (filters.level && filters.level !== event.level)) continue
    if (!byId.has(event.event_id)) byId.set(event.event_id, event)
  }
  return [...byId.values()].sort((a, b) => sortableUtc(b.timestamp).localeCompare(sortableUtc(a.timestamp)) ||
    b.sequence - a.sequence || a.event_id.localeCompare(b.event_id))
}

export function readDiagnosticLines(lines) {
  return lines.flatMap(line => {
    try { return [JSON.parse(line)] } catch { return [] }
  })
}

export function diagnosticJsonl(entries) {
  return diagnosticReport(entries).map(event => JSON.stringify(event) + '\n').join('')
}
