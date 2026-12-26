import { useEffect, useRef, useState } from 'react'
import { withCurrentEngine } from '../contracts/engine.mjs'
import { revision } from '../contracts/revision.mjs'
import { sourceOf } from '../contracts/source-media.mjs'
import { PresetCatalog, PresetDialog } from './Presets.jsx'
import { archiveWithReadback, freshArtifacts, latestCheck, originalSources, taskTitle, timelineLanes, queueHint, sourceSummary, speechNamesOf, versionDetails, openingStep } from './model.mjs'
import { clearFrames } from './frames.mjs'
import { Brand, date, icon, icons, onlineWorkers, projectHref } from './parts.jsx'
import { Player } from './Player.jsx'
import { ProjectsHome } from './ProjectsHome.jsx'
import { ProjectView } from './ProjectView.jsx'
import { ReviewPanel } from './ReviewPanel.jsx'
import { TopBar } from './TopBar.jsx'
import { Clients } from './Clients.jsx'
import { clientImages, withIds } from '../contracts/client-files.mjs'
import { DiagnosticCenter, sendEvents } from './DiagnosticCenter.jsx'
import { BuilderAlarm } from './BuilderAlarm.jsx'
import { createDelivery } from '../observability/delivery.mjs'
import { readDiagnosticLines } from '../observability/report.mjs'
import { DiagnosticsPage, Usage } from './Usage.jsx'
import { AboutStudio } from './AboutStudio.jsx'
import { Opening } from './Opening.jsx'
import { Workshop } from './Workshop.jsx'
import { buildHeader, diagnosticBuildId, StudioTransportError, traceHeader } from '../observability/request.mjs'
import { diagnosticTraceId } from '../contracts/diagnostic-event.mjs'

import { listenForClicks, play } from './sounds.mjs'
import { sessionRequests } from './session-request.mjs'
const bridge = globalThis.studioDesktop
const noUsage = { value: null, at: null, error: '', busy: false }
const empty = { projects: [], trash: [], revisions: [], jobs: [], artifacts: [], comments: [], workers: [], sources: [] }

// «Выйти» без связи: cookie скриптам не видна, поэтому помним, что её надо стереть, и до этого не входим по ней.
const leaving = {
  key: 'prodakshn-studio-signed-out',
  get() { try { return localStorage.getItem(this.key) !== null } catch { return false } },
  set(on) { try { if (on) localStorage.setItem(this.key, '1'); else localStorage.removeItem(this.key) } catch {} }
}

// Имя клиента в адресе закодировано; испорченный адрес показываем как есть.
const clientName = part => { try { return part && decodeURIComponent(part) } catch { return part } }

// Кольцо живёт отдельно от экранов: вход сменяется студией, а оно не начинается заново.
export function Studio(props) {
  const [step, setStep] = useState(1)
  return <><Workspace {...props} onStep={setStep} /><Opening step={step} /></>
}

