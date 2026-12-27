import { StudioError, revision, uuid, hex, integer, label, timelineDurationMs, isImagePath, placements } from '../../../packages/contracts/revision.mjs'
import { isFontPath } from '../../../packages/contracts/looks.mjs'
import { findPreset } from '../../../packages/contracts/presets.mjs'
import { findTechnique } from '../../../packages/contracts/style-techniques.mjs'
import { findGraphic } from '../../../packages/contracts/graphics.mjs'
import { sketchPreset } from '../../../packages/contracts/sketch.mjs'
import { styleLibrary } from './style-library.mjs'
import { appVersion } from '../../../packages/contracts/app-version.mjs'
import { planLimits } from './gateway.mjs'
import { sourceAsset, sourceResults } from '../../../packages/contracts/source-media.mjs'
import { diagnosticBatch } from './diagnostic-batch.mjs'
import { diagnosticTraceId } from '../../../packages/contracts/diagnostic-event.mjs'

const maxPreview = 50_000_000
const archiveTimestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/

function validArchiveTimestamp(value) {
  if (typeof value !== 'string' || !archiveTimestamp.test(value) || value.startsWith('0000') ||
      !Number.isFinite(Date.parse(value))) return false
  const date = value.slice(0, 10)
  return new Date(date + 'T00:00:00Z').toISOString().startsWith(date + 'T')
}

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}
// Сайт хранит ключ продления в cookie, которую скрипты страницы не видят; программа шлёт его в теле запроса сама.
const cookie = '__Secure-studio-session'
const cookieHeader = (value, seconds) => ({ 'set-cookie': cookie + '=' + encodeURIComponent(value) +
  '; Path=/api/v1/session; Max-Age=' + seconds + '; HttpOnly; Secure; SameSite=Strict' })
function withHeaders(response, headers) {
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value)
  return response
}
// Чужой сайт cookie не получит (SameSite), а этот заголовок браузер подделать не даёт.
function ownPage(request) {
  if (!['same-origin', null].includes(request.headers.get('sec-fetch-site'))) throw new StudioError(403, 'Запрос пришёл с другого сайта.')
}
function storedSession(request) {
  ownPage(request)
  const found = new RegExp('(?:^|;\\s*)' + cookie + '=([^;]*)').exec(request.headers.get('cookie') ?? '')?.[1]
  try { return found ? decodeURIComponent(found) : null } catch { return null }
}
const openSession = ({ accessToken, refreshToken, expiresAt }) => withHeaders(json({ accessToken }),
  cookieHeader(refreshToken, Math.max(0, Math.floor((expiresAt - Date.now()) / 1000))))

async function sessionRoutes(request, path, store) {
  const data = await bodyOf(request)
  if (path === 'login') {
    if (data.cookie === true) ownPage(request)
    if (typeof data.password !== 'string' || !data.password || data.password.length > 256) {
      throw new StudioError(400, 'Введи пароль.')
    }
    const session = await store.login(label(data.email, 'email'), data.password)
    return data.cookie === true ? openSession(session) : json(session)
  }
  const sent = data.refreshToken !== undefined
  const key = sent ? label(data.refreshToken, 'сессия', 512) : storedSession(request)
  if (path === 'session/end') {
    if (key) await store.logout(key)
    return withHeaders(json({ ended: true }), sent ? {} : cookieHeader('', 0))
  }
  if (!key) throw new StudioError(401, 'Войди в студию.')
  if (sent) return json(await store.refresh(key))
  try { return openSession(await store.refresh(key)) } catch (error) {
    if (!(error instanceof StudioError) || ![401, 403].includes(error.status)) throw error
    return withHeaders(json({ error: error.message }, error.status), cookieHeader('', 0))
  }
}

