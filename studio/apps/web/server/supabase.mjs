import { createHash } from 'node:crypto'
import { StudioError } from '../../../packages/contracts/revision.mjs'
import { networkFailure } from '../../../packages/observability/request.mjs'

const bucket = 'studio-previews'
const signInLife = 30 * 24 * 60 * 60 * 1000

// Когда человек ввёл пароль: Supabase пишет это в amr и при продлениях не меняет. Токен пришёл прямо от Supabase.
function passwordTime(accessToken) {
  try {
    const { amr } = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString())
    const time = Math.min(...amr.map(entry => entry.timestamp)) * 1000
    return Number.isFinite(time) ? time : null
  } catch { return null }
}

function dependencyFor(path) {
  if (path.startsWith('/rest/v1/rpc/')) return 'supabase.rpc'
  if (path.startsWith('/storage/')) return 'supabase.storage'
  if (path.startsWith('/auth/')) return 'supabase.auth'
  if (path.startsWith('/rest/v1/studio_members?')) return 'supabase.membership'
  if (path.startsWith('/rest/v1/studio_workers?')) return 'supabase.worker'
  return 'supabase.other'
}

export function supabase(env = process.env, request = fetch, observe = () => {}) {
  const base = env.SUPABASE_URL?.replace(/\/$/, '')
  const admin = env.SUPABASE_SERVICE_ROLE_KEY
  const anon = env.SUPABASE_ANON_KEY
  function configuration() {
    if (!base || !admin || !anon) throw new StudioError(503, 'Сервер студии ещё не подключён к Supabase.')
  }
  async function call(path, { method = 'GET', data, key = admin, token = key } = {}) {
    configuration()
    const started = performance.now()
    const dependency = dependencyFor(path)
    let status
    let failure
    try {
      const response = await request(base + path, {
        method, headers: { apikey: key, authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(12000)
      })
      status = response.status
      const payload = await response.json().catch(error => {
        if (error.name !== 'SyntaxError') failure = networkFailure(error)
        return null
      })
      return { response, payload }
    } catch (error) {
      failure = networkFailure(error)
      throw error
    } finally {
      try { observe({ dependency, status, failure, durationMs: Math.round(performance.now() - started) }) } catch {}
    }
  }
  function checkAuth({ response, payload }, message) {
    const status = response.status
    if ([400, 401, 403, 422].includes(status)) throw new StudioError(401, message)
    if (status === 429) throw new StudioError(429, 'Слишком много запросов. Повтори чуть позже.')
    if (!response.ok || !payload) throw new StudioError(503, 'Сервис входа временно недоступен.')
  }
  function checkTokens(result, message) {
    checkAuth(result, message)
    const { access_token, refresh_token } = result.payload
    if (typeof access_token !== 'string' || !access_token || typeof refresh_token !== 'string' || !refresh_token) {
      throw new StudioError(503, 'Сервис входа вернул неполную сессию.')
    }
  }
  const denied = () => new StudioError(403, 'Доступ к студии не выдан.')
  const session = (payload, signedInAt) => ({ accessToken: payload.access_token, refreshToken: payload.refresh_token,
    expiresAt: signedInAt + signInLife })
  const renew = refreshToken => call('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST', key: anon, data: { refresh_token: refreshToken }
  })
  // Только этот вход: на других компьютерах человек остаётся в студии.
  async function revoke(accessToken) {
    const { response } = await call('/auth/v1/logout?scope=local', { method: 'POST', key: anon, token: accessToken })
    if (!response.ok && ![401, 403, 404].includes(response.status)) throw new StudioError(503, 'Сервис входа временно недоступен.')
  }
  const objectPath = key => key.split('/').map(encodeURIComponent).join('/')
  const storageUrl = value => {
    const url = new URL(value?.startsWith('/object/') ? '/storage/v1' + value : value, base)
    if (url.origin !== new URL(base).origin || !url.pathname.startsWith('/storage/v1/')) throw new Error('Unexpected storage URI')
    return url.toString()
  }
  return {
    async login(email, password) {
      const { response, payload } = await call('/auth/v1/token?grant_type=password', {
        method: 'POST', key: anon, data: { email, password }
      })
      checkTokens({ response, payload }, 'Проверь почту и пароль.')
      await this.user(payload.access_token)
      return session(payload, passwordTime(payload.access_token) ?? Date.now())
    },
    async refresh(refreshToken) {
      const { response, payload } = await renew(refreshToken)
      checkTokens({ response, payload }, 'Войди в студию заново.')
      const signedInAt = passwordTime(payload.access_token)
      if (signedInAt === null || Date.now() >= signedInAt + signInLife) {
        await revoke(payload.access_token).catch(() => {})
        throw new StudioError(401, 'Прошло 30 дней. Войди в студию заново.')
      }
      await this.user(payload.access_token)
      return session(payload, signedInAt)
    },
    // Выход отзывает вход на сервере: сохранённый где-то ключ больше не сработает.
    async logout(refreshToken) {
      const result = await renew(refreshToken)
      if ([400, 401, 403, 422].includes(result.response.status)) return // уже недействителен
      checkTokens(result, 'Войди в студию заново.')
      await revoke(result.payload.access_token)
    },
    async user(token) {
      const result = await call('/auth/v1/user', { key: anon, token })
      checkAuth(result, 'Войди в студию.')
      if (!result.payload.id) throw new StudioError(503, 'Сервис входа не подтвердил пользователя.')
      const id = result.payload.id
      const membership = await call('/rest/v1/studio_members?select=user_id&user_id=eq.' + encodeURIComponent(id) + '&limit=1')
      if (!membership.response.ok) throw new Error('Membership lookup failed')
      if (!membership.payload?.length) throw denied()
      return result.payload
    },
    async worker(token) {
      const digest = createHash('sha256').update(token).digest('hex')
      const result = await call('/rest/v1/studio_workers?select=id,workspace_id&enabled=eq.true&token_hash=eq.' + digest)
      if (!result.response.ok) throw new Error('Worker lookup failed')
      if (!result.payload?.[0]) throw denied()
      return result.payload[0]
    },
    // Очистку база разрешает только участнику студии: сборщик делает её от имени любого из своей.
    async memberOf(workspace) {
      const { response, payload } = await call('/rest/v1/studio_members?select=user_id&workspace_id=eq.' + encodeURIComponent(workspace) + '&order=user_id&limit=1')
      if (!response.ok) throw new Error('Membership lookup failed')
      return payload?.[0]?.user_id ?? null
    },
    async projectTitle(id) {
      const { response, payload } = await call('/rest/v1/studio_projects?select=title&id=eq.' + encodeURIComponent(id) + '&limit=1')
      return response.ok ? payload?.[0]?.title ?? null : null
    },
    // Что стоит на компьютерах: программы сами пишут свою версию в журнал, сборщики — в свою строку. Выключенные сборщики тоже нужны.
    async computers(actor) {
      const read = async path => {
        const { response, payload } = await call('/rest/v1/' + path)
        if (!response.ok || !Array.isArray(payload)) throw new Error('Computer lookup failed')
        return payload
      }
      const workspaces = (await read('studio_members?select=workspace_id&user_id=eq.' + encodeURIComponent(actor))).map(row => row.workspace_id)
      if (!workspaces.length) throw denied()
      const inside = 'workspace_id=in.(' + workspaces.map(encodeURIComponent).join(',') + ')'
      const [seen, builders] = await Promise.all([
        read('studio_diagnostic_events?select=received_at,device:event->>device_id,platform:event->attributes->>platform,' +
          'version:event->attributes->>app_version,engine:event->>engine_release&' + inside +
          '&event->>component=eq.desktop&event->attributes->>app_version=not.is.null&order=received_at.desc&limit=1000'),
        read('studio_workers?select=id,name,enabled,last_seen,engine_release&' + inside + '&order=name,id')
      ])
      const programs = new Map()
      for (const { device, platform, version, engine, received_at } of seen) {
        const known = programs.get(device)
        if (!known) programs.set(device, { id: device, platform, version, seenAt: received_at, builderRelease: engine ?? null })
        else known.builderRelease ??= engine ?? null
      }
      return { programs: [...programs.values()],
        builders: builders.map(row => ({ id: row.id, name: row.name, enabled: row.enabled, lastSeen: row.last_seen, engineReleaseId: row.engine_release })) }
    },
    async rpc(name, data) {
      const { response, payload } = await call('/rest/v1/rpc/' + name, { method: 'POST', data })
      if (response.ok) return payload
      if (payload?.code === '42501') throw denied()
      if (payload?.code === '23505') throw new StudioError(409, payload.message)
      if (payload?.code === '22023') throw new StudioError(400, payload.message)
      if (payload?.code === 'PGRST202' && /^(studio_purge_project|studio_preview_cleanup_(next|finish))$/.test(name)) {
        throw new StudioError(503, 'Сервер ещё не подключил окончательное удаление и очистку превью.')
      }
      if (payload?.code === 'PT429') throw new StudioError(429, 'Журнал занят. Повтори отправку позже.')
      throw new Error('Database operation failed: ' + name)
    },
    async signPlayback(key) {
      const { response, payload } = await call('/storage/v1/object/sign/' + bucket + '/' + objectPath(key), {
        method: 'POST', data: { expiresIn: 900 }
      })
      if (!response.ok || !payload?.signedURL) throw new Error('Playback signing failed')
      return storageUrl(payload.signedURL)
    },
    async signUpload(key) {
      const { response, payload } = await call('/storage/v1/object/upload/sign/' + bucket + '/' + objectPath(key), {
        method: 'POST', data: {}
      })
      if (!response.ok || !payload?.url) throw new Error('Upload signing failed')
      return storageUrl(payload.url)
    },
    // Restrict deletion to the exact preview-job namespace generated by studio_target.
    async removePreviewBatch(jobId) {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      const filePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/
      if (typeof jobId !== 'string' || !uuidPattern.test(jobId)) throw new Error('Invalid preview cleanup namespace')
      async function list() {
        const { response, payload } = await call('/storage/v1/object/list/' + bucket, {
          method: 'POST', data: { prefix: jobId, limit: 100, offset: 0, sortBy: { column: 'name', order: 'asc' } }
        })
        if (!response.ok || !Array.isArray(payload) || payload.length > 100 ||
            payload.some(item => !item || typeof item.name !== 'string' || !filePattern.test(item.name) ||
              typeof item.id !== 'string' || !item.id)) {
          throw new Error('Unexpected preview storage listing')
        }
        return payload.map(item => jobId + '/' + item.name)
      }
      const keys = await list()
      if (!keys.length) return { complete: true }
      const { response } = await call('/storage/v1/object/' + bucket, {
        method: 'DELETE', data: { prefixes: keys }
      })
      if (!response.ok) throw new Error('Preview deletion failed')
      // Do not acknowledge the durable queue until a fresh listing confirms an empty namespace.
      return { complete: (await list()).length === 0 }
    },
    async exists(key, size) {
      const { response, payload } = await call('/storage/v1/object/info/' + bucket + '/' + objectPath(key))
      // Older Storage responses carry the actual status in the JSON error body.
      if (response.status === 404 || (response.status === 400 && String(payload?.statusCode) === '404')) return false
      if (!response.ok) throw new Error('Storage verification failed')
      return Number(payload?.metadata?.size ?? payload?.size) === size
    }
  }
}
