import { useEffect, useMemo, useState } from 'react'
import { diagnosticLevels } from '../contracts/diagnostic-event.mjs'
import { diagnosticJsonl, diagnosticReport, readDiagnosticLines } from '../observability/report.mjs'
import { date, onlineWorkers } from './parts.jsx'

const componentNames = { desktop: 'Приложение', web: 'Веб', api: 'API', worker: 'Mac Worker' }
const dateLabel = event => date(event.timestamp)

function download(events) {
  const url = URL.createObjectURL(new Blob([diagnosticJsonl(events)], { type: 'application/x-ndjson' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'studio-diagnostics-' + new Date().toISOString().slice(0, 10) + '.jsonl'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function DiagnosticCenter({ projects, workers, request, localSnapshot, localComponent }) {
  const [projectId, setProjectId] = useState('')
  const [component, setComponent] = useState('')
  const [level, setLevel] = useState('')
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [entries, setEntries] = useState([])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    setEntries([])
    request('diagnostics/recent', { method: 'POST', body: { projectId: projectId || undefined, limit: 100 } })
      .then(data => { if (active) setEntries(Array.isArray(data?.events) ? data.events : []) })
      .catch(failure => { if (active) setError(failure.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [projectId, reload])

  const events = useMemo(() => diagnosticReport(entries, { component, level }), [entries, component, level])
  async function sendLocal() {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const buffer = diagnosticReport(readDiagnosticLines(await localSnapshot()))
        .filter(event => event.component === localComponent).reverse()
      const available = new Set(projects.map(project => project.id))
      const groups = new Map()
      for (const event of buffer) {
        const scope = event.project_id ?? ''
        if ((scope && !available.has(scope)) || (projectId && scope !== projectId)) continue
        const events = groups.get(scope) ?? []
        events.push(event)
        groups.set(scope, events)
      }
      let stored = 0
      for (const [scope, events] of groups) {
        for (let offset = 0; offset < events.length; offset += 50) {
          const result = await request('diagnostics/events', { method: 'POST', body: {
            projectId: scope || undefined, events: events.slice(offset, offset + 50)
          } })
          stored += result.stored
        }
      }
      setNotice(stored ? 'Новых событий в журнале: ' + stored + '.' : 'Новых событий для отправки нет.')
      if (stored) setReload(value => value + 1)
    } catch (failure) {
      setError(failure.message)
    } finally { setSaving(false) }
  }

  const worker = onlineWorkers(workers)[0]
  return <section className="diagnostic-center">
    <h1>Диагностика</h1>
    <p className="eyebrow">{worker ? worker.name + ' в сети' : 'Mac Worker не в сети'}</p>
    <div className="diagnostic-controls">
      <label>Проект<select value={projectId} onChange={event => setProjectId(event.target.value)} disabled={saving}>
        <option value="">Рабочее пространство</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select></label>
      <label>Компонент<select value={component} onChange={event => setComponent(event.target.value)}>
        <option value="">Все компоненты</option>
        {Object.entries(componentNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Уровень<select value={level} onChange={event => setLevel(event.target.value)}>
        <option value="">Все уровни</option>
        {diagnosticLevels.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <button type="button" className="outline-button" disabled={loading || saving}
        onClick={() => setReload(value => value + 1)}>Обновить</button>
      {localSnapshot && (!projectId || localComponent === 'desktop') && <button type="button" className="outline-button"
        disabled={saving} onClick={sendLocal}>{localComponent === 'desktop' ? 'Отправить журнал приложения' : 'Отправить журнал вкладки'}</button>}
      <button type="button" className="outline-button" disabled={loading || !events.length}
        onClick={() => download(events)}>Скачать JSONL</button>
    </div>
    {error && <p role="alert" className="notice error">{error}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    {loading ? <p role="status">Загружаем события…</p> : events.length ? <div className="diagnostic-table">
      <table>
        <caption className="visually-hidden">Последние диагностические события</caption>
        <thead><tr><th scope="col">Время</th><th scope="col">Компонент</th><th scope="col">Уровень</th>
          <th scope="col">Событие</th><th scope="col">Детали</th></tr></thead>
        <tbody>{events.map(event => <tr key={event.event_id}>
          <td><time dateTime={event.timestamp}>{dateLabel(event)}</time></td>
          <td>{componentNames[event.component]}</td>
          <td>{event.level}</td>
          <td><code>{event.event}</code></td>
          <td>{[event.error?.code, event.attributes.source_reason, event.attributes.process_outcome,
            event.attributes.exit_code == null ? null : 'выход ' + event.attributes.exit_code,
            event.attributes.calculated_duration_ms == null ? null : 'таймлайн ' + event.attributes.calculated_duration_ms + ' мс',
            event.attributes.http_status, event.duration_ms == null ? null : event.duration_ms + ' мс']
            .filter(value => value != null && value !== '').join(' · ') || '—'}</td>
        </tr>)}</tbody>
      </table>
    </div> : !error && <p role="status">Событий пока нет.</p>}
  </section>
}
