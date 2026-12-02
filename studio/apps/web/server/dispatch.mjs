import { StudioError, revision, uuid, hex, integer, label, timelineDurationMs } from '../../../packages/contracts/revision.mjs'
import { findPreset } from '../../../packages/contracts/presets.mjs'
import { styleLibrary } from './style-library.mjs'

const maxPreview = 50_000_000

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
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

async function workerRoutes(request, path, store) {
  const worker = await store.worker(bearer(request))
  if (request.method !== 'POST') throw new StudioError(405, 'Метод не поддерживается.')
  if (path === 'worker/jobs/claim') {
    const data = await bodyOf(request)
    const release = hex(data.engineReleaseId, 40, 'версия движка')
    return json({ job: await store.rpc('studio_claim', { worker_id: worker.id, engine_release: release }) })
  }
  const match = /^worker\/jobs\/([^/]+)\/(heartbeat|upload|complete|fail)$/.exec(path)
  if (!match) throw new StudioError(404, 'Операция не найдена.')
  const data = await bodyOf(request)
  const args = { worker_id: worker.id, job_id: uuid(match[1]), attempt_id: uuid(data.attemptId) }
  const action = match[2]
  if (action === 'heartbeat') {
    if (!['preparing', 'rendering', 'uploading'].includes(data.stage)) throw new StudioError(400, 'Неизвестный этап.')
    return json(required(await store.rpc('studio_heartbeat', { ...args, phase: data.stage })))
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

async function applyPreset(request, store, actor, projectId, engineReleaseId) {
  if (!engineReleaseId) throw new StudioError(503, 'Применение пресетов откроется после обновления сборщика Mac.')
  const input = await bodyOf(request)
  const parentRevisionId = uuid(input.baseRevisionId)
  const op = uuid(input.operationId)
  const preset = findPreset(input.presetId)
  if (!preset) throw new StudioError(400, 'Выбери пресет из каталога.')
  const text = label(input.text, 'текст вставки')
  const base = await store.rpc('studio_revision_body', { actor, rev: parentRevisionId })
  if (!base || base.projectId !== projectId) throw new StudioError(404, 'Версия проекта не найдена.')
  const duration = timelineDurationMs(base.cut.segments)
  const startMs = integer(input.startMs, 'начало вставки', 0, duration - 1)
  const endMs = integer(input.endMs, 'конец вставки', startMs + 1, duration)
  const body = revision({
    ...base, parentRevisionId, engineReleaseId, inserts: [
      ...(base.inserts ?? []), { presetId: preset.id, text, startMs, endMs, anchor: 'timeline' }
    ]
  })
  return json(await store.rpc('studio_save_revision', { actor, op, body, enqueue_preview: true }), 201)
}

export async function dispatch(request, store, env = process.env) {
  try {
    const url = new URL(request.url)
    const path = url.pathname.replace(/^\/api\/v1\/|\/$/g, '')
    if (path.startsWith('worker/')) return await workerRoutes(request, path, store)
    if (path === 'login' && request.method === 'POST') {
      const data = await bodyOf(request)
      if (typeof data.password !== 'string' || !data.password || data.password.length > 256) {
        throw new StudioError(400, 'Введи пароль.')
      }
      return json(await store.login(label(data.email, 'email'), data.password))
    }
    if (path === 'session/refresh' && request.method === 'POST') {
      const data = await bodyOf(request)
      return json(await store.refresh(label(data.refreshToken, 'сессия', 512)))
    }
    const user = await store.user(bearer(request))
    const actor = user.id
    if (path === 'styles/library' && request.method === 'GET') return json(styleLibrary)
    const configured = env.STUDIO_PRESET_ENGINE_RELEASE
    const presetEngine = /^[a-f0-9]{40}$/i.test(configured ?? '') ? configured.toLowerCase() : null
    if (path === 'state' && request.method === 'GET') {
      return json({ ...await store.rpc('studio_state', { actor }), presetsEnabled: Boolean(presetEngine) })
    }
    if (path === 'projects' && request.method === 'POST') {
      const data = await bodyOf(request)
      return json(await store.rpc('studio_create_project', { actor, title: label(data.title, 'название проекта', 100) }), 201)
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
    const save = /^projects\/([^/]+)\/revisions$/.exec(path)
    const apply = /^projects\/([^/]+)\/presets\/apply$/.exec(path)
    if (apply && request.method === 'POST') return await applyPreset(request, store, actor, uuid(apply[1]), presetEngine)
    if (save && request.method === 'POST') {
      const data = await bodyOf(request)
      const packageData = revision(data.revision)
      if (packageData.projectId !== uuid(save[1])) throw new StudioError(400, 'Версия относится к другому проекту.')
      return json(await store.rpc('studio_save_revision', {
        actor, op: uuid(data.operationId), body: packageData, enqueue_preview: data.enqueuePreview === true
      }), 201)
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
        return json(await store.rpc('studio_enqueue', { actor, rev: id, render_profile: data.profile }), 201)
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
    console.error('Studio request failed', error?.name ?? 'Error')
    return json({ error: 'Студия временно недоступна.' }, 503)
  }
}
