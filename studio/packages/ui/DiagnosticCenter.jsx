import { useEffect, useMemo, useState } from 'react'
import { diagnosticLevels } from '../contracts/diagnostic-event.mjs'
import { diagnosticJsonl, diagnosticReport, readDiagnosticLines } from '../observability/report.mjs'
import { createDelivery } from '../observability/delivery.mjs'
import { computerRows, history, studioHealth } from './health.mjs'
import { LocalBuilder } from './LocalBuilder.jsx'
import { date, onlineWorkers, projectHref } from './parts.jsx'
import { Button, Field, More, Select } from './glass.jsx'

const componentNames = { desktop: 'Приложение', web: 'Веб', api: 'API', worker: 'Сборщик' }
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

const clock = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' })
const dayOf = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' })
// «18:40», а для других дней «22 декабря, 18:40».
export function when(value) {
  const time = new Date(value)
  return (time.toDateString() === new Date().toDateString() ? '' : dayOf.format(time) + ', ') + clock.format(time)
}

const builderText = ({ enabled, online, lastSeen, fresh }) => [
  online ? 'в сети' : !enabled ? 'выключен в студии' : lastSeen ? 'не в сети' : 'ещё не включался',
  fresh === null ? '' : fresh ? 'версия свежая' : 'версия старая'
].filter(Boolean).join(', ')

export const sendEvents = request => (projectId, events) =>
  request('diagnostics/events', { method: 'POST', body: { projectId: projectId ?? undefined, events } })

