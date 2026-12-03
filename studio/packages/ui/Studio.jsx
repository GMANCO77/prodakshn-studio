import { useEffect, useRef, useState } from 'react'
import { currentEngine, withCurrentEngine } from '../contracts/engine.mjs'
import { revision } from '../contracts/revision.mjs'
import { PresetCatalog, PresetDialog } from './Presets.jsx'

const bridge = globalThis.studioDesktop
const empty = { projects: [], trash: [], revisions: [], jobs: [], artifacts: [], comments: [], workers: [] }
const stages = { queued: 'В очереди', preparing: 'Подготовка', rendering: 'Рендер', uploading: 'Загрузка',
  running: 'Сборка', succeeded: 'Готово', failed: 'Ошибка сборки' }
const icon = (path, size = 20) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
const projectIcon = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9H3z'
const addIcon = 'M12 5v14M5 12h14'
const trashIcon = 'M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5'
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
  const presetOperation = useRef()
  const [data, setData] = useState(empty)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [path, setPath] = useState(location.hash.slice(2).split('/'))
  const [playback, setPlayback] = useState('')
  const [playerTime, setPlayerTime] = useState(0)
  const [notesDraft, setNotesDraft] = useState({})
  const [projectDialog, setProjectDialog] = useState(null)
  const [projectError, setProjectError] = useState('')
  const [presetDialog, setPresetDialog] = useState(null)
  const [presetError, setPresetError] = useState('')
  const [sync, setSync] = useState('loading')
  const stateGeneration = useRef(0)
  const player = useRef(null)

  function setLogin(next) {
    sessionRef.current = next
    setSession(next)
    if (!next) {
      stateGeneration.current++
      setData(empty)
      setSync('loading')
      setProjectDialog(null)
      setPresetDialog(null)
      presetOperation.current = null
    }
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

  async function run(action, onFailure = setError) {
    setBusy(true)
    setError('')
    setMessage('')
    try { await action() } catch (failure) {
      onFailure(failure.message.replace(/^Error invoking remote method '[^']*': Error: /, ''))
    } finally { setBusy(false) }
  }

  async function refreshStudio(isCurrent = () => true) {
    const generation = ++stateGeneration.current
    const current = () => generation === stateGeneration.current && isCurrent()
    try {
      const next = await http('state')
      if (current()) { setData(next); setSync('ready') }
    } catch (failure) {
      if (current()) setSync('offline')
      throw failure
    }
  }

  useEffect(() => {
    bridge?.getServer().then(value => { setOrigin(value ?? ''); setConfiguration(!value) })
      .catch(failure => { setError(failure.message); setOrigin(''); setConfiguration(true) })
    const change = () => setPath(location.hash.slice(2).split('/'))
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
      try { await refreshStudio(() => valid) } catch {}
      finally { active = false }
    }
    check()
    const timer = setInterval(check, 5000)
    return () => { valid = false; clearInterval(timer) }
  }, [Boolean(session), origin])

  const showingTrash = path[0] === 'trash'
  const showingCatalog = path[0] === 'presets'
  const trash = data.trash ?? []
  const project = showingTrash ? null : showingCatalog && path[1] ? data.projects.find(item => item.id === path[1]) :
    data.projects.find(item => item.id === path[0]) ?? data.projects[0]
  const versions = data.revisions.filter(item => item.project_id === project?.id)
  const selected = showingCatalog && path[2] ? versions.find(item => item.id === path[2]) :
    versions.find(item => item.id === path[1]) ?? versions[0]
  const catalogLink = '#/presets' + (project ? '/' + project.id : '') + (selected ? '/' + selected.id : '')
  const artifact = data.artifacts.find(item => item.revision_id === selected?.id && item.profile === 'preview')
  const final = data.artifacts.find(item => item.revision_id === selected?.id && item.profile === 'final')
  const jobs = data.jobs.filter(item => item.revision_id === selected?.id)
  const preview = jobs.find(item => item.profile === 'preview')
  const finalJob = jobs.find(item => item.profile === 'final')
  const notes = data.comments.filter(item => item.revision_id === selected?.id)
  const note = notesDraft[selected?.id] ?? ''
  const setNote = value => setNotesDraft(current => ({ ...current, [selected.id]: value }))
  const onlineWorkers = data.workers.filter(worker => Date.now() - Date.parse(worker.lastSeen) < 35000)
  const worker = onlineWorkers[0]
  const wrongEngine = worker && selected?.engineReleaseId &&
    !onlineWorkers.some(item => item.engineReleaseId === selected.engineReleaseId)
  const queuedHint = !worker ? 'Mac не в сети. Сборка начнётся, когда он подключится.' :
    wrongEngine ? 'Версия собрана для другого движка. Нажми „Пересобрать на текущем движке“.' : 'Задание в очереди.'
  const rebuildButton = wrongEngine && <button disabled={busy} onClick={() => run(rebuild)}>Пересобрать на текущем движке</button>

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

  function showProjectDialog(kind) {
    setProjectError('')
    setProjectDialog({ kind, project })
  }

  async function updateProject(kind, item, title) {
    if (kind !== 'restore') setProjectError('')
    await run(async () => {
      const route = kind === 'create' ? 'projects' : 'projects/' + item.id + '/' + kind
      const result = await http(route, { method: 'POST', body: title === undefined ? undefined : { title } })
      stateGeneration.current++
      setData(current => {
        const without = entries => entries.filter(entry => entry.id !== result.id)
        const active = current.projects
        const archived = without(current.trash ?? [])
        if (kind === 'trash') return { ...current, projects: without(active), trash: [result, ...archived] }
        if (kind === 'rename') {
          return { ...current, projects: active.map(entry => entry.id === result.id ? { ...entry, title: result.title } : entry) }
        }
        return { ...current, projects: [{ id: result.id, title: result.title ?? title }, ...without(active)], trash: archived }
      })
      setProjectDialog(null)
      if (kind === 'trash') select('trash')
      else if (kind !== 'rename') select(result.id)
      const messages = { create: 'Проект создан.', rename: 'Название обновлено.',
        trash: 'Проект перемещён в корзину.', restore: 'Проект восстановлен.' }
      setMessage(messages[kind])
      await refreshStudio().catch(() => {})
    }, kind === 'restore' ? setError : setProjectError)
  }

  async function openClaude() {
    if (selected) {
      const value = await http('revisions/' + selected.id)
      if (await bridge.openClaude({ projectId: project.id, parentId: selected.id, draft: value.revision }) === false) return
    } else if (await bridge.openClaude({ projectId: project.id, parentId: null }) === false) return
    setMessage('Проект открыт. После правки сохрани версию в студии.')
  }
  async function saveVersion(fromFile) {
    const source = fromFile ?? await bridge.loadDraft(project.id)
    const next = revision({ ...withCurrentEngine(source, data.workers), projectId: project.id,
      parentRevisionId: Object.hasOwn(source, 'parentRevisionId') ? source.parentRevisionId : selected?.id ?? null })
    const snapshot = JSON.stringify(next)
    if (operationRef.current?.snapshot !== snapshot) operationRef.current = { snapshot, id: crypto.randomUUID() }
    const value = await http('projects/' + project.id + '/revisions', { method: 'POST', body: {
      revision: next, operationId: operationRef.current.id, enqueuePreview: true
    } })
    select(project.id, value.revisionId)
    try {
      await refreshStudio()
      setMessage('Версия сохранена. Сборка в очереди.')
    } catch {
      setMessage('Версия сохранена. Список обновится после восстановления связи.')
    }
  }
  async function rebuild() {
    const value = await http('revisions/' + selected.id)
    await saveVersion({ ...value.revision, parentRevisionId: selected.id })
  }
  async function build(profile) {
    await http('revisions/' + selected.id + '/render', { method: 'POST', body: { profile } })
    setMessage('Задание отправлено.')
    await refreshStudio().catch(() => {})
  }
  function titleOf(item) { return 'Версия ' + (versions.length - versions.indexOf(item)) }

  function openPreset(preset) {
    if (!selected) return
    setPresetError('')
    setPresetDialog({ preset, projectId: project.id, projectTitle: project.title,
      versionTitle: titleOf(selected), baseId: selected.id, cursorMs: playerTime })
  }

  async function applyPreset(fields) {
    setPresetError('')
    const { baseId, preset, projectId } = presetDialog
    const request = { baseRevisionId: baseId, ...fields, ...(preset.wholeVideo ? { styleId: preset.id } : { presetId: preset.id }) }
    const snapshot = JSON.stringify(request)
    if (presetOperation.current?.snapshot !== snapshot) presetOperation.current = { snapshot, id: crypto.randomUUID() }
    await run(async () => {
      if (!preset.wholeVideo && fields.endMs <= fields.startMs) throw new Error('Выбери конец вставки после её начала.')
      const value = await http('projects/' + projectId + '/presets/apply', {
        method: 'POST', body: { ...request, operationId: presetOperation.current.id }
      })
      presetOperation.current = null
      setPresetDialog(null)
      select(projectId, value.revisionId)
      await refreshStudio().catch(() => {})
      setMessage(preset.wholeVideo ? 'Версия с выбранным стилем сохранена. Сборка в очереди.' : 'Версия с пресетом сохранена. Сборка в очереди.')
    }, failure => setPresetError(failure === 'Этот запрос уже использован для другой версии.'
      ? 'Проверь историю версий: этот запрос уже был обработан до обновления движка.' : failure))
  }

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
        <button className="primary" disabled={busy}>Подключить</button>
        {session && <button type="button" className="text-button" onClick={() => setConfiguration(false)}>Назад к проектам</button>}</form> :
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
      {bridge && configuration && <ApiKeyForm busy={busy} run={run} />}
      {bridge && !configuration && <button className="text-button" onClick={() => setConfiguration(true)}>Изменить адрес студии</button>}
    </div>
  </div>

  return <div className="app-shell">
    <aside className="sidebar">
      <Brand />
      <a className={'catalog-link' + (showingCatalog ? ' active' : '')} href={catalogLink}
        aria-current={showingCatalog ? 'page' : undefined}>{icon(filmIcon, 17)}Стили и пресеты</a>
      <div className="section-label">Проекты</div>
      <button className="project-create" disabled={busy} onClick={() => showProjectDialog('create')}>
        {icon(addIcon, 17)}Новый проект
      </button>
      <nav aria-label="Проекты">{data.projects.map(item => <a key={item.id} href={destination(item.id)}
        aria-current={!showingCatalog && item.id === project?.id ? 'page' : undefined}
        className={!showingCatalog && item.id === project?.id ? 'active' : ''}>{icon(projectIcon, 17)}<span title={item.title}>{item.title}</span></a>)}</nav>
      <a className={'trash-link' + (showingTrash ? ' active' : '')} href={destination('trash')}
        aria-current={showingTrash ? 'page' : undefined}>{icon(trashIcon, 17)}<span>Корзина</span>
        {trash.length > 0 && <span className="trash-count">{trash.length}</span>}</a>
      <a className="lab" target="_blank" rel="noreferrer" href="https://library.example.invalid">Библиотека Production Lab ↗</a>
      <div className="identity"><span>{data.displayName ?? 'Студия'}</span>{bridge && <button className="text-button" onClick={() => setConfiguration(true)}>Настройки</button>}<button className="text-button" onClick={() => { bridge?.signOut().catch(() => {}); setLogin(null) }}>Выйти</button></div>
    </aside>
    <main>
      <header className="top"><span>Рабочее пространство</span><div className="machine">
        <i className={worker && sync === 'ready' ? 'live' : ''} />
        {sync === 'offline' ? 'Нет связи со студией' : sync === 'loading' ? 'Подключаемся…' :
          worker ? worker.name + ' доступен' : 'Mac не в сети'}
      </div></header>
      {error && <p className="notice error" role="alert">{error}</p>}
      {message && <p className="notice" role="status">{message}</p>}
      {showingCatalog ? <PresetCatalog available={data.presetsEnabled && sync === 'ready'} stylesAvailable={data.stylesEnabled && sync === 'ready'} sync={sync}
        project={project} selected={selected} onApply={openPreset} readLibrary={() => http('styles/library')} /> :
        sync === 'loading' ? <section className="studio-loading" aria-busy="true">
        <p role="status">Загружаем проекты…</p><div aria-hidden="true" />
      </section> : showingTrash ? <section className="trash-view">
        <h1>Корзина</h1>
        {trash.length === 0 ? <p>Здесь будут проекты, которые можно восстановить.</p> :
          <ul>{trash.map(item => <li key={item.id}>
            <div><strong>{item.title}</strong><span>В корзине с {date(item.archived_at)}</span></div>
            <button disabled={busy} aria-label={'Восстановить ' + item.title}
              onClick={() => updateProject('restore', item)}>Восстановить</button>
          </li>)}</ul>}
      </section> : !project ? <section className="empty-room">{icon(projectIcon, 40)}
        <h1>{sync === 'offline' ? 'Проекты недоступны' : 'Здесь будут твои проекты'}</h1>
        <p>{sync === 'offline' ? 'Проверь подключение к студии и попробуй ещё раз.' :
          'Сохраняй версии монтажа и согласовывай превью в одном проекте.'}</p>
        {sync === 'offline' ? <button className="primary" disabled={busy} onClick={() => run(() => refreshStudio())}>Повторить</button> :
          <button className="primary" onClick={() => showProjectDialog('create')}>Создать проект</button>}
      </section> : <>
        <section className="project-top"><div className="project-heading">
          <div><h1>{project.title}</h1><p>{selected ? titleOf(selected) + ' / ' + selected.author_name : 'Версий пока нет'}</p></div>
          <button className="project-settings" disabled={busy} onClick={() => showProjectDialog('rename')}>Настройки проекта</button>
        </div>
          <div className="actions">{selected && <a className="button" href={catalogLink}>Добавить пресет</a>}{bridge ?
            <>{!selected && <button disabled={busy} onClick={() => run(async () => {
                const engine = currentEngine(data.workers)
                if (!engine) withCurrentEngine({}, data.workers)
                await bridge.addSource(project.id, engine); setMessage('Исходник добавлен. Открой Claude Code для правок или отправь черновик на сборку.')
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
              <div className="monitor-empty">{icon(filmIcon, 34)}
                <strong>{artifact ? 'Загружаем превью' : preview ? stages[preview.phase ?? preview.state] : 'Здесь появится превью'}</strong>
                {preview?.state === 'queued' ? <><p>{queuedHint}</p>{rebuildButton}</> :
                  preview?.error ? <p role="alert">{preview.error}</p> :
                  !preview && <p>{selected ? 'Нажми «Собрать превью».' : bridge ?
                    'Добавь исходник, затем сохрани версию для сборки.' : 'Импортируй монтажную карту для сборки.'}</p>}
              </div>}</div>
            <div className="screen-footer"><span className="time">{clock(playerTime)} <b>/</b> {clock(artifact?.duration_ms)}</span>
              <div className="actions">{selected && <button disabled={busy || ['queued', 'running'].includes(preview?.state) || Boolean(artifact)}
                onClick={() => run(() => build('preview'))}>{preview?.state === 'failed' ? 'Повторить сборку' : 'Собрать превью'}</button>}
              {final ? <a className="button" href={'https://drive.google.com/file/d/' + final.drive_id + '/view'} target="_blank" rel="noreferrer">Финал в Drive ↗</a> :
                artifact && <button title={finalJob?.error ?? undefined} disabled={busy || ['queued', 'running'].includes(finalJob?.state)}
                  onClick={() => run(() => build('final'))}>{finalJob?.state === 'failed' ? 'Повторить экспорт' :
                    finalJob ? stages[finalJob.phase ?? finalJob.state] : 'Экспортировать финал'}</button>}</div></div>
            {finalJob?.state === 'queued' && <><p className="queue-hint">{queuedHint}</p>{rebuildButton}</>}
            {finalJob?.error && <p className="notice error">{finalJob.error}</p>}
          </section>
          <aside className="editor-side">
            <BriefForm key={project.id} initial={project.brief ?? ''} busy={busy} onSave={text => run(async () => {
              await http('projects/' + project.id + '/brief', { method: 'POST', body: { brief: text } })
              setMessage('Задание сохранено.')
              await refreshStudio().catch(() => {})
            })} />
            <section className="versions"><h2>Версии</h2>{versions.length === 0 && <p className="muted">Здесь будет история монтажа.</p>}
              {versions.map(item => <a key={item.id} href={destination(project.id, item.id)}
                className={item.id === selected?.id ? 'chosen' : ''}><b>{titleOf(item)}</b><span>{item.author_name} · {date(item.created_at)}</span></a>)}</section>
            <section className="feedback"><h2>Комментарии <span>{notes.length}</span></h2>
              {notes.map(item => <article key={item.id}><button className="time" onClick={() => {
                if (player.current) player.current.currentTime = item.time_ms / 1000
              }}>{clock(item.time_ms)}</button><div><b>{item.author_name}</b><p>{item.text}</p></div></article>)}
              {artifact ? <form onSubmit={event => { event.preventDefault(); run(async () => {
                await http('revisions/' + selected.id + '/comments', { method: 'POST', body: { timeMs: playerTime, text: note } })
                setNote(''); await refreshStudio().catch(() => {})
              }) }}><label>Комментарий на {clock(playerTime)}<textarea required maxLength={1000} rows={2} value={note}
                onChange={event => setNote(event.target.value)} placeholder="Что нужно поправить?" /></label>
              <button disabled={busy || !note.trim()}>Добавить</button></form> :
                <p className="muted">Комментарии откроются после сборки превью.</p>}</section>
          </aside>
        </div>
      </>}
    </main>
    {projectDialog && <ProjectDialog key={projectDialog.kind} {...projectDialog} busy={busy} error={projectError}
      onClose={() => setProjectDialog(null)} onTrash={() => showProjectDialog('trash')}
      onSubmit={title => updateProject(projectDialog.kind, projectDialog.project, title)} />}
    {presetDialog && <PresetDialog {...presetDialog} busy={busy} error={presetError} pickImage={bridge?.pickStyleImage}
      readRevision={id => http('revisions/' + id)} onClose={() => setPresetDialog(null)} onSubmit={applyPreset} />}
  </div>
}

function ApiKeyForm({ busy, run }) {
  const [saved, setSaved] = useState(null)
  const [key, setKey] = useState('')
  useEffect(() => { bridge.hasApiKey().then(setSaved).catch(() => setSaved(false)) }, [])
  return <form className="api-key" onSubmit={event => {
    event.preventDefault()
    run(async () => { await bridge.setApiKey(key); setKey(''); setSaved(true) })
  }}>
    <label>Ключ Anthropic API<input type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)}
      placeholder="sk-ant-…" /></label>
    <p className="muted" role="status">{saved === null ? 'Проверяем ключ…' : saved ? 'Ключ сохранён' : 'Ключ не задан'}</p>
    <div className="actions">
      <button disabled={busy || !key.trim()}>Сохранить ключ</button>
      <button type="button" disabled={busy || !saved} onClick={() => run(async () => { await bridge.clearApiKey(); setSaved(false) })}>Удалить ключ</button>
    </div>
  </form>
}

function BriefForm({ initial, busy, onSave }) {
  const [text, setText] = useState(initial)
  return <section className="brief"><form onSubmit={event => { event.preventDefault(); onSave(text) }}>
    <label><h2>Задание для Claude</h2><textarea maxLength={4000} rows={4} value={text} onChange={event => setText(event.target.value)}
      placeholder="Что хочет клиент: стиль, где титры, какие приёмы и на каких секундах." /></label>
    <button disabled={busy || text === initial}>Сохранить задание</button>
  </form></section>
}

function ProjectDialog({ kind, project, busy, error, onClose, onTrash, onSubmit }) {
  const modal = useRef(null)
  useEffect(() => {
    const dialog = modal.current
    const opener = document.activeElement
    dialog.showModal()
    dialog.querySelector('[data-dialog-focus]')?.focus()
    return () => {
      dialog.close()
      if (opener?.isConnected) opener.focus()
    }
  }, [])

  const removing = kind === 'trash'
  const creating = kind === 'create'
  const titles = { create: 'Новый проект', rename: 'Настройки проекта', trash: 'Переместить в корзину?' }
  return <dialog className="project-dialog" ref={modal} aria-labelledby="project-dialog-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={event => {
      event.preventDefault()
      const title = removing ? undefined : new FormData(event.currentTarget).get('title').trim()
      if (removing || title) onSubmit(title)
    }}>
      <h2 id="project-dialog-title">{titles[kind]}</h2>
      {removing ? <p>Проект «{project.title}» исчезнет из списка у всех участников.
        Его можно восстановить вместе с версиями и комментариями.</p> :
        <label>Название проекта<input name="title" data-dialog-focus defaultValue={creating ? '' : project.title}
          maxLength={100} required /></label>}
      {error && <p className="dialog-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        {kind === 'rename' && <button className="text-button danger-link" type="button" disabled={busy} onClick={onTrash}>Удалить проект…</button>}
        <button className="dialog-cancel" type="button" disabled={busy} data-dialog-focus={removing ? '' : undefined} onClick={onClose}>Отмена</button>
        <button className={removing ? 'danger-button' : 'primary'} type="submit" disabled={busy}>
          {removing ? 'Переместить в корзину' : creating ? 'Создать' : 'Сохранить название'}
        </button>
      </div>
    </form>
  </dialog>
}

function Brand() {
  return <div className="brand"><span className="brand-icon">{icon('M4 7h16v12H4zM4 7l2-4h16l-2 4M8 7l2-4m4 4 2-4', 22)}</span>
    <span>Production <b>Studio</b></span></div>
}
