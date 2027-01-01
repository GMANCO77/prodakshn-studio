// Dev-only: the Studio web UI with a fake /api/v1 so every screen can be looked at (npm run ui:mock, port 5199).
// Data lives in memory and resets on restart. vite.config.mjs does not import this file, so builds never contain it.
import tailwindcss from '@tailwindcss/vite'
import { revision } from '../../packages/contracts/revision.mjs'
import { looks } from '../../packages/contracts/looks.mjs'
import { styleLibrary } from './server/style-library.mjs'
import { appVersion } from '../../packages/contracts/app-version.mjs'
import { sourceAsset } from '../../packages/contracts/source-media.mjs'

const now = Date.now()
const ago = minutes => new Date(now - minutes * 60000).toISOString()
const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const engine = 'c'.repeat(40)

const review = uid(1), building = uid(2), final = uid(3), empty = uid(4), long = uid(5)
// Revision ids live in their own id range ('9000-...'): one per (project number, version number).
const projectNumber = new Map([[review, 1], [building, 2], [final, 3], [empty, 4], [long, 5]])
const rev = (project, n) => '00000000-0000-4000-9000-' + String(projectNumber.get(project) * 100 + n).padStart(12, '0')
let nextProject = 100 // counter for projects created through the API; never reused
const diagnosticEvents = new Map([[
  uid(501), { schema_version: 1, event_id: uid(501), timestamp: ago(2), component: 'worker',
    level: 'WARN', event: 'source.check.observed', session_id: uid(502), sequence: 1,
    project_id: building, attributes: { status: 'waiting', platform: 'darwin' } }
]])

const state = {
  sourceChecksEnabled: true,
  displayName: 'Автор',
  projects: [
    { id: review, title: 'Ведущая — рост подписчиков ×3', brief: 'Стиль VOX. На 0:12 крупная цифра «×3». Титры снизу, без эмодзи.' },
    { id: building, title: 'Кофейня «Пример» — рилс на открытие', brief: '' },
    { id: final, title: 'Подкаст: выпуск 14, нарезка', brief: 'Нарезка на три ролика по 45 секунд.' },
    { id: empty, title: 'Новый клиент — знакомство', brief: '' },
    { id: long, title: 'Большой разбор рынка недвижимости за последний квартал: ставки, спрос, новостройки и что делать покупателю', brief: '' }
  ],
  trash: [{ id: uid(6), title: 'Тест старого движка', archived_at: ago(3000) }],
  revisions: [
    { id: rev(review, 3), project_id: review, author_name: 'Монтажёр', created_at: ago(12), engineReleaseId: engine },
    { id: rev(review, 2), project_id: review, author_name: 'Автор', created_at: ago(95), engineReleaseId: engine },
    { id: rev(review, 1), project_id: review, author_name: 'Редактор', created_at: ago(1440), engineReleaseId: engine },
    { id: rev(building, 1), project_id: building, author_name: 'Монтажёр', created_at: ago(4), engineReleaseId: engine },
    { id: rev(final, 2), project_id: final, author_name: 'Монтажёр', created_at: ago(300), engineReleaseId: engine },
    { id: rev(final, 1), project_id: final, author_name: 'Автор', created_at: ago(2880), engineReleaseId: engine },
    { id: rev(long, 1), project_id: long, author_name: 'Монтажёр', created_at: ago(60), engineReleaseId: engine }
  ],
  sources: [{ project_id: building, status: 'ready', asset: { id: uid(900), path: 'Кофейня/открытие.mp4', size: 1, sha256: 'a'.repeat(64) },
    checks: [{ workerId: uid(801), status: 'waiting' }, { workerId: uid(802), status: 'ready' }] }],
  jobs: [
    { revision_id: rev(review, 3), profile: 'preview', state: 'succeeded' },
    { revision_id: rev(review, 2), profile: 'preview', state: 'succeeded' },
    { revision_id: rev(building, 1), profile: 'preview', state: 'running', phase: 'rendering', percent: 62, worker_name: 'Windows автора' },
    { revision_id: rev(final, 2), profile: 'preview', state: 'succeeded' },
    { revision_id: rev(final, 2), profile: 'final', state: 'succeeded' },
    { revision_id: rev(long, 1), profile: 'preview', state: 'succeeded' }
  ],
  artifacts: [
    { id: 'art-review-3', revision_id: rev(review, 3), profile: 'preview', duration_ms: 2800 },
    { id: 'art-review-2', revision_id: rev(review, 2), profile: 'preview', duration_ms: 2800 },
    { id: 'art-final-prev', revision_id: rev(final, 2), profile: 'preview', duration_ms: 2800 },
    { id: 'art-final', revision_id: rev(final, 2), profile: 'final', drive_id: null },
    { id: 'art-long', revision_id: rev(long, 1), profile: 'preview', duration_ms: 2800 }
  ],
  comments: [
    { id: 'c1', revision_id: rev(review, 3), time_ms: 700, author_name: 'Ведущая', created_at: ago(10),
      text: 'Цифру можно крупнее и подержать на секунду дольше.' },
    { id: 'c2', revision_id: rev(review, 3), time_ms: 1900, author_name: 'Автор', created_at: ago(8),
      text: 'Тут пауза затянута, подрежь.' }
  ],
  presetsEnabled: true,
  stylesEnabled: true
}

