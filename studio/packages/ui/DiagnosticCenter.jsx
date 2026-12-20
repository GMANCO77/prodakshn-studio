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

export function DiagnosticCenter({
  projects, trash, workers, request, localSnapshot, localComponent, appInfo, webBuild, apiBuild, expectedEngineRelease
}) {
  const [projectId, setProjectId] = useState('')
  const [component, setComponent] = useState('')
  const [level, setLevel] = useState('')
  const [code, setCode] = useState('')
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [entries, setEntries] = useState([])
  const [localEntries, setLocalEntries] = useState([])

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

  useEffect(() => {
    let active = true
    if (localSnapshot) {
      Promise.resolve().then(localSnapshot).then(lines => {
        if (active) setLocalEntries(readDiagnosticLines(lines))
      }).catch(() => { if (active) setLocalEntries([]) })
    }
    return () => { active = false }
  }, [localSnapshot, reload])

  const events = useMemo(() => {
    const lookup = code.trim().toLowerCase()
    const local = localEntries.filter(event => !projectId || event?.project_id === projectId)
    return diagnosticReport([...entries, ...local], { component, level }).filter(event =>
      !lookup || [event.trace_id, event.job_id, event.attempt_id].includes(lookup))
  }, [entries, localEntries, projectId, component, level, code])
  async function sendLocal() {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const buffer = diagnosticReport(readDiagnosticLines(await localSnapshot()))
        .filter(event => event.component === localComponent).reverse()
      const available = new Set([...projects, ...trash].map(project => project.id))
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
      setReload(value => value + 1)
    } catch (failure) {
      setError(failure.message)
    } finally { setSaving(false) }
  }

  const worker = onlineWorkers(workers)[0]
  const lastWorker = worker ?? [...workers].sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen))[0]
  const builds = [
    ['Установленное приложение', appInfo?.version], ['Сборка приложения', appInfo?.buildId], ['Сборка сайта', webBuild], ['Сборка API', apiBuild],
    [worker ? 'Движок Mac Worker' : 'Движок Mac Worker при последней связи', lastWorker?.engineReleaseId],
    ['Движок, ожидаемый API', expectedEngineRelease]
  ].filter(([, value]) => value)
  return <section className="diagnostic-center">
    <h1>Диагностика</h1>
    <p className="eyebrow">{worker ? worker.name + ' в сети' : 'Mac Worker не в сети'}</p>
    {builds.length > 0 && <dl className="diagnostic-builds">
      {builds.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><code title={value}>{value.slice(0, 12)}</code></dd></div>)}
    </dl>}
    <div className="diagnostic-controls">
      <label>Проект<select value={projectId} onChange={event => setProjectId(event.target.value)} disabled={saving}>
        <option value="">Рабочее пространство</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
        {trash.map(project => <option key={project.id} value={project.id}>{project.title} (в корзине)</option>)}
      </select></label>
      <label>Код запроса или задания<input type="search" value={code} onChange={event => setCode(event.target.value)} /></label>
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
      <button type="button" className="outline-button" disabled={!events.length}
        onClick={() => download(events)}>Скачать JSONL</button>
    </div>
    {error && <p role="alert" className="notice error">{error}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    {events.length ? <div className="diagnostic-table">
      <table>
        <caption className="visually-hidden">Последние диагностические события</caption>
        <thead><tr><th scope="col">Время</th><th scope="col">Компонент</th><th scope="col">Уровень</th>
          <th scope="col">Событие</th><th scope="col">Детали</th></tr></thead>
        <tbody>{events.map(event => <tr key={event.event_id}>
          <td><time dateTime={event.timestamp}>{dateLabel(event)}</time></td>
          <td>{componentNames[event.component]}</td>
          <td>{event.level}</td>
          <td><code>{event.event}</code></td>
          <td>{[event.attributes.route ?? event.attributes.operation, event.attributes.dependency, event.error?.code, event.attributes.network_reason,
            event.attributes.source_reason, event.attributes.process_outcome,
            event.attributes.exit_code == null ? null : 'выход ' + event.attributes.exit_code,
            event.attributes.calculated_duration_ms == null ? null : 'таймлайн ' + event.attributes.calculated_duration_ms + ' мс',
            event.attributes.http_status, event.duration_ms == null ? null : event.duration_ms + ' мс']
            .filter(value => value != null && value !== '').join(' · ') || '—'}
            {event.trace_id && <small className="diagnostic-trace">{event.trace_id}</small>}</td>
        </tr>)}</tbody>
      </table>
    </div> : loading ? <p role="status">Загружаем события…</p> :
      !error && <p role="status">{code.trim() ? 'В загруженных событиях совпадений нет.' : 'Событий пока нет.'}</p>}
  </section>
}
