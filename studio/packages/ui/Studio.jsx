import { useEffect, useRef, useState } from 'react'
import { withCurrentEngine } from '../contracts/engine.mjs'
import { revision } from '../contracts/revision.mjs'
import { sourceOf } from '../contracts/source-media.mjs'
import { PresetCatalog, PresetDialog } from './Presets.jsx'
import { archiveWithReadback, versionDetails } from './model.mjs'
import { Brand, date, onlineWorkers, projectHref } from './parts.jsx'
import { Player } from './Player.jsx'
import { ProjectsHome } from './ProjectsHome.jsx'
import { ProjectView } from './ProjectView.jsx'
import { ReviewPanel } from './ReviewPanel.jsx'
import { Sidebar } from './Sidebar.jsx'
import { DiagnosticCenter } from './DiagnosticCenter.jsx'
import { AboutStudio } from './AboutStudio.jsx'
import { Workshop } from './Workshop.jsx'
import { buildHeader, diagnosticBuildId, StudioTransportError, traceHeader } from '../observability/request.mjs'
import { diagnosticTraceId } from '../contracts/diagnostic-event.mjs'

const bridge = globalThis.studioDesktop
const empty = { projects: [], trash: [], revisions: [], jobs: [], artifacts: [], comments: [], workers: [], sources: [] }

function readSession() {
  try { return JSON.parse(sessionStorage.getItem('prodakshn-studio-session') ?? 'null') } catch { return null }
}

function sourceStatus(status, workerOnline) {
  if (status === 'ready') return 'Исходник готов на Mac'
  if (!workerOnline) return 'Mac не в сети. Проверка продолжится после подключения.'
  if (status === 'checking') return 'Проверяем исходник на Mac'
  if (status === 'changed') return 'Файл на Mac отличается. Проверь исходник в общей папке.'
  if (status === 'unavailable') return 'Mac не смог прочитать файл. Проверь общую папку Google Drive на Mac.'
  return 'Ждём синхронизацию исходника с Mac'
}