async function bodyOf(request) {
  const text = await request.text()
  if (Buffer.byteLength(text) > 256_000) throw new StudioError(413, 'Превышен размер запроса.')
  try {
    const body = JSON.parse(text)
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch {}
  throw new StudioError(400, 'Нужен объект JSON.')
}
function bearer(request) {
  const header = request.headers.get('authorization') ?? ''
  if (!/^Bearer [^ ]{1,4096}$/.test(header)) throw new StudioError(401, 'Войди в студию.')
  return header.slice(7)
}
function required(value) {
  if (!value) throw new StudioError(409, 'Задание уже завершено или попытка истекла.')
  return value
}

// Стирает превью одной удалённой сборки. Очередь и сутки ожидания держит база, поэтому шаг можно повторять.
async function cleanPreview(store, actor) {
  const next = await store.rpc('studio_preview_cleanup_next', { actor, take_claim: true })
  if (!next.jobId) return { status: next.pending ? 'waiting' : 'empty', pending: next.pending, removed: false }
  const jobId = uuid(next.jobId)
  const claimId = uuid(next.claimId)
  const finish = outcome => store.rpc('studio_preview_cleanup_finish', {
    actor, target_job: jobId, expected_claim: claimId, outcome
  })
  let result
  try {
    result = await store.removePreviewBatch(jobId)
  } catch {
    await finish('failed').catch(() => {}) // If Postgres is unavailable, the claim expires on its own.
    console.warn(JSON.stringify({ event: 'project.preview_cleanup_failed', job_id: jobId }))
    throw new StudioError(503, 'Очистка превью не завершилась. Очередь сохранена, повтори позже.')
  }
  const finished = await finish(result.complete ? 'complete' : 'partial')
  const remaining = await store.rpc('studio_preview_cleanup_next', { actor })
  console.info(JSON.stringify({ event: 'project.preview_cleanup', job_id: jobId,
    complete: result.complete && finished, pending: remaining.pending }))
  return { status: remaining.pending ? 'pending' : 'empty', pending: remaining.pending, removed: result.complete && finished }
}

async function workerRoutes(request, path, store, correlate) {
  const worker = await store.worker(bearer(request))
  if (request.method !== 'POST') throw new StudioError(405, 'Метод не поддерживается.')
  if (path === 'worker/diagnostics/events') {
    const batch = diagnosticBatch(await bodyOf(request), 'worker')
    return json(await store.rpc('studio_diagnostic_ingest', { actor: null, sender_worker: worker.id, ...batch }), 202)
  }
  if (path === 'worker/jobs/claim') {
    const data = await bodyOf(request)
    const release = hex(data.engineReleaseId, 40, 'версия движка')
    correlate({ engine_release: release })
    const args = { worker_id: worker.id, engine_release: release }
    // Прежний сборщик поле не присылает: база считает, что доступ к Google Drive у него есть.
    if (typeof data.canExport === 'boolean') args.can_export = data.canExport
    const next = data.sourceChecks === true ? await store.rpc('studio_worker_next', args) : { job: await store.rpc('studio_claim', args) }
    // Название нужно только для имени файла: не нашлось — финал всё равно соберётся.
    if (next?.job?.profile === 'final') next.job.title = await store.projectTitle(next.job.revision.projectId).catch(() => null)
    return json(next)
  }
  if (path === 'worker/jobs/cleanup') {
    const actor = await store.memberOf(worker.workspace_id)
    return json(actor ? await cleanPreview(store, actor) : { status: 'empty', pending: 0, removed: false })
  }
  if (path === 'worker/jobs/source-report') {
    const data = await bodyOf(request)
    if (!sourceResults.includes(data.result)) throw new StudioError(400, 'Неизвестный результат проверки исходника.')
    const args = { worker_id: worker.id, proj: uuid(data.projectId), source_id: uuid(data.sourceId),
      attempt_id: uuid(data.attemptId), result: data.result }
    correlate({ project_id: args.proj, source_id: args.source_id, attempt_id: args.attempt_id })
    return json(required(await store.rpc('studio_report_source', args)))
  }
  const match = /^worker\/jobs\/([^/]+)\/(heartbeat|upload|complete|fail)$/.exec(path)
  if (!match) throw new StudioError(404, 'Операция не найдена.')
  const data = await bodyOf(request)
  const args = { worker_id: worker.id, job_id: uuid(match[1]), attempt_id: uuid(data.attemptId) }
  correlate({ job_id: args.job_id, attempt_id: args.attempt_id })
  const action = match[2]
  if (action === 'heartbeat') {
    if (!['preparing', 'rendering', 'uploading'].includes(data.stage)) throw new StudioError(400, 'Неизвестный этап.')
    // Прежний сборщик процентов не присылает.
    const percent = Number.isInteger(data.percent) && data.percent >= 0 && data.percent <= 100 ? ':' + data.percent : ''
    return json(required(await store.rpc('studio_heartbeat', { ...args, phase: data.stage + percent })))
  }
  if (action === 'fail') return json(required(await store.rpc('studio_fail', {
    ...args, explanation: label(data.explanation, 'причина', 300)
  })))
  const target = required(await store.rpc('studio_target', args))
  if (action === 'upload') {
    if (target.profile !== 'preview') throw new StudioError(409, 'Финальный экспорт хранится на Google Drive.')
    return json({ key: target.key, signed: await store.signUpload(target.key) })
  }
  const size = integer(data.size, 'размер', 1, target.profile === 'preview' ? maxPreview : 100 * 1024 ** 3)
  const durationMs = integer(data.durationMs, 'длительность', 1, 1201000)
  const sha256 = hex(data.sha256, 64, 'SHA-256')
  if (target.profile === 'preview' && !(await store.exists(target.key, size))) {
    throw new StudioError(409, 'Превью ещё не загружено.')
  }
  const driveId = target.profile === 'final' ? label(data.driveId, 'идентификатор Drive', 150) : null
  if (driveId && !/^[a-zA-Z0-9_-]{10,150}$/.test(driveId)) throw new StudioError(400, 'Неизвестный файл Drive.')
  return json(required(await store.rpc('studio_complete', {
    ...args, media_size: size, duration_ms: durationMs, digest: sha256, output_drive_id: driveId
  })))
}

function relateBuild(result, correlate, engineRelease) {
  const fields = {}
  if (diagnosticTraceId(result?.jobId)?.length === 36) fields.job_id = result.jobId
  if (diagnosticTraceId(result?.revisionId)?.length === 36) fields.revision_id = result.revisionId
  if (engineRelease) fields.engine_release = engineRelease
  correlate(fields)
  return json(result, 201)
}

async function applyPreset(request, store, actor, projectId, presetEngine, styleEngine, correlate) {
  const input = await bodyOf(request)
  const parentRevisionId = uuid(input.baseRevisionId)
  const op = uuid(input.operationId)
  const technique = findTechnique(input.presetId)
  const graphic = findGraphic(input.presetId)
  // Рисунок клиента: сцена приходит целиком, проверяет её revision().
  const drawn = input.presetId === sketchPreset
  const whole = ['styleId', 'look', 'format'].filter(key => Object.hasOwn(input, key))
  if (whole.length > 1) throw new StudioError(400, 'Меняй что-то одно: стиль или формат.')
  const changingStyle = whole.length > 0
  if (!changingStyle && !technique && !graphic && !drawn && !findPreset(input.presetId)) throw new StudioError(400, 'Выбери пресет из каталога.')
  const engineReleaseId = changingStyle || technique || graphic || drawn ? styleEngine : styleEngine ?? presetEngine
  if (!engineReleaseId) throw new StudioError(503, 'Применение откроется после обновления сборщика.')
  const base = await store.rpc('studio_revision_body', { actor, rev: parentRevisionId })
  if (!base || base.projectId !== projectId) throw new StudioError(404, 'Версия проекта не найдена.')
  const next = { ...base, parentRevisionId, engineReleaseId }
  // Файлы клиента вместе со стилем или его рисунком: шрифт и картинки. Нужны ли они, проверит revision().
  const extraFiles = (fits, limit, text) => {
    const extra = input.assets ?? []
    if (!Array.isArray(extra) || extra.length > limit || extra.some(item => !fits(item?.path) || item.size > 50 * 1024 ** 2)) throw new StudioError(400, text)
    next.assets = [...base.assets, ...extra.filter(item => !base.assets.some(asset => asset.id === item.id))]
  }
  if (whole[0] === 'look') {
    // Стиль-данные и прежний стиль-код не живут вместе: новый заменяет старый.
    next.look = input.look
    extraFiles(isFontPath, 1, 'К стилю можно добавить только его шрифт.')
    delete next.styleId
  } else if (whole[0] === 'format') {
    next.format = input.format
  } else if (changingStyle) {
    delete next.look
    if (typeof input.styleId !== 'string') throw new StudioError(400, 'Выбери стиль из каталога.')
    next.styleId = input.styleId
  } else {
  const duration = timelineDurationMs(base.cut.segments)
  const startMs = integer(input.startMs, 'начало вставки', 0, duration - 1)
  const endMs = integer(input.endMs, 'конец вставки', startMs + 1, duration)
    const insert = { presetId: input.presetId, text: (technique ?? graphic)?.title ?? (drawn ? label(input.sketch?.name, 'название рисунка', 60) : null) ?? label(input.text, 'текст вставки'),
      startMs, endMs, anchor: 'timeline' }
    if (input.placement !== undefined) {
      if (technique || graphic || drawn || !placements.includes(input.placement)) throw new StudioError(400, 'Выбери место вставки из списка.')
      insert.placement = input.placement
    }
    if (graphic) insert.parameters = input.parameters ?? {}
    if (drawn) {
      insert.sketch = input.sketch
      extraFiles(isImagePath, 10, 'К рисунку можно добавить до десяти картинок.')
    }
    if (technique) {
      extraFiles(isImagePath, 3, 'Добавь до трёх файлов PNG, JPG или WebP размером до 50 МБ каждый.')
      insert.parameters = input.parameters ?? {}
    }
    next.inserts = [...(base.inserts ?? []), insert]
  }
  const saved = await store.rpc('studio_save_revision', { actor, op, body: revision(next), enqueue_preview: true })
  return relateBuild(saved, correlate, engineReleaseId)
}

// Задание проекта для Claude: до 4000 символов, переносы строк можно, другие управляющие символы нельзя.
function brief(value) {
  if (typeof value !== 'string' || value.length > 4000 || /[\u0000-\u0009\u000b-\u001f\u007f]/.test(value)) {
    throw new StudioError(400, 'Задание — до 4000 символов, без служебных символов.')
  }
  return value
}

const engine = value => typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value) ? value.toLowerCase() : null

