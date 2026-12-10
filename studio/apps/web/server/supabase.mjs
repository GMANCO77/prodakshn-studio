import { createHash } from 'node:crypto'
import { StudioError } from '../../../packages/contracts/revision.mjs'

const bucket = 'studio-previews'

export function supabase(env = process.env, request = fetch) {
  const base = env.SUPABASE_URL?.replace(/\/$/, '')
  const admin = env.SUPABASE_SERVICE_ROLE_KEY
  const anon = env.SUPABASE_ANON_KEY
  function configuration() {
    if (!base || !admin || !anon) throw new StudioError(503, 'Сервер студии ещё не подключён к Supabase.')
  }
  async function call(path, { method = 'GET', data, key = admin, token = key } = {}) {
    configuration()
    const response = await request(base + path, {
      method, headers: { apikey: key, authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(12000)
    })
    const payload = await response.json().catch(() => null)
    return { response, payload }
  }
  const denied = () => new StudioError(403, 'Доступ к студии не выдан.')
  const session = payload => ({ accessToken: payload.access_token, refreshToken: payload.refresh_token })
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
      if (!response.ok || !payload?.access_token) throw new StudioError(401, 'Проверь почту и пароль.')
      await this.user(payload.access_token)
      return session(payload)
    },
    async refresh(refreshToken) {
      const { response, payload } = await call('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', key: anon, data: { refresh_token: refreshToken }
      })
      if (!response.ok || !payload?.access_token) throw new StudioError(401, 'Войди в студию заново.')
      await this.user(payload.access_token)
      return session(payload)
    },
    async user(token) {
      const result = await call('/auth/v1/user', { key: anon, token })
      if (!result.response.ok || !result.payload?.id) throw new StudioError(401, 'Войди в студию.')
      const id = result.payload.id
      const membership = await call('/rest/v1/studio_members?select=user_id&user_id=eq.' + encodeURIComponent(id) + '&limit=1')
      if (!membership.response.ok) throw new Error('Membership lookup failed')
      if (!membership.payload?.length) throw denied()
      return result.payload
    },
    async worker(token) {
      const digest = createHash('sha256').update(token).digest('hex')
      const result = await call('/rest/v1/studio_workers?select=id&enabled=eq.true&token_hash=eq.' + digest)
      if (!result.response.ok) throw new Error('Worker lookup failed')
      if (!result.payload?.[0]) throw denied()
      return result.payload[0]
    },
    async rpc(name, data) {
      const { response, payload } = await call('/rest/v1/rpc/' + name, { method: 'POST', data })
      if (response.ok) return payload
      if (payload?.code === '42501') throw denied()
      if (payload?.code === '23505') throw new StudioError(409, payload.message)
      if (payload?.code === '22023') throw new StudioError(400, payload.message)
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
    async exists(key, size) {
      const { response, payload } = await call('/storage/v1/object/info/' + bucket + '/' + objectPath(key))
      if (response.status === 404) return false
      if (!response.ok) throw new Error('Storage verification failed')
      return Number(payload?.metadata?.size ?? payload?.size) === size
    }
  }
}