// The mock preview (demo/preview.mp4) is 2.8 s long, so the map fits in 2.8 s too:
// two pieces of 1.2 s and 1.6 s, and the comments above sit inside the video.
const saved = new Map() // versions made on the styles screen
const revisionBody = id => saved.get(id) ?? ({
  schemaVersion: 1,
  projectId: state.revisions.find(item => item.id === id)?.project_id ?? review,
  parentRevisionId: null, engineReleaseId: engine, compositionId: 'studio-vox', look: looks[1].look, format: '9:16', mix: { voice: true },
  sourceAssetId: uid(900), transcriptAssetId: null,
  assets: [{ id: uid(900), path: 'source.mp4', sha256: 'a'.repeat(64), size: 1 }],
  cut: { segments: [{ start: 0, end: 1.2 }, { start: 2, end: 3.6, note: 'убрана пауза' }], words_per_caption: 3, replacements: {} },
  captions: [
    { startMs: 100, endMs: 900, anchor: 'timeline', text: 'Всем привет' },
    { startMs: 900, endMs: 1700, anchor: 'timeline', text: 'Сегодня про рост подписчиков' },
    { startMs: 1900, endMs: 2700, anchor: 'timeline', text: 'Втрое за три месяца' }
  ],
  inserts: [
    { startMs: 500, endMs: 1300, anchor: 'timeline', text: 'Карта', assetId: null, presetId: 'vox-v08', parameters: { place: [37.62, 55.75], text: 'Москва' } },
    { startMs: 1700, endMs: 2600, anchor: 'timeline', text: '×3', assetId: null, presetId: 'vox-big-number' }
  ],
  audioCues: []
})

const send = (res, value, status = 200) => {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(value))
}
const readBody = req => new Promise(resolve => {
  let text = ''
  req.on('data', chunk => { text += chunk })
  req.on('end', () => { try { resolve(JSON.parse(text || '{}')) } catch { resolve({}) } })
})