function Workspace({ request = globalThis.fetch, diagnostics, webBuild, onStep }) {
  const [origin, setOrigin] = useState(bridge ? null : '')
  const [configuration, setConfiguration] = useState(false)
  const [appInfo, setAppInfo] = useState(null)
  const [mediaFolder, setMediaFolder] = useState('')
  const [session, setSession] = useState(null)
  const [resuming, setResuming] = useState('checking') // 'checking' | 'offline' | null: signing in with the saved session
  const [auth] = useState(() => sessionRequests(null, applySession))
  const setLogin = auth.replace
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
  useEffect(() => { onStep(openingStep({ configuration, resuming, session, sync })) }, [configuration, resuming, session, sync])
  const [stagedId, setStagedId] = useState(null) // the reel on the stage of the home page
  const [pickSource, setPickSource] = useState(null) // a project just made from a task: ask for its video
  const [usage, setUsage] = useState(noUsage)
  const taskOperation = useRef(null)
  const knownArtifacts = useRef(null)
  const stateGeneration = useRef(0)
  const playerControl = useRef(null) // { seek(ms) } from the Player
  const commentRef = useRef(null)
  const reviewControl = useRef(null) // { focusComment() } from the ReviewPanel
  const [loadedMap, setLoadedMap] = useState(null)
  const [localSource, setLocalSource] = useState(null)
  const [importProgress, setImportProgress] = useState(null)

  function applySession(next) {
    setSession(next)
    if (!next) {
      bridge?.signOut().catch(() => {})
      diagnostics?.clear()
      clearFrames()
      setPlayback('')
      setLoadedMap(null)
      setNotesDraft({})
      operationRef.current = null
      stateGeneration.current++
      setData(empty)
      setSync('loading')
      setProjectDialog(null)
      setPresetDialog(null)
      setLocalSource(null)
      setImportProgress(null)
      presetOperation.current = null
      taskOperation.current = null
      knownArtifacts.current = null
      setStagedId(null)
      setPickSource(null)
      setUsage(noUsage)
    }
  }

  const ending = useRef(null) // an unfinished sign-out would erase the cookie of the next sign-in
  const endOnServer = () => ending.current = leaveServer()
  async function leaveServer() {
    try {
      await http('session/end', { method: 'POST', anonymous: true, body: {} })
      leaving.set(false)
    } catch {} // no connection: the next opening tries again before anything else
  }
  function signOut() {
    if (!bridge) leaving.set(true) // the program erases its key itself
    setLogin(null)
    if (!bridge) endOnServer()
  }
  // Opening the studio within 30 days after the password was typed.
  async function resume() {
    setResuming('checking')
    setError('')
    if (leaving.get()) await endOnServer()
    else {
      try { setLogin(await http('session/refresh', { method: 'POST', anonymous: true, body: {} })) } catch (failure) {
        if (![401, 403].includes(failure.status)) return setResuming('offline')
        if (failure.status === 403) setError(failure.message)
      }
    }
    setResuming(null)
  }

  async function send(pathname, { method, payload, authorization }) {
    let response
    try {
      response = bridge ? await bridge.request(pathname, { method, body: payload, authorization, origin }) :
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
    const apiBuild = diagnosticBuildId(bridge ? response.apiBuild : response.headers?.get(buildHeader))
    return { response: { ok: response.ok, status: response.status, apiBuild }, value, trace }
  }

  function http(pathname, options) {
    return auth.http(pathname, options, send)
  }

  async function run(action, onFailure = setError) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      return true
    } catch (failure) {
      onFailure(failure.message.replace(/^Error invoking remote method '[^']*': Error: /, ''))
      return false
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
    try { sessionStorage.removeItem('prodakshn-studio-session') } catch {} // where versions before 0.9 kept both tokens
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    if (origin === null) return
    if (bridge && !origin) setResuming(null)
    else resume()
  }, [origin])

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
  const sections = ['trash', 'presets', 'usage', 'diagnostics', ...(bridge?.workshop ? ['workshop'] : []), ...(bridge?.clients ? ['clients'] : [])]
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
    : selected ? null : originalSources(sources)[0]
  const unsentSource = !selected && data.sourceChecksEnabled && localAsset && !registeredSource
  const progress = importProgress?.projectId === project?.id ? importProgress : null
  const wrongEngine = worker && selected?.engineReleaseId &&
    !online.some(item => item.engineReleaseId === selected.engineReleaseId)
  const hint = profile => queueHint({ profile, engineReleaseId: selected?.engineReleaseId, source: registeredSource, online })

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

  useEffect(() => { if (project?.id) setStagedId(project.id) }, [project?.id])
  useEffect(() => listenForClicks(), [])
  useEffect(() => { if (error || projectError || presetError) play('stop') }, [error, projectError, presetError])

  // A finished build is worth a sound and a line: it often ends while the person is on another screen.
  useEffect(() => {
    if (sync !== 'ready') return
    const [fresh] = freshArtifacts(knownArtifacts.current, data)
    knownArtifacts.current = new Set(data.artifacts.map(item => item.id))
    if (!fresh) return
    play('done')
    setMessage((fresh.profile === 'final' ? 'Финал готов: ' : 'Превью готово: ') + fresh.title)
  }, [data.artifacts, sync])

  // A confirmation leaves by itself; an error stays until it is closed or the next action starts.
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 7000)
    return () => clearTimeout(timer)
  }, [message])

  // Ошибки этой вкладки или программы уходят в общий журнал сами, раз в минуту.
  const localSnapshot = bridge?.diagnosticSnapshot ?? diagnostics?.snapshot
  useEffect(() => {
    if (!session || !data.diagnosticsEnabled || !localSnapshot) return
    const delivery = createDelivery({ send: sendEvents(http) })
    const tick = async () => {
      try { for (const event of readDiagnosticLines(await localSnapshot())) delivery.add(event); await delivery.flush() } catch {}
    }
    const first = setTimeout(tick, 5000)
    const timer = setInterval(tick, 60_000)
    return () => { clearTimeout(first); clearInterval(timer) }
  }, [Boolean(session), data.diagnosticsEnabled])

  // Vercel gives only «всего потрачено», so the server remembers it: an open studio asks once an hour and on this screen.
  async function readUsage() {
    setUsage(current => ({ ...current, busy: true }))
    try {
      const value = await http('usage')
      setUsage({ value, at: new Date(), error: '', busy: false })
    } catch (failure) { setUsage(current => current.busy ? { ...current, error: failure.message, busy: false } : current) }
  }
  useEffect(() => {
    if (!session || !data.usageEnabled) return
    readUsage()
    const timer = setInterval(readUsage, 60 * 60 * 1000)
    return () => clearInterval(timer)
  }, [Boolean(session), data.usageEnabled, view === 'usage'])

  const pageTitle = project?.title ?? { presets: 'Стили и приёмы', trash: 'Корзина', usage: 'Расходы и место', diagnostics: 'Диагностика', workshop: 'Мастерская стилей', clients: 'Клиенты' }[view]
  useEffect(() => { document.title = (session && pageTitle ? pageTitle + ' · ' : '') + 'Продакшн Студио' }, [Boolean(session), pageTitle])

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

  // The task becomes a project with the same text as «Задание». Sent again after a failure, it goes on with the same project.
  async function startFromTask(text) {
    await run(async () => {
      if (taskOperation.current?.text !== text) {
        const created = await http('projects', { method: 'POST', body: { title: taskTitle(text) } })
        taskOperation.current = { text, id: created.id, title: created.title ?? taskTitle(text) }
      }
      const { id, title } = taskOperation.current
      await http('projects/' + id + '/brief', { method: 'POST', body: { brief: text } })
      taskOperation.current = null
      stateGeneration.current++
      setData(current => ({ ...current, projects: [{ id, title, brief: text }, ...current.projects.filter(item => item.id !== id)] }))
      select(id)
      if (bridge) setPickSource(id)
      setMessage('Проект создан, задание сохранено.')
      await refreshStudio().catch(() => {})
    })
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
    const next = revision({ ...withCurrentEngine(source, data.workers, data.expectedEngineRelease), projectId: project.id,
      parentRevisionId: Object.hasOwn(source, 'parentRevisionId') ? source.parentRevisionId : selected?.id ?? null })
    const approved = fromFile == null ? await bridge.reviewDraft(project.id, source) : null
    const snapshot = JSON.stringify(next)
    if (operationRef.current?.snapshot !== snapshot) operationRef.current = { snapshot, id: crypto.randomUUID() }
    const value = await http('projects/' + project.id + '/revisions', { method: 'POST', body: {
      revision: next, operationId: operationRef.current.id, enqueuePreview: true
    } })
    if (approved) await bridge.draftSaved(project.id, source, approved).catch(() => {})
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
    setMessage(profile === 'final' ? 'Собираем финал.' : 'Собираем превью.')
    await refreshStudio().catch(() => {})
  }
  async function addSource() {
    try {
      const { engineReleaseId } = withCurrentEngine({}, data.workers, data.expectedEngineRelease)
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
  // Имена проекта действуют и на новый исходник. Просьба с именами всегда идёт последней: без задания на сборку
  // сервер отдаёт сборщику только самую новую запись проекта (studio_worker_next).
  async function registerSource(asset, names = speechNamesOf(sources)) {
    if (!data.sourceChecksEnabled || sources.some(item => item.asset.id === asset.id)) return false
    await sendSource(asset)
    if (names) await sendSource({ ...asset, id: crypto.randomUUID(), names })
    return true
  }
  async function sendSource(asset) {
    const saved = await http('projects/' + project.id + '/source', { method: 'POST', body: asset })
    stateGeneration.current++
    setData(current => ({ ...current, sources: [saved, ...(current.sources ?? []).filter(item =>
      item.project_id !== saved.project_id || item.asset.id !== saved.asset.id)] }))
  }
  async function prepareFirstDraft() {
    let draft = await bridge.loadDraft(project.id, true)
    if (!draft && registeredSource) {
      const { engineReleaseId } = withCurrentEngine({}, data.workers, data.expectedEngineRelease)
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
  // Сборщик получает тот же файл ещё раз, уже с подсказкой, и расшифровывает речь заново.
  async function saveNames(names) {
    const { id, path, sha256, size } = currentAsset ?? registeredSource.asset
    if (!await registerSource({ id, path, sha256, size }, names)) {
      await sendSource({ id: crypto.randomUUID(), path, sha256, size, names })
    }
    setMessage('Сохранено. Сборщик расшифрует речь заново, новые субтитры будут в следующей версии.')
  }
  // true once it is saved: the field of the layer clears only then
  async function addLayerNote(text) {
    let saved = false
    await run(async () => {
      await http('revisions/' + selected.id + '/comments', { method: 'POST', body: { timeMs: playerTime, text } })
      saved = true
      setMessage('Правка добавлена.')
      await refreshStudio().catch(() => {})
    })
    return saved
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
    buildPreview: () => run(() => build('preview')),
    buildFinal: () => run(() => build('final')),
    rebuild: () => run(rebuild),
    saveBrief: text => run(() => saveBrief(text)),
    saveNames: names => run(() => saveNames(names)),
    addComment: () => note.trim() && !busy && run(addComment),
    openSettings,
  }
  useEffect(() => {
    if (!pickSource || pickSource !== project?.id || busy) return
    setPickSource(null)
    actions.addSource()
  }, [pickSource, project?.id, busy])

  const sourceLine = progress ? <p className="source-line" role="status">
    {progress.phase === 'copying' ? 'Копируем исходник в общую папку' : 'Читаем исходник'}: {progress.percent}%
    <progress max={100} value={progress.percent} aria-hidden="true" />
  </p> : unsentSource ? <p className="source-line" role="status">
    Исходник сохранён, но сборщики о нём ещё не знают. <button type="button" className="link-button" disabled={busy}
      onClick={actions.registerSource}>Отправить на проверку</button>
  </p> : registeredSource && <p className="source-line" role="status">
    <strong>{registeredSource.asset.path.split('/').at(-1)}</strong><span>{sourceSummary(latestCheck(registeredSource, sources), online)}</span>
  </p>
  function titleOf(item) { return 'Версия ' + (versions.length - versions.indexOf(item)) }

  function openPreset(preset) {
    if (!selected) return
    setPresetError('')
    setPresetDialog({ preset, projectId: project.id, projectTitle: project.title,
      versionTitle: titleOf(selected), baseId: selected.id, cursorMs: playerTime })
  }

  const clientAssets = useRef(new WeakMap())
  async function applyPreset(fields) {
    setPresetError('')
    const { baseId, preset, projectId } = presetDialog
    const request = { baseRevisionId: baseId, ...fields, ...(preset.look ? { look: preset.look } : preset.format ? { format: preset.format } :
      preset.wholeVideo ? { styleId: preset.id } : { presetId: preset.id }) }
    const snapshot = JSON.stringify(request)
    if (presetOperation.current?.snapshot !== snapshot) presetOperation.current = { snapshot, id: crypto.randomUUID() }
    await run(async () => {
      // Шрифт и картинки клиента едут вместе со стилем или его рисунком. Повтор запроса должен быть тем же самым, поэтому считаем их один раз.
      const wanted = [preset.look?.fontFile, ...clientImages(fields.sketch)].filter(Boolean)
      if (wanted.length && bridge?.clients && !clientAssets.current.has(preset)) clientAssets.current.set(preset, await bridge.clients.assets(wanted))
      const assets = clientAssets.current.get(preset)
      if (assets) Object.assign(request, { assets }, fields.sketch ? { sketch: withIds(fields.sketch, assets) } : {})
      if (!preset.wholeVideo && fields.endMs <= fields.startMs) throw new Error('Выбери конец вставки после её начала.')
      const value = await http('projects/' + projectId + '/presets/apply', {
        method: 'POST', body: { ...request, operationId: presetOperation.current.id }
      })
      presetOperation.current = null
      setPresetDialog(null)
      preset.onApplied?.()
      select(projectId, value.revisionId)
      await refreshStudio().catch(() => {})
      setMessage(preset.wholeVideo ? (preset.format ? 'Версия с новым форматом сохранена. Сборка в очереди.' : 'Версия с выбранным стилем сохранена. Сборка в очереди.') : 'Версия с пресетом сохранена. Сборка в очереди.')
    }, failure => setPresetError(failure === 'Этот запрос уже использован для другой версии.'
      ? 'Проверь историю версий: этот запрос уже был обработан до обновления движка.' : failure))
  }

  if (!session && !configuration && resuming) return <div className="sign-in">
    <div className="sign-in-panel">
      <Brand />
      {resuming === 'checking' ? null : <>
        <div className="sign-in-title"><h1>Нет связи со студией</h1><p>Проверь интернет и попробуй ещё раз. Входить заново не нужно.</p></div>
        <button className="primary-button" onClick={resume}>Повторить</button>
        <button className="text-button" onClick={() => setResuming(null)}>Войти с паролем</button></>}
    </div>
  </div>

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
        <button className="primary-button" disabled={busy}>Подключить</button>
        {session && <button type="button" className="text-button" onClick={() => setConfiguration(false)}>Назад к проектам</button>}</form> :
        <form onSubmit={event => {
          event.preventDefault()
          const values = new FormData(event.currentTarget)
          run(async () => {
            await ending.current
            const next = await http('login', { method: 'POST', anonymous: true,
              body: { email: values.get('email'), password: values.get('password'), cookie: !bridge } })
            leaving.set(false)
            setLogin(next)
          })
        }}>
          <label>Почта<input name="email" type="email" autoComplete="username" required /></label>
          <label>Пароль<input name="password" type="password" autoComplete="current-password" required /></label>
          <button className="primary-button" disabled={busy || origin === null}>{busy ? 'Подключаемся…' : 'Войти'}</button>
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
    <TopBar data={data} current={{ view, projectId: project?.id, revisionId: selected?.id }} sync={sync} money={usage.value?.money} bridge={bridge} appInfo={appInfo}
      onSettings={() => setConfiguration(true)} onSignOut={signOut} />
    {sync === 'ready' && view !== 'diagnostics' && <BuilderAlarm data={data} bridge={bridge} />}
    <main>
      {showingCatalog ? <PresetCatalog available={data.presetsEnabled && sync === 'ready'} stylesAvailable={data.stylesEnabled && sync === 'ready'} sync={sync}
        project={project} selected={selected} onApply={openPreset} bridge={bridge} readRevision={id => http('revisions/' + id)} readLibrary={() => http('styles/library')} /> :
        view === 'workshop' ? <Workshop bridge={bridge.workshop} /> :
        view === 'clients' ? <Clients bridge={bridge} name={clientName(path[1])} projects={data.projects} /> :
        sync === 'loading' ? <section className="studio-loading" aria-busy="true">
        <p>Загружаем проекты…</p><div aria-hidden="true" />
      </section> : view === 'usage' && data.usageEnabled ?
        <DiagnosticsPage tab="usage" usageEnabled><Usage usage={usage} onReload={readUsage} /></DiagnosticsPage> :
        ['usage', 'diagnostics'].includes(view) && data.diagnosticsEnabled ?
        <DiagnosticsPage tab="diagnostics" usageEnabled={data.usageEnabled}><DiagnosticCenter data={data} bridge={bridge} request={http}
          appInfo={appInfo} webBuild={bridge ? undefined : webBuild} apiBuild={data.apiBuild}
          localSnapshot={localSnapshot} localComponent={bridge ? 'desktop' : 'web'} /></DiagnosticsPage> :
        view === 'trash' ? <section className="page trash-view">
        <h1>Корзина</h1>
        {trash.length === 0 ? <p>Корзина пуста. Удалённые проекты попадают сюда, и их можно восстановить.</p> :
          <ul>{trash.map(item => <li key={item.id}>
            <div><strong>{item.title}</strong><span>В корзине с {date(item.archived_at)}</span></div>
            <button type="button" className="outline-button" disabled={busy || sync !== 'ready'} aria-label={'Восстановить ' + item.title}
              onClick={() => updateProject('restore', item)}>Восстановить</button>
            {data.projectPurgeEnabled && <button className="danger-button" type="button" disabled={busy || sync !== 'ready'}
              aria-label={'Удалить навсегда ' + item.title} onClick={() => showProjectDialog('purge', item)}>Удалить навсегда</button>}
          </li>)}</ul>}
        {data.projectPurgeEnabled && <div className="trash-cleanup">
          <h2>Превью удалённых проектов</h2>
          <p>Через сутки после удаления они стираются сами, когда сборщик свободен. Кнопка стирает их, не дожидаясь сборщика. Исходники и финалы на Google Drive останутся.</p>
          <button type="button" className="outline-button" disabled={busy || sync !== 'ready'} onClick={cleanupPurgedPreviews}>Стереть превью</button>
        </div>}
      </section> : !project ? <ProjectsHome data={data} sync={sync} busy={busy} desktop={Boolean(bridge)}
        stagedId={stagedId} onStage={setStagedId} onTask={startFromTask} onCreate={() => showProjectDialog('create')} onRetry={() => run(() => refreshStudio())}
        readPlayback={id => http('artifacts/' + id + '/play').then(value => value.url)} /> :
      <ProjectView project={project} versions={versions} selected={selected} titleOf={titleOf} details={details} bridge={bridge}
        sharedDraftEnabled={data.sharedDraftEnabled}
        busy={busy} actions={actions} hasSource={Boolean(registeredSource || localAsset)}
        names={data.sourceChecksEnabled && (currentAsset || registeredSource) ? speechNamesOf(sources) : null} wrongEngine={wrongEngine}
        previewHint={hint('preview')} finalHint={hint('final')} source={sourceLine}
        canLayer={Boolean(playback) && timelineLanes(revisionMap).durationMs > 0}>{layered => <>
          <Player playback={playback} artifact={artifact} preview={preview} selected={selected} revisionMap={revisionMap} notes={notes}
            layered={layered} busy={busy} onLayerNote={addLayerNote}
            onTime={setPlayerTime} controlRef={playerControl} onCommentKey={() => reviewControl.current?.focusComment() ?? false}
            onVideoError={() => setError('Превью недоступно. Открой версию повторно или обнови страницу.')} />
          <ReviewPanel project={project} versions={versions} selected={selected} titleOf={titleOf} notes={notes}
            artifact={artifact} playerTime={playerTime} note={note} setNote={setNote} busy={busy} commentRef={commentRef}
            controlRef={reviewControl} onComment={actions.addComment} onSeek={ms => playerControl.current?.seek(ms)} data={data} />
        </>}
      </ProjectView>}
    </main>
    <div className="toasts">
      {error && <p className="toast bad" role="alert"><span>{error}</span>
        <button type="button" className="icon-button" aria-label="Закрыть сообщение" onClick={() => setError('')}>{icon(icons.close, 15)}</button></p>}
      <div className="live-region" role="status">{message && <p className="toast">{message}</p>}</div>
    </div>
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
        <button className={removing ? 'danger-button' : 'primary-button'} type="submit" disabled={busy || (purging && !confirmed)}>
          {purging ? 'Удалить навсегда' : removing ? 'Переместить в корзину' : creating ? 'Создать' : 'Сохранить название'}
        </button>
      </div>
    </form>
  </dialog>
}