// Первое, что видно: работает студия или нет, и что с этим делать. Ниже — что происходило, ещё ниже — записи целиком.
export function DiagnosticCenter({ data, bridge, ...details }) {
  const { request, localSnapshot } = details
  const [journal, setJournal] = useState({ state: 'loading', events: [] })
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    const read = () => request('diagnostics/recent', { method: 'POST', body: { limit: 100 } })
      .then(value => { if (active) setJournal({ state: 'ready', events: Array.isArray(value?.events) ? value.events : [] }) })
      .catch(() => { if (active) setJournal(current => ({ ...current, state: 'failed' })) })
    read()
    const timer = setInterval(read, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [reload])
  const [known, setKnown] = useState(null)
  useEffect(() => {
    let active = true
    const read = () => request('computers').then(value => { if (active && Array.isArray(value?.programs) && Array.isArray(value?.builders)) setKnown(value) }).catch(() => {})
    read()
    const timer = setInterval(read, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [])
  // Свои записи, которые ещё не ушли, добавляем сразу: иначе только что случившееся видно лишь через минуту.
  const [own, setOwn] = useState([])
  useEffect(() => {
    let active = true
    if (localSnapshot) Promise.resolve().then(localSnapshot).then(lines => { if (active) setOwn(readDiagnosticLines(lines)) }).catch(() => {})
    return () => { active = false }
  }, [localSnapshot, journal])
  const events = useMemo(() => {
    const names = new Map(journal.events.map(event => [event.event_id, event.worker_name]))
    return diagnosticReport([...journal.events, ...own]).map(event => ({ ...event, worker_name: names.get(event.event_id) }))
  }, [journal, own])
  const health = studioHealth({ data, events, journal: journal.state })
  const past = history(events, { projects: [...data.projects, ...(data.trash ?? [])] })
  const projects = new Set(data.projects.map(project => project.id))
  const computers = computerRows({ workers: data.workers, known, expected: data.expectedEngineRelease })

  return <>
    <section className={'health ' + health.tone} aria-label="Состояние студии">
      <h2 role="status"><i aria-hidden="true" />{health.title}</h2>
      {health.text && <p>{health.text}</p>}
      {health.problems.length > 0 && <ul className="health-problems">{health.problems.map(item => <li key={item.key} className={item.tone}>
        <strong>{item.title}</strong>{item.at && <time dateTime={item.at}>{item.builder ? 'с ' : ''}{when(item.at)}</time>}
        <p>{item.hint}</p>
        {item.projectId && <a href={projectHref(item.projectId)}>Открыть ролик</a>}
      </li>)}</ul>}
      {journal.state === 'failed' && <Button onClick={() => setReload(value => value + 1)}>Проверить ещё раз</Button>}
    </section>

    <section className="health-builders" aria-label="Компьютеры">
      <h2>Компьютеры</h2>
      {known?.latestVersion && <p>Последняя версия программы: {known.latestVersion}</p>}
      {computers.length === 0 && <p>Компьютеров пока нет.</p>}
      <ul>{computers.map(({ key, name, program, builder }) => <li key={key}>
        <i className={'dot' + (builder?.online ? builder.fresh === false ? ' busy' : ' live' : '')} aria-hidden="true" />
        <strong>{name}</strong>
        <dl>
          {(program || known) && <div><dt>Программа</dt><dd className={program?.latest ? 'old' : undefined}>{program
            ? program.version + (program.latest ? ', старая' : ', последняя') : 'версия неизвестна'}
            {program && <small>по данным за {when(program.seenAt)}</small>}</dd></div>}
          {builder && <div><dt>Сборщик</dt><dd className={builder.fresh === false ? 'old' : undefined}>{builderText(builder)}
            {!builder.online && builder.lastSeen && <small>последний раз {when(builder.lastSeen)}</small>}</dd></div>}
        </dl>
      </li>)}</ul>
      {bridge?.builderStatus && <LocalBuilder bridge={bridge} expected={data.expectedEngineRelease} />}
    </section>

    <section className="health-history" aria-label="Что происходило">
      <h2>Что происходило</h2>
      {past.length ? <ul>{past.map(item => <li key={item.id} className={item.tone}>
        <time dateTime={item.at}>{when(item.at)}</time>
        <div><strong>{item.text}{item.count > 1 ? ', несколько раз' : ''}</strong>
          {(item.project || item.who || item.reason) && <p>{[[item.project && '«' + item.project + '»', item.who].filter(Boolean).join(', '), item.reason && item.reason[0].toUpperCase() + item.reason.slice(1)].filter(Boolean).join('. ')}</p>}</div>
        {item.tone === 'bad' && projects.has(item.projectId) && <a href={projectHref(item.projectId)}>Открыть ролик</a>}
      </li>)}</ul> : <p>{journal.state === 'loading' ? 'Загружаем…' : journal.state === 'failed' ? 'Журнал не открылся.' : 'Записей пока нет. Ошибки и запуски сборщика появятся здесь сами.'}</p>}
    </section>

    <More label="Подробности для разработчика" className="health-details">
      <EventTable projects={data.projects} trash={data.trash ?? []} workers={data.workers} expectedEngineRelease={data.expectedEngineRelease} {...details} />
    </More>
  </>
}

function EventTable({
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
      const delivery = createDelivery({ send: sendEvents(request), every: true })
      for (const event of buffer) {
        const scope = event.project_id ?? ''
        if ((!scope || available.has(scope)) && (!projectId || scope === projectId)) delivery.add(event)
      }
      const { stored, waiting } = await delivery.flush()
      if (waiting) throw new Error('Журнал не ушёл: нет связи со студией. Попробуй ещё раз.')
      setNotice(stored ? 'Новых событий в журнале: ' + stored + '.' : 'Новых событий для отправки нет.')
      setReload(value => value + 1)
    } catch (failure) {
      setError(failure.message)
    } finally { setSaving(false) }
  }

  const online = onlineWorkers(workers)
  const builds = [
    ['Установленное приложение', appInfo?.version], ['Сборка приложения', appInfo?.buildId], ['Сборка сайта', webBuild], ['Сборка API', apiBuild],
    ...workers.map(worker => ['Движок: ' + worker.name + (online.includes(worker) ? '' : ', не в сети'), worker.engineReleaseId]),
    ['Движок, ожидаемый API', expectedEngineRelease]
  ].filter(([, value]) => value)
  return <div className="diagnostic-panel">
    {builds.length > 0 && <dl className="diagnostic-builds">
      {builds.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><code title={value}>{value.slice(0, 12)}</code></dd></div>)}
    </dl>}
    <div className="diagnostic-controls">
      <Select label="Проект" value={projectId} onChoose={setProjectId} disabled={saving} options={[['', 'Рабочее пространство'],
        ...projects.map(project => [project.id, project.title]), ...trash.map(project => [project.id, project.title + ' (в корзине)'])]} />
      <label>Код запроса или задания<Field type="search" className="w-full" value={code} onChange={setCode} /></label>
      <Select label="Компонент" value={component} onChoose={setComponent} options={[['', 'Все компоненты'], ...Object.entries(componentNames)]} />
      <Select label="Уровень" value={level} onChoose={setLevel} options={[['', 'Все уровни'], ...diagnosticLevels.map(value => [value, value])]} />
      <Button disabled={loading || saving}
        onClick={() => setReload(value => value + 1)}>Обновить</Button>
      {localSnapshot && (!projectId || localComponent === 'desktop') && <Button
        disabled={saving} onClick={sendLocal}>{localComponent === 'desktop' ? 'Отправить журнал приложения' : 'Отправить журнал вкладки'}</Button>}
      <Button disabled={!events.length}
        onClick={() => download(events)}>Скачать JSONL</Button>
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
          <td>{event.worker_name ?? componentNames[event.component]}</td>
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
  </div>
}