// В базе этап и проценты лежат вместе: «rendering:62». Наружу отдаём порознь, чтобы прежние программы понимали этап как раньше.
function withPercent(job) {
  const [phase, percent] = String(job.phase ?? '').split(':')
  return percent ? { ...job, phase, percent: Number(percent) } : job
}

export async function dispatch(request, store, env = process.env, correlate = () => {}) {
  try {
    const url = new URL(request.url)
    const path = url.pathname.replace(/^\/api\/v1\/|\/$/g, '')
    if (path.startsWith('worker/')) return await workerRoutes(request, path, store, correlate)
    if (['login', 'session/refresh', 'session/end'].includes(path) && request.method === 'POST') {
      return await sessionRoutes(request, path, store)
    }
    const user = await store.user(bearer(request))
    const actor = user.id
    if (path === 'diagnostics/events' && request.method === 'POST') {
      const batch = diagnosticBatch(await bodyOf(request), 'user')
      return json(await store.rpc('studio_diagnostic_ingest', { actor, sender_worker: null, ...batch }), 202)
    }
    if (path === 'diagnostics/recent' && request.method === 'POST') {
      const data = await bodyOf(request)
      const project = data.projectId == null ? null : uuid(data.projectId, 'идентификатор проекта')
      const limit = integer(data.limit ?? 50, 'число событий', 1, 100)
      return json({ events: await store.rpc('studio_diagnostic_recent', { actor, scope_project: project, row_limit: limit }) })
    }
    if (path === 'styles/library' && request.method === 'GET') return json(styleLibrary)
    const presetEngine = engine(env.STUDIO_PRESET_ENGINE_RELEASE)
    const styleEngine = engine(env.STUDIO_STYLE_LIBRARY_ENGINE_RELEASE)
    if (path === 'state' && request.method === 'GET') {
      const state = await store.rpc('studio_state', { actor })
      return json({ ...state, ...(Array.isArray(state?.jobs) ? { jobs: state.jobs.map(withPercent) } : {}), sharedDraftEnabled: true, diagnosticsEnabled: true, projectPurgeEnabled: true, usageEnabled: true,
        presetsEnabled: Boolean(styleEngine ?? presetEngine), stylesEnabled: Boolean(styleEngine),
        expectedEngineRelease: styleEngine ?? presetEngine,
        sourceChecksEnabled: Array.isArray(state?.sources) })
    }
    if (path === 'computers' && request.method === 'GET') return json({ ...await store.computers(actor), latestVersion: appVersion })
    if (path === 'usage' && request.method === 'GET') {
      const money = await store.credits() // null: Vercel не ответил, остальное всё равно покажем
      return json({ ...await store.rpc('studio_usage', { actor, spent: money?.spent ?? null }), money, limits: planLimits })
    }
    if (path === 'projects' && request.method === 'POST') {
      const data = await bodyOf(request)
      return json(await store.rpc('studio_create_project', { actor, title: label(data.title, 'название проекта', 100) }), 201)
    }
    const source = /^projects\/([^/]+)\/source$/.exec(path)
    if (source && request.method === 'POST') {
      const asset = sourceAsset(await bodyOf(request))
      return json(await store.rpc('studio_register_source', {
        actor, proj: uuid(source[1]), source_id: asset.id, source_asset: asset
      }), 201)
    }
    const purge = /^projects\/([^/]+)\/purge$/.exec(path)
    if (purge && request.method === 'POST') {
      const projectId = uuid(purge[1])
      const data = await bodyOf(request)
      if (data.confirm !== true || !validArchiveTimestamp(data.archivedAt)) {
        throw new StudioError(400, 'Подтверди окончательное удаление проекта из корзины.')
      }
      // Preserve the original PostgreSQL timestamp (including microseconds) for the stale-dialog fence.
      const result = await store.rpc('studio_purge_project', {
        actor, proj: projectId, expected_archived_at: data.archivedAt
      })
      console.info(JSON.stringify({ event: 'project.purged', project_id: projectId,
        replay: result.alreadyDeleted, preview_cleanup_pending: result.previewCleanupPending }))
      return json(result)
    }
    if (path === 'trash/preview-cleanup' && request.method === 'POST') {
      const data = await bodyOf(request)
      if (data.confirm !== true) throw new StudioError(400, 'Подтверди очистку превью удалённых проектов.')
      const { status, pending } = await cleanPreview(store, actor)
      return json({ status, pending })
    }
    const change = /^projects\/([^/]+)\/(rename|trash|restore)$/.exec(path)
    if (change && request.method === 'POST') {
      const [, projectId, action] = change
      const params = { actor, proj: uuid(projectId), action }
      if (action === 'rename') {
        const data = await bodyOf(request)
        params.new_title = label(data.title, 'название проекта', 100)
      }
      return json(await store.rpc('studio_change_project', params))
    }
    const briefRoute = /^projects\/([^/]+)\/brief$/.exec(path)
    if (briefRoute && request.method === 'POST') {
      const data = await bodyOf(request)
      return json(await store.rpc('studio_set_brief', { actor, proj: uuid(briefRoute[1]), new_brief: brief(data.brief) }))
    }
    const sharedDraft = /^projects\/([^/]+)\/draft$/.exec(path)
    if (sharedDraft && request.method === 'GET') {
      return json({ draft: await store.rpc('studio_shared_draft_read', { actor, proj: uuid(sharedDraft[1]) }) })
    }
    if (sharedDraft && request.method === 'POST') {
      const proj = uuid(sharedDraft[1])
      const data = await bodyOf(request)
      const card = revision(data.revision)
      if (card.projectId !== proj) throw new StudioError(400, 'Карта относится к другому проекту.')
      return json(await store.rpc('studio_shared_draft_save', {
        actor, proj, expected_generation: integer(data.expectedGeneration, 'версия черновика', 0, 2147483646),
        op: uuid(data.operationId), body: card,
        target_ms: data.targetDurationMs == null ? null : integer(data.targetDurationMs, 'длительность', 1, 1200000)
      }))
    }
    const save = /^projects\/([^/]+)\/revisions$/.exec(path)
    const apply = /^projects\/([^/]+)\/presets\/apply$/.exec(path)
    if (apply && request.method === 'POST') return await applyPreset(request, store, actor, uuid(apply[1]), presetEngine, styleEngine, correlate)
    if (save && request.method === 'POST') {
      const data = await bodyOf(request)
      const packageData = revision(data.revision)
      if (packageData.projectId !== uuid(save[1])) throw new StudioError(400, 'Версия относится к другому проекту.')
      const saved = await store.rpc('studio_save_revision', {
        actor, op: uuid(data.operationId), body: packageData, enqueue_preview: data.enqueuePreview === true
      })
      return relateBuild(saved, correlate, packageData.engineReleaseId)
    }
    const read = /^revisions\/([^/]+)$/.exec(path)
    if (read && request.method === 'GET') {
      const data = await store.rpc('studio_revision_body', { actor, rev: uuid(read[1]) })
      if (!data) throw new StudioError(404, 'Версия не найдена.')
      return json({ revision: data })
    }
    const edit = /^revisions\/([^/]+)\/(render|comments)$/.exec(path)
    if (edit && request.method === 'POST') {
      const id = uuid(edit[1])
      const data = await bodyOf(request)
      if (edit[2] === 'render') {
        if (!['preview', 'final'].includes(data.profile)) throw new StudioError(400, 'Неизвестный профиль рендера.')
        return relateBuild(await store.rpc('studio_enqueue', { actor, rev: id, render_profile: data.profile }), correlate)
      }
      return json(await store.rpc('studio_comment', {
        actor, rev: id, time_ms: integer(data.timeMs, 'таймкод', 0, 1201000),
        note: label(data.text, 'комментарий', 1000)
      }), 201)
    }
    const playback = /^artifacts\/([^/]+)\/play$/.exec(path)
    if (playback && request.method === 'GET') {
      const key = await store.rpc('studio_play_key', { actor, artifact_id: uuid(playback[1]) })
      if (!key) throw new StudioError(404, 'Превью не найдено.')
      return json({ url: await store.signPlayback(key) })
    }
    throw new StudioError(404, 'Операция не найдена.')
  } catch (error) {
    if (error instanceof StudioError) return json({ error: error.message }, error.status)
    return json({ error: 'Студия временно недоступна.' }, 503)
  }
}
