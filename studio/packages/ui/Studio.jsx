import { useEffect, useRef, useState } from 'react'
import { revision } from '../contracts/revision.mjs'

const bridge = globalThis.studioDesktop
const empty = { projects: [], revisions: [], jobs: [], artifacts: [], comments: [], workers: [] }
const stages = { queued: 'В очереди', preparing: 'Подготовка', rendering: 'Рендер', uploading: 'Загрузка',
  running: 'Сборка', succeeded: 'Готово', failed: 'Ошибка сборки' }
const icon = (path, size = 20) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
const projectIcon = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9H3z'
const filmIcon = 'M3 5h18v14H3zM7 5v14m10-14v14M3 10h4m-4 4h4m10-4h4m-4 4h4'
const clock = ms => {
  const s = Math.floor((ms ?? 0) / 1000)
  return [Math.floor(s / 60), s % 60].map(v => String(v).padStart(2, '0')).join(':')
}
const date = value => new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))

function readSession() {
  try { return JSON.parse(sessionStorage.getItem('prodakshn-studio-session') ?? 'null') } catch { return null }
}
function destination(project, version) {
  return '#/' + project + (version ? '/' + version : '')
}

export function Studio() {
  const [origin, setOrigin] = useState(bridge ? null : '')
  const [configuration, setConfiguration] = useState(false)
  const [session, setSession] = useState(readSession)
  const sessionRef = useRef(session)
  const refreshRef = useRef()
  const operationRef = useRef()
  const [data, setData] = useState(empty)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [path, setPath] = useState(location.hash.slice(2).split('/'))
  const [playback, setPlayback] = useState('')
  const [playerTime, setPlayerTime] = useState(0)
  const [notesDraft, setNotesDraft] = useState({})
  const [newProject, setNewProject] = useState(false)
  const player = useRef(null)

  function setLogin(next) {
    sessionRef.current = next
    setSession(next)
    if (!next) setData(empty)
    try {
      if (next) sessionStorage.setItem('prodakshn-studio-session', JSON.stringify(next))
      else sessionStorage.removeItem('prodakshn-studio-session')
    } catch {}
  }

  async function http(pathname, options = {}) {
    const { method = 'GET', body, anonymous = false, retry = true } = options
    const authorization = !anonymous && sessionRef.current ? 'Bearer ' + sessionRef.current.accessToken : undefined
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const response = bridge ? await bridge.request(pathname, { method, body: payload, authorization }) :
      await fetch('/api/v1/' + pathname, {
        method, cache: 'no-store', headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
        body: payload
      })
    const value = bridge ? response.data : await response.json().catch(() => ({}))
    if (response.status === 401 && !anonymous && retry && sessionRef.current?.refreshToken) {
      refreshRef.current ??= http('session/refresh', { method: 'POST', anonymous: true, body: {
        refreshToken: sessionRef.current.refreshToken
      } }).then(setLogin).catch(failure => { setLogin(null); throw failure }).finally(() => { refreshRef.current = null })
      await refreshRef.current
      return http(pathname, { ...options, retry: false })
    }
    if (response.status === 401 && !anonymous) setLogin(null)
    if (!response.ok) throw new Error(value.error ?? 'Студия недоступна.')
    return value
  }

  async function run(action) {
    setBusy(true)
    setError('')
    setMessage('')
    try { await action() } catch (failure) {
      setError(failure.message.replace(/^Error invoking remote method '[^']*': Error: /, ''))
    } finally { setBusy(false) }
  }

  useEffect(() => {
    bridge?.getServer().then(value => { setOrigin(value ?? ''); setConfiguration(!value) })
      .catch(failure => { setError(failure.message); setOrigin(''); setConfiguration(true) })
    const change = () => { setPath(location.hash.slice(2).split('/')); setError(''); setMessage('') }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  useEffect(() => {
    if (!session || (bridge && !origin)) return
    let valid = true
    let active = false
    const check = async () => {
      if (active) return
      active = true
      try {
        const next = await http('state')
        if (valid) setData(next)
      } catch (failure) { if (valid) setError(failure.message) }
      finally { active = false }
    }
    check()
    const timer = setInterval(check, 5000)
    return () => { valid = false; clearInterval(timer) }
  }, [Boolean(session), origin])

  const project = data.projects.find(item => item.id === path[0]) ?? data.projects[0]
  const versions = data.revisions.filter(item => item.project_id === project?.id)
  const selected = versions.find(item => item.id === path[1]) ?? versions[0]
  const artifact = data.artifacts.find(item => item.revision_id === selected?.id && item.profile === 'preview')
  const final = data.artifacts.find(item => item.revision_id === selected?.id && item.profile === 'final')
  const jobs = data.jobs.filter(item => item.revision_id === selected?.id)
  const preview = jobs.find(item => item.profile === 'preview')
  const finalJob = jobs.find(item => item.profile === 'final')
  const notes = data.comments.filter(item => item.revision_id === selected?.id)
  const note = notesDraft[selected?.id] ?? ''
  const setNote = value => setNotesDraft(current => ({ ...current, [selected.id]: value }))
  const worker = data.workers?.[0]
  const available = worker?.lastSeen && Date.now() - Date.parse(worker.lastSeen) < 35000

  useEffect(() => {
    let current = true
    setPlayback('')
    setPlayerTime(0)
    if (artifact) http('artifacts/' + artifact.id + '/play').then(value => {
      if (current) setPlayback(value.url)
    }).catch(failure => { if (current) setError(failure.message) })
    return () => { current = false }
  }, [artifact?.id, origin])

  function select(projectId, rev) { location.hash = destination(projectId, rev) }
  async function openClaude() {
    if (selected) {
      const value = await http('revisions/' + selected.id)
      if (await bridge.openClaude({ projectId: project.id, parentId: selected.id, draft: value.revision }) === false) return
    } else if (await bridge.openClaude({ projectId: project.id, parentId: null }) === false) return
    setMessage('Проект открыт. После правки сохрани версию в студии.')
  }
  async function saveVersion(fromFile) {
    const source = fromFile ?? await bridge.loadDraft(project.id)
    const next = revision({ ...source, projectId: project.id,
      parentRevisionId: Object.hasOwn(source, 'parentRevisionId') ? source.parentRevisionId : selected?.id ?? null })
    const snapshot = JSON.stringify(next)
    if (operationRef.current?.snapshot !== snapshot) operationRef.current = { snapshot, id: crypto.randomUUID() }
    const value = await http('projects/' + project.id + '/revisions', { method: 'POST', body: {
      revision: next, operationId: operationRef.current.id, enqueuePreview: true
    } })
    select(project.id, value.revisionId)
    try {
      setData(await http('state'))
      setMessage('Версия сохранена. Сборка в очереди.')
    } catch {
      setMessage('Версия сохранена. Список обновится после восстановления связи.')
    }
  }
  async function build(profile) {
    await http('revisions/' + selected.id + '/render', { method: 'POST', body: { profile } })
    setData(await http('state'))
    setMessage('Задание отправлено.')
  }
  function titleOf(item) { return 'Версия ' + (versions.length - versions.indexOf(item)) }

  if (!session || configuration) return <div className="sign-in">
    <div className="sign-in-panel">
      <Brand />
      <div className="sign-in-title"><h1>{configuration ? 'Подключение к студии' : 'Войти в студию'}</h1>
        <p>{configuration ? 'Укажи адрес вашего рабочего пространства.' : 'Монтаж, версии и согласование роликов.'}</p></div>
      {error && <p role="alert" className="error">{error}</p>}
      {configuration ? <form onSubmit={event => {
        event.preventDefault()
        const url = new FormData(event.currentTarget).get('address')
        run(async () => { const value = await bridge.setServer(url); setLogin(null); setOrigin(value); setConfiguration(false) })
      }}><label>Адрес студии<input name="address" type="url" placeholder="https://studio.example" defaultValue={origin ?? ''} required /></label>
        <button className="primary" disabled={busy}>Подключить</button></form> :
        <form onSubmit={event => {
          event.preventDefault()
          const values = new FormData(event.currentTarget)
          run(async () => setLogin(await http('login', { method: 'POST', anonymous: true,
            body: { email: values.get('email'), password: values.get('password') } })))
        }}>
          <label>Почта<input name="email" type="email" autoComplete="username" required /></label>
          <label>Пароль<input name="password" type="password" autoComplete="current-password" required /></label>
          <button className="primary" disabled={busy || origin === null}>{busy ? 'Подключаемся…' : 'Войти'}</button>
        </form>}
      {bridge && !configuration && <button className="text-button" onClick={() => setConfiguration(true)}>Изменить адрес студии</button>}
    </div>
  </div>

  return <div className="app-shell">
    <aside className="sidebar">
      <Brand />
      <div className="section-label"><span>Проекты</span><button aria-label="Новый проект" onClick={() => setNewProject(v => !v)}>+</button></div>
      {newProject && <form className="project-add" onSubmit={event => {
        event.preventDefault(); const title = new FormData(event.currentTarget).get('title')
        run(async () => { const value = await http('projects', { method: 'POST', body: { title } });
          setData(await http('state')); select(value.id); setNewProject(false) })
      }}><input name="title" placeholder="Название" maxLength={100} required aria-label="Название проекта" /><button disabled={busy}>Создать</button></form>}
      <nav aria-label="Проекты">{data.projects.map(item => <a key={item.id} href={destination(item.id)}
        className={item.id === project?.id ? 'active' : ''}>{icon(projectIcon, 17)}<span>{item.title}</span></a>)}</nav>
      <a className="lab" target="_blank" rel="noreferrer" href="https://library.example.invalid">Библиотека Production Lab ↗</a>
      <div className="identity"><span>{data.displayName ?? 'Студия'}</span><button className="text-button" onClick={() => setLogin(null)}>Выйти</button></div>
    </aside>
    <main>
      <header className="top"><span>Рабочее пространство</span><div className="machine"><i className={available ? 'live' : ''} />
        {available ? worker.name + ' доступен' : 'Mac не в сети'}</div></header>
      {error && <p className="notice error" role="alert">{error}</p>}
      {message && <p className="notice" role="status">{message}</p>}
      {!project ? <section className="empty-room">{icon(projectIcon, 40)}<h1>Проекты</h1><p>Создай проект, чтобы сохранить первую версию.</p>
        <button className="primary" onClick={() => setNewProject(true)}>Новый проект</button></section> : <>
        <section className="project-top"><div><h1>{project.title}</h1><p>{selected ? titleOf(selected) + ' · ' + selected.author_name : 'Версий пока нет'}</p></div>
          <div className="actions">{bridge ?
            <>{!selected && <button disabled={busy} onClick={() => run(async () => {
                await bridge.addSource(project.id); setMessage('Исходник добавлен в локальный черновик.')
              })}>Добавить исходник</button>}
              <button disabled={busy} onClick={() => run(openClaude)}>Открыть в Claude Code</button>
              <button className="primary" disabled={busy} onClick={() => run(() => saveVersion())}>Сохранить версию и собрать</button></> :
            <label className="button upload">Импортировать карту<input type="file" accept=".json,application/json" onChange={event => {
              const file = event.currentTarget.files[0]; event.currentTarget.value = ''
              if (file) run(async () => { if (file.size > 256000) throw new Error('Монтажная карта слишком большая.'); await saveVersion(JSON.parse(await file.text())) })
            }} /></label>}</div></section>
        <div className="workspace">
          <section className="screen">
            <div className="screen-header"><span>Превью</span><span>{preview ? stages[preview.phase ?? preview.state] : 'Не собрано'}</span></div>
            <div className="monitor">{playback ?
              <video ref={player} src={playback} controls preload="metadata" playsInline onTimeUpdate={event => setPlayerTime(Math.floor(event.currentTarget.currentTime * 1000))}
                onError={() => { setError('Превью недоступно. Открой версию повторно или обнови страницу.') }} /> :
              <div className="monitor-empty">{icon(filmIcon, 34)}<p>{preview?.state === 'queued' && !available ? 'Ожидает Mac' : preview?.error ?? (preview ? stages[preview.phase ?? preview.state] : 'Здесь появится превью')}</p></div>}</div>
            <div className="screen-footer"><span className="time">{clock(playerTime)} <b>/</b> {clock(artifact?.duration_ms)}</span>
              <div className="actions">{selected && <button disabled={busy || ['queued', 'running'].includes(preview?.state) || Boolean(artifact)}
                onClick={() => run(() => build('preview'))}>{preview?.state === 'failed' ? 'Повторить сборку' : 'Собрать превью'}</button>}
              {final ? <a className="button" href={'https://drive.google.com/file/d/' + final.drive_id + '/view'} target="_blank" rel="noreferrer">Финал в Drive ↗</a> :
                artifact && <button title={finalJob?.error ?? undefined} disabled={busy || ['queued', 'running'].includes(finalJob?.state)}
                  onClick={() => run(() => build('final'))}>{finalJob ? stages[finalJob.phase ?? finalJob.state] : 'Экспортировать финал'}</button>}</div></div>
            {finalJob?.error && <p className="notice error">{finalJob.error}</p>}
          </section>
          <aside className="editor-side">
            <section className="versions"><h2>Версии</h2>{versions.length === 0 && <p className="muted">Здесь будет история монтажа.</p>}
              {versions.map(item => <a key={item.id} href={destination(project.id, item.id)}
                className={item.id === selected?.id ? 'chosen' : ''}><b>{titleOf(item)}</b><span>{item.author_name} · {date(item.created_at)}</span></a>)}</section>
            <section className="feedback"><h2>Комментарии <span>{notes.length}</span></h2>
              {notes.map(item => <article key={item.id}><button className="time" onClick={() => {
                if (player.current) player.current.currentTime = item.time_ms / 1000
              }}>{clock(item.time_ms)}</button><div><b>{item.author_name}</b><p>{item.text}</p></div></article>)}
              {artifact ? <form onSubmit={event => { event.preventDefault(); run(async () => {
                await http('revisions/' + selected.id + '/comments', { method: 'POST', body: { timeMs: playerTime, text: note } })
                setNote(''); setData(await http('state'))
              }) }}><label>Комментарий на {clock(playerTime)}<textarea required maxLength={1000} rows={2} value={note}
                onChange={event => setNote(event.target.value)} placeholder="Что нужно поправить?" /></label>
              <button disabled={busy || !note.trim()}>Добавить</button></form> :
                <p className="muted">Комментарии откроются после сборки превью.</p>}</section>
          </aside>
        </div>
      </>}
    </main>
  </div>
}

function Brand() {
  return <div className="brand"><span className="brand-icon">{icon('M4 7h16v12H4zM4 7l2-4h16l-2 4M8 7l2-4m4 4 2-4', 22)}</span>
    <span>Production <b>Studio</b></span></div>
}