let signedIn = true
async function handle(req, res, path) {
  const method = req.method
  if (path === 'login') { signedIn = true; return send(res, { accessToken: 'mock-access' }) } // any email and password
  if (path === 'session/end') { signedIn = false; return send(res, { ended: true }) }
  if (path === 'session/refresh') return signedIn ? send(res, { accessToken: 'mock-access' }) : send(res, { error: 'Войди в студию.' }, 401)
  if (path === 'state') {
    const lastSeen = new Date().toISOString()
    const workers = [{ id: uid(801), name: 'Mac редактора', lastSeen, engineReleaseId: engine, canExport: true },
      { id: uid(802), name: 'Windows автора', lastSeen, engineReleaseId: engine, canExport: false }]
    return send(res, { ...state, workers, expectedEngineRelease: engine, diagnosticsEnabled: true, usageEnabled: true, projectPurgeEnabled: true })
  }
  if (path === 'diagnostics/events' && method === 'POST') {
    const { events } = await readBody(req)
    let stored = 0
    for (const event of events ?? []) {
      if (diagnosticEvents.has(event.event_id)) continue
      diagnosticEvents.set(event.event_id, event)
      stored++
    }
    return send(res, { stored, duplicates: (events?.length ?? 0) - stored }, 202)
  }
  if (path === 'diagnostics/recent' && method === 'POST') {
    const { projectId, limit } = await readBody(req)
    const events = [...diagnosticEvents.values()].reverse().filter(event => !projectId || event.project_id === projectId)
    return send(res, { events: events.slice(0, limit ?? 100) })
  }
  if (path === 'computers') return send(res, { latestVersion: appVersion,
    programs: [{ id: uid(811), platform: 'win32', version: appVersion, seenAt: ago(3), builderRelease: engine },
      { id: uid(812), platform: 'darwin', version: '0.18.1', seenAt: ago(150), builderRelease: 'd'.repeat(40) }],
    builders: [{ id: uid(803), name: 'Mac редактора', enabled: false, lastSeen: ago(7200), engineReleaseId: 'd'.repeat(40) },
      { id: uid(802), name: 'Windows автора', enabled: true, lastSeen: new Date().toISOString(), engineReleaseId: engine }] })
  if (path === 'usage') {
    const totals = [[6, 9.1], [5, 9.15], [4, 9.75], [2, 10.1], [1, 11.0], [0, 11.36]]
    const spending = totals.map(([days, total]) => ({ at: new Date(Date.now() - days * 864e5 - 6e4).toISOString(), total }))
    return send(res, { money: { left: 13.64, spent: 11.36 }, databaseBytes: 28487541, fileBytes: 56561953, files: 23, connections: 11,
      maxConnections: 60, spending, limits: { databaseBytes: 500 * 1024 ** 2, fileBytes: 1024 ** 3 } })
  }
  if (path === 'styles/library') return send(res, styleLibrary)
  const applyRoute = /^projects\/([^/]+)\/presets\/apply$/.exec(path)
  if (applyRoute && method === 'POST') {
    const { baseRevisionId, operationId: _operation, styleId, look, format, assets: _assets, ...insert } = await readBody(req)
    const base = revisionBody(baseRevisionId)
    const next = styleId || look ? { ...base, look, styleId } : format ? { ...base, format } :
      { ...base, inserts: [...base.inserts, { text: insert.presetId, anchor: 'timeline', ...insert }] }
    try {
      const body = revision(JSON.parse(JSON.stringify(next)))
      const id = uid(nextProject++)
      saved.set(id, body)
      const old = state.revisions.find(item => item.id === baseRevisionId)
      state.revisions.unshift({ ...old, id, created_at: new Date().toISOString() })
      return send(res, { revisionId: id }, 201)
    } catch (error) { return send(res, { error: error.message }, 400) }
  }
  if (/^artifacts\/[^/]+\/play$/.test(path)) return send(res, { url: './demo/preview.mp4' })
  const revisionRoute = /^revisions\/([^/]+)$/.exec(path)
  if (revisionRoute && method === 'GET') return send(res, { revision: revisionBody(revisionRoute[1]) })
  const renderRoute = /^revisions\/([^/]+)\/render$/.exec(path)
  if (renderRoute && method === 'POST') {
    const { profile } = await readBody(req)
    state.jobs.push({ revision_id: renderRoute[1], profile, state: 'queued' })
    return send(res, { queued: true })
  }
  const commentRoute = /^revisions\/([^/]+)\/comments$/.exec(path)
  if (commentRoute && method === 'POST') {
    const data = await readBody(req)
    const comment = { id: 'c' + (state.comments.length + 1), revision_id: commentRoute[1], time_ms: data.timeMs,
      author_name: state.displayName, created_at: new Date().toISOString(), text: data.text }
    state.comments.push(comment)
    return send(res, comment, 201)
  }
  if (path === 'projects' && method === 'POST') {
    const data = await readBody(req)
    const project = { id: uid(nextProject++), title: String(data.title ?? '').trim(), brief: '' }
    state.projects.unshift(project)
    return send(res, { id: project.id, title: project.title }, 201)
  }
  const sourceRoute = /^projects\/([^/]+)\/source$/.exec(path)
  if (sourceRoute && method === 'POST') {
    const saved = { project_id: sourceRoute[1], asset: sourceAsset(await readBody(req)), status: 'waiting', checks: [] }
    state.sources.unshift(saved)
    return send(res, saved, 201)
  }
  const briefRoute = /^projects\/([^/]+)\/brief$/.exec(path)
  if (briefRoute && method === 'POST') {
    const data = await readBody(req)
    const project = state.projects.find(item => item.id === briefRoute[1])
    if (project) project.brief = data.brief ?? ''
    return send(res, { id: briefRoute[1], brief: project?.brief ?? '' })
  }
  const purgeRoute = /^projects\/([^/]+)\/purge$/.exec(path)
  if (purgeRoute && method === 'POST') {
    const id = purgeRoute[1]
    const data = await readBody(req)
    const archived = state.trash.find(item => item.id === id)
    if (!archived || data.confirm !== true || data.archivedAt !== archived.archived_at) {
      return send(res, { error: 'Подтверди удаление проекта из корзины.' }, 400)
    }
    const revs = new Set(state.revisions.filter(item => item.project_id === id).map(item => item.id))
    for (const key of ['jobs', 'artifacts', 'comments']) {
      state[key] = state[key].filter(item => !revs.has(item.revision_id))
    }
    state.revisions = state.revisions.filter(item => !revs.has(item.id))
    state.trash = state.trash.filter(item => item.id !== id)
    return send(res, { id, purged: true, alreadyDeleted: false, previewCleanupPending: 0 })
  }
  if (path === 'trash/preview-cleanup' && method === 'POST') {
    const data = await readBody(req)
    if (data.confirm !== true) return send(res, { error: 'Подтверди очистку.' }, 400)
    return send(res, { status: 'empty', pending: 0 })
  }
  const changeRoute = /^projects\/([^/]+)\/(rename|trash|restore)$/.exec(path)
  if (changeRoute && method === 'POST') {
    const [, id, action] = changeRoute
    const data = await readBody(req)
    const active = state.projects.find(item => item.id === id)
    const archived = state.trash.find(item => item.id === id)
    if (action === 'rename' && active) active.title = String(data.title).trim()
    if (action === 'trash' && active) {
      const result = { id, title: active.title, archived_at: new Date().toISOString() }
      state.projects = state.projects.filter(item => item !== active)
      state.trash.unshift({ ...active, ...result })
      return send(res, result)
    }
    if (action === 'restore' && archived) {
      state.trash = state.trash.filter(item => item !== archived)
      state.projects.unshift({ id, title: archived.title, brief: archived.brief ?? '' })
    }
    const project = active ?? archived
    return send(res, { id, title: project?.title ?? '', archived_at: null })
  }
  return send(res, { error: 'mock: ' + method + ' ' + path }, 404)
}

export default {
  base: './',
  resolve: { dedupe: ['react', 'react-dom'] },
  esbuild: { jsx: 'automatic' },
  server: { port: 5199, strictPort: true, fs: { allow: ['.', '../../packages', '../../node_modules', 'node_modules'] } },
  plugins: [tailwindcss(), {
    name: 'mock-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url.startsWith('/api/v1/')) return next()
        handle(req, res, req.url.slice(8).split('?')[0].replace(/\/$/, '')).catch(() => send(res, { error: 'mock failed' }, 500))
      })
    }
  }]
}