export function Studio({ request = globalThis.fetch, diagnostics, webBuild } = {}) {
  const [origin, setOrigin] = useState(bridge ? null : '')
  const [configuration, setConfiguration] = useState(false)
  const [appInfo, setAppInfo] = useState(null)
  const [mediaFolder, setMediaFolder] = useState('')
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
  const [query, setQuery] = useState('')
  const stateGeneration = useRef(0)
  const playerControl = useRef(null) // { seek(ms) } from the Player
  const commentRef = useRef(null)
  const reviewControl = useRef(null) // { focusComment() } from the ReviewPanel
  const [loadedMap, setLoadedMap] = useState(null)
  const [localSource, setLocalSource] = useState(null)
  const [importProgress, setImportProgress] = useState(null)

  function setLogin(next) {
    sessionRef.current = next
    setSession(next)
    if (!next) {
      diagnostics?.clear()
      stateGeneration.current++
      setData(empty)
      setSync('loading')
      setProjectDialog(null)
      setPresetDialog(null)
      setLocalSource(null)
      setImportProgress(null)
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
    let response
    try {
      response = bridge ? await bridge.request(pathname, { method, body: payload, authorization }) :
        await request('/api/v1/' + pathname, {
          method, cache: 'no-store', headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
          body: payload
        })
    } catch (error) {
      if (error instanceof StudioTransportError) throw error
      if (!bridge || /fetch failed/i.test(error.message)) throw new StudioTransportError()
      throw error
    }
    if (response.transportFailure) throw new StudioTransportError(response.traceId)
    const trace = diagnosticTraceId(bridge ? response.traceId : response.headers?.get(traceHeader))
    const value = bridge ? response.data : await response.json().catch(error => {
      if (!response.ok || error.name === 'SyntaxError') return {}
      throw new StudioTransportError(trace)
    })
    if (response.status === 401 && !anonymous && retry && sessionRef.current?.refreshToken) {
      refreshRef.current ??= http('session/refresh', { method: 'POST', anonymous: true, body: {
        refreshToken: sessionRef.current.refreshToken
      } }).then(setLogin).catch(failure => { setLogin(null); throw failure }).finally(() => { refreshRef.current = null })
      await refreshRef.current
      return http(pathname, { ...options, retry: false })
    }
    if (response.status === 401 && !anonymous) setLogin(null)
    if (!response.ok) {
      const message = value?.error ?? 'Студия недоступна.'
      throw new Error(response.status >= 500 && trace ? message + ' Код запроса ' + trace + '.' : message)
    }
    if (pathname === 'state') {
      const apiBuild = diagnosticBuildId(bridge ? response.apiBuild : response.headers?.get(buildHeader))
      return { ...value, apiBuild }
    }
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
    bridge?.getMediaFolder?.().then(setMediaFolder).catch(() => {})
    bridge?.getAppInfo?.().then(setAppInfo).catch(() => {})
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

  // Routes: '' or '#/' — all projects; '#/<id>[/<rev>]' — project; '#/trash'; '#/presets[/<id>[/<rev>]]'.
  const sections = bridge?.workshop ? ['trash', 'presets', 'diagnostics', 'workshop'] : ['trash', 'presets', 'diagnostics']
  const route = sections.includes(path[0]) ? path[0] : path[0] ? 'project' : 'home'
  const showingCatalog = route === 'presets'
  const trash = data.trash ?? []
  const projectId = showingCatalog ? path[1] : route === 'project' ? path[0] : undefined
  const project = projectId ? data.projects.find(item => item.id === projectId) : undefined
  // Once projects have loaded, an unknown '#/<id>' is the home page everywhere (main and sidebar).
  const view = route === 'project' && !project && sync !== 'loading' ? 'home' : route
  const versions = data.revisions.filter(item => item.project_id === project?.id)
  const selected = showingCatalog && path[2] ? versions.find(item => item.id === path[2]) :
    versions.find(item => item.id === path[1]) ?? versions[0]
  const details = versionDetails(data, selected?.id)
  const { artifact, final, preview, finalJob, notes } = details
  // The edit map of the selected version (cut, inserts, captions, style); null until loaded or if loading failed.
  const revisionMap = loadedMap && loadedMap.id === selected?.id ? loadedMap.revision : null
  const note = notesDraft[selected?.id] ?? ''
  const setNote = value => setNotesDraft(current => ({ ...current, [selected.id]: value }))
  const online = onlineWorkers(data.workers)
  const worker = online[0]
  const sources = (data.sources ?? []).filter(item => item.project_id === project?.id)
  const localAsset = localSource?.projectId === project?.id ? localSource?.asset : null
  const currentAsset = selected ? sourceOf(revisionMap) : localAsset
  const registeredSource = currentAsset
    ? sources.find(item => item.asset.id === currentAsset.id)
    : selected ? null : sources[0]
  const unsentSource = !selected && data.sourceChecksEnabled && localAsset && !registeredSource
  const sourceWait = registeredSource && registeredSource.status !== 'ready'
  const progress = importProgress?.projectId === project?.id ? importProgress : null
  const wrongEngine = worker && selected?.engineReleaseId &&
    !online.some(item => item.engineReleaseId === selected.engineReleaseId)
  const queuedHint = !worker ? 'Mac не в сети. Сборка начнётся, когда он подключится.' :
    wrongEngine ? 'Версия собрана для другого движка. Нажми „Пересобрать на текущем движке“.' :
    sourceWait ? 'Сборка начнётся после проверки исходника на Mac.' : 'Задание в очереди.'

  useEffect(() => {
    if (bridge?.onSourceProgress) return bridge.onSourceProgress(setImportProgress)
  }, [])

  useEffect(() => {
    let active = true
    if (bridge && project?.id && !selected) bridge.loadDraft(project.id, true).then(draft => {
      if (active && draft) setLocalSource({ projectId: project.id, asset: sourceOf(draft) })
    }).catch(() => {})
    return () => { active = false }
  }, [project?.id, Boolean(selected), origin])

  useEffect(() => {
    let current = true
    setPlayback('')
    setPlayerTime(0)
    if (artifact) http('artifacts/' + artifact.id + '/play').then(value => {
      if (current) setPlayback(value.url)
    }).catch(failure => { if (current) setError(failure.message) })
    return () => { current = false }
  }, [artifact?.id, origin])

  useEffect(() => {
    let current = true
    setLoadedMap(null)
    if (selected) http('revisions/' + selected.id).then(value => {
      if (current) setLoadedMap({ id: selected.id, revision: value.revision ?? null })
    }).catch(() => {}) // without the map the player just hides the mini-timeline
    return () => { current = false }
  }, [selected?.id, origin])

  function select(projectId, rev) { location.hash = projectHref(projectId, rev) }

  function showProjectDialog(kind, item = project) {
    setProjectError('')
    setProjectDialog({ kind, project: item })
  }

  async function updateProject(kind, item, title) {
    if (kind !== 'restore') setProjectError('')
    await run(async () => {
      const route = kind === 'create' ? 'projects' : 'projects/' + item.id + '/' + kind
      const body = kind === 'purge' ? { confirm: true, archivedAt: item.archived_at } : title === undefined ? undefined : { title }
      const submit = () => http(route, { method: 'POST', body })
      const result = kind === 'trash' ? await archiveWithReadback(submit, () => http('state'), item.id) : await submit()
      if (kind === 'purge' && (result?.purged !== true || result.id !== item.id)) throw new Error('Сервер не подтвердил удаление проекта.')
      stateGeneration.current++
      setData(current => {
        const without = entries => entries.filter(entry => entry.id !== result.id)
        const active = current.projects
        const archived = without(current.trash ?? [])
        if (kind === 'trash') return { ...current, projects: without(active), trash: [result, ...archived] }
        if (kind === 'purge') return { ...current, projects: without(active), trash: archived }
        if (kind === 'rename') {
          return { ...current, projects: active.map(entry => entry.id === result.id ? { ...entry, title: result.title } : entry) }
        }
        return { ...current, projects: [{ id: result.id, title: result.title ?? title }, ...without(active)], trash: archived }
      })
      setProjectDialog(null)
      if (kind === 'trash' || kind === 'purge') select('trash')
      else if (kind !== 'rename') select(result.id)
      const messages = { create: 'Проект создан.', rename: 'Название обновлено.',
        trash: 'Проект перемещён в корзину.', restore: 'Проект восстановлен.',
        purge: result.previewCleanupPending ? 'Проект удалён. Превью ожидают отложенной очистки.' : 'Проект удалён навсегда.' }
      setMessage(messages[kind])
      await refreshStudio().catch(() => {})
    }, kind === 'restore' ? setError : setProjectError)
  }

  async function cleanupPurgedPreviews() {
    await run(async () => {
      const result = await http('trash/preview-cleanup', { method: 'POST', body: { confirm: true } })
      const messages = {
        empty: 'Нет оставшихся превью удалённых проектов.',
        waiting: 'Сейчас нет групп превью, готовых к очистке. В очереди: ' + result.pending + '.',
        pending: 'Проверка очистки выполнена. Осталось групп превью: ' + result.pending + '. Повтори при необходимости.'
      }
      setMessage(messages[result.status] ?? 'Статус очистки неизвестен.')
    })
  }

  async function openClaude() {
    if (selected) {
      const value = await http('revisions/' + selected.id)
      if (await bridge.openClaude({ projectId: project.id, parentId: selected.id, draft: value.revision }) === false) return
    } else {
      await prepareFirstDraft()
      if (await bridge.openClaude({ projectId: project.id, parentId: null }) === false) return
    }
    setMessage('Проект открыт. После правки сохрани версию в студии.')
  }
  async function saveVersion(fromFile) {
    const source = fromFile ?? await (selected ? bridge.loadDraft(project.id) : prepareFirstDraft())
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
  async function addSource() {
    try {
      const { engineReleaseId } = withCurrentEngine({}, data.workers)
      const draft = await bridge.addSource(project.id, engineReleaseId)
      if (!draft) return
      const asset = sourceOf(draft)
      setLocalSource({ projectId: project.id, asset })
      await registerSource(asset)
      setMessage('Исходник добавлен.')
    } finally {
      setImportProgress(null)
    }
  }
  async function registerSource(asset) {
    if (!data.sourceChecksEnabled || sources.some(item => item.asset.id === asset.id)) return
    const saved = await http('projects/' + project.id + '/source', { method: 'POST', body: asset })
    stateGeneration.current++
    setData(current => ({ ...current, sources: [saved, ...(current.sources ?? []).filter(item =>
      item.project_id !== saved.project_id || item.asset.id !== saved.asset.id)] }))
  }
  async function prepareFirstDraft() {
    let draft = await bridge.loadDraft(project.id, true)
    if (!draft && registeredSource) {
      const { engineReleaseId } = withCurrentEngine({}, data.workers)
      draft = await bridge.useProjectSource(project.id, engineReleaseId, registeredSource.asset)
    }
    if (!draft) throw new Error('Сначала добавь исходник или открой сохранённую версию.')
    const asset = sourceOf(draft)
    if (asset) await registerSource(asset)
    return draft
  }
  async function importMap(file) {
    if (file.size > 256000) throw new Error('Монтажная карта слишком большая.')
    await saveVersion(JSON.parse(await file.text()))
  }
  async function addComment() {
    await http('revisions/' + selected.id + '/comments', { method: 'POST', body: { timeMs: playerTime, text: note } })
    setNote('')
    await refreshStudio().catch(() => {})
  }
  async function saveBrief(text) {
    await http('projects/' + project.id + '/brief', { method: 'POST', body: { brief: text } })
    setMessage('Задание сохранено.')
    await refreshStudio().catch(() => {})
  }
  function openSettings() { showProjectDialog('rename') }
  function sharedDraft(action) {
    return run(async () => {
      const result = await bridge.syncDraft(project.id, action)
      if (result.status === 'opened') {
        setLocalSource({ projectId: project.id, asset: sourceOf(result.revision) })
        setMessage('Общий черновик открыт. Версия черновика ' + result.generation + '.')
        await bridge.openClaude({ projectId: project.id, parentId: null })
      }
      if (result.status === 'saved') setMessage('Общий черновик сохранён. Версия черновика ' + result.generation + '.')
      if (result.status === 'missing') setMessage('У проекта пока нет общего черновика.')
    })
  }

  const actions = {
    saveSharedDraft: () => sharedDraft('push'),
    openSharedDraft: () => sharedDraft('pull'),
    openClaude: () => run(openClaude),
    saveVersion: () => run(() => saveVersion()),
    addSource: () => run(addSource),
    registerSource: () => run(() => registerSource(localAsset)),
    importMap: file => run(() => importMap(file)),
    build: profile => run(() => build(profile)),
    rebuild: () => run(rebuild),
    saveBrief: text => run(() => saveBrief(text)),
    addComment: () => run(addComment),
    openSettings,
  }
  const rebuildButton = wrongEngine &&
    <button className="outline-button" disabled={busy} onClick={actions.rebuild}>Пересобрать на текущем движке</button>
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
        <button className="cream-button" disabled={busy}>Подключить</button>
        {session && <button type="button" className="text-button" onClick={() => setConfiguration(false)}>Назад к проектам</button>}</form> :
        <form onSubmit={event => {
          event.preventDefault()
          const values = new FormData(event.currentTarget)
          run(async () => setLogin(await http('login', { method: 'POST', anonymous: true,
            body: { email: values.get('email'), password: values.get('password') } })))
        }}>
          <label>Почта<input name="email" type="email" autoComplete="username" required /></label>
          <label>Пароль<input name="password" type="password" autoComplete="current-password" required /></label>
          <button className="cream-button" disabled={busy || origin === null}>{busy ? 'Подключаемся…' : 'Войти'}</button>
        </form>}
      {configuration && bridge?.pickMediaFolder && session && <div>
        {mediaFolder && <p>{mediaFolder}</p>}
        <button type="button" className="text-button" disabled={busy}
          onClick={() => run(async () => setMediaFolder(await bridge.pickMediaFolder()))}>Изменить общую папку медиа</button>
      </div>}
      {bridge && !configuration && <button className="text-button" onClick={() => setConfiguration(true)}>Изменить адрес студии</button>}
      <AboutStudio appInfo={appInfo} />
    </div>
  </div>

  return <div className="app-shell">
    <Sidebar data={data} current={{ view, projectId: project?.id, revisionId: selected?.id }} sync={sync}
      query={query} setQuery={setQuery} busy={busy} bridge={bridge} appInfo={appInfo}
      onCreate={() => showProjectDialog('create')} onSettings={() => setConfiguration(true)}
      onSignOut={() => { bridge?.signOut().catch(() => {}); setLogin(null) }} />
    <main>
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="live-region" role="status">{message && <p className="notice">{message}</p>}</div>
      {showingCatalog ? <PresetCatalog available={data.presetsEnabled && sync === 'ready'} stylesAvailable={data.stylesEnabled && sync === 'ready'} sync={sync}
        project={project} selected={selected} onApply={openPreset} readLibrary={() => http('styles/library')} /> :
        view === 'workshop' ? <Workshop bridge={bridge.workshop} /> :
        sync === 'loading' ? <section className="studio-loading" aria-busy="true">
        <p role="status">Загружаем проекты…</p><div aria-hidden="true" />
      </section> : view === 'diagnostics' && data.diagnosticsEnabled ?
        <DiagnosticCenter projects={data.projects} trash={trash} workers={data.workers} request={http}
          appInfo={appInfo} webBuild={bridge ? undefined : webBuild} apiBuild={data.apiBuild} expectedEngineRelease={data.expectedEngineRelease}
          localSnapshot={bridge?.diagnosticSnapshot ?? diagnostics?.snapshot} localComponent={bridge ? 'desktop' : 'web'} /> :
        view === 'trash' ? <section className="trash-view">
        <h1>Корзина</h1>
        {trash.length === 0 ? <p>Здесь будут проекты, которые можно восстановить.</p> :
          <ul>{trash.map(item => <li key={item.id}>
            <div><strong>{item.title}</strong><span>В корзине с {date(item.archived_at)}</span></div>
            <button disabled={busy || sync !== 'ready'} aria-label={'Восстановить ' + item.title}
              onClick={() => updateProject('restore', item)}>Восстановить</button>
            {data.projectPurgeEnabled && <button className="danger-button" type="button" disabled={busy || sync !== 'ready'}
              aria-label={'Удалить навсегда ' + item.title} onClick={() => showProjectDialog('purge', item)}>Удалить навсегда</button>}
          </li>)}</ul>}
        {data.projectPurgeEnabled && <div>
          <p>Очистка превью доступна через 24 часа после удаления проекта. Исходники и финалы на Google Drive сохраняются.</p>
          <button type="button" disabled={busy || sync !== 'ready'} onClick={cleanupPurgedPreviews}>Очистить превью удалённых проектов</button>
        </div>}
      </section> : !project ? <ProjectsHome data={data} query={query} sync={sync} busy={busy}
        onCreate={() => showProjectDialog('create')} onRetry={() => run(() => refreshStudio())} /> :
      <ProjectView project={project} versions={versions} selected={selected} titleOf={titleOf} details={details} bridge={bridge}
        sharedDraftEnabled={data.sharedDraftEnabled}
        busy={busy} actions={actions} revisionMap={revisionMap}>
        {progress ? <p className="notice" role="status">
          {progress.phase === 'copying' ? 'Копируем исходник в общую папку' : 'Читаем исходник'} · {progress.percent}%
        </p> : unsentSource ? <p className="notice" role="status">
          Исходник сохранён. <button type="button" className="text-button" disabled={busy}
            onClick={actions.registerSource}>Отправить на проверку Mac</button>
        </p> : registeredSource && <p className="notice" role="status">
          <strong>{registeredSource.asset.path.split('/').at(-1)}</strong> · {sourceStatus(registeredSource.status, Boolean(worker))}
        </p>}
        <div className="workspace">
          <Player playback={playback} artifact={artifact} preview={preview} final={final} finalJob={finalJob}
            status={details.status} selected={selected} titleOf={titleOf} revisionMap={revisionMap} notes={notes}
            queuedHint={queuedHint} rebuildButton={rebuildButton} bridge={bridge} onTime={setPlayerTime}
            controlRef={playerControl} onCommentKey={() => reviewControl.current?.focusComment() ?? false} busy={busy}
            onBuildPreview={() => actions.build('preview')} onExport={() => actions.build('final')}
            onVideoError={() => setError('Превью недоступно. Открой версию повторно или обнови страницу.')} />
          <ReviewPanel project={project} versions={versions} selected={selected} titleOf={titleOf} notes={notes}
            artifact={artifact} playerTime={playerTime} note={note} setNote={setNote} busy={busy} commentRef={commentRef}
            controlRef={reviewControl} onComment={actions.addComment} onSeek={ms => playerControl.current?.seek(ms)} data={data} />
        </div>
      </ProjectView>}
    </main>
    {projectDialog && <ProjectDialog key={projectDialog.kind} {...projectDialog} busy={busy} error={projectError}
      onClose={() => setProjectDialog(null)} onTrash={() => showProjectDialog('trash')}
      onSubmit={title => updateProject(projectDialog.kind, projectDialog.project, title)} />}
    {presetDialog && <PresetDialog {...presetDialog} busy={busy} error={presetError} pickImage={bridge?.pickStyleImage}
      readRevision={id => http('revisions/' + id)} onClose={() => setPresetDialog(null)} onSubmit={applyPreset} />}
  </div>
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

  const purging = kind === 'purge'
  const removing = kind === 'trash' || purging
  const creating = kind === 'create'
  const [confirmed, setConfirmed] = useState(false)
  const titles = { create: 'Новый проект', rename: 'Настройки проекта', trash: 'Переместить в корзину?', purge: 'Удалить проект навсегда?' }
  return <dialog className="project-dialog" ref={modal} aria-labelledby="project-dialog-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={event => {
      event.preventDefault()
      const title = removing ? undefined : new FormData(event.currentTarget).get('title').trim()
      if (busy || (purging && !confirmed)) return
      if (removing || title) onSubmit(title)
    }}>
      <h2 id="project-dialog-title">{titles[kind]}</h2>
      {purging ? <>
        <p>Проект «{project.title}», его монтажные версии, комментарии и задания будут удалены у всех участников. Восстановить проект будет нельзя.</p>
        <p>Превью будут поставлены в очередь отложенной очистки. Исходники и финалы в Google Drive, общие ассеты и локальные черновики останутся.</p>
        <label><input type="checkbox" checked={confirmed} required disabled={busy}
          onChange={event => setConfirmed(event.target.checked)} /> Понимаю, что проект нельзя восстановить.</label>
      </> : removing ? <p>Проект «{project.title}» исчезнет из списка у всех участников.
        Его можно восстановить вместе с версиями и комментариями.</p> :
        <label>Название проекта<input name="title" data-dialog-focus defaultValue={creating ? '' : project.title}
          maxLength={100} required /></label>}
      {error && <p className="dialog-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        {kind === 'rename' && <button className="text-button danger-link" type="button" disabled={busy} onClick={onTrash}>Удалить проект…</button>}
        <button className="dialog-cancel" type="button" disabled={busy} data-dialog-focus={removing ? '' : undefined} onClick={onClose}>Отмена</button>
        <button className={removing ? 'danger-button' : 'cream-button'} type="submit" disabled={busy || (purging && !confirmed)}>
          {purging ? 'Удалить навсегда' : removing ? 'Переместить в корзину' : creating ? 'Создать' : 'Сохранить название'}
        </button>
      </div>
    </form>
  </dialog>
}
