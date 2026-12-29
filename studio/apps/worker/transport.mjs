import { createReadStream } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { elapsed } from './diagnostics/logger.mjs'
import { folderReady, readDriveId, saveToDriveFolder } from './drive-folder.mjs'
import { networkFailure, requestFields, traceHeader } from '../../packages/observability/request.mjs'

function httpError(message, status) {
  return Object.assign(new Error(message), { code: 'HTTP_ERROR', status })
}

const driveSettings = ['STUDIO_DRIVE_CLIENT_ID', 'STUDIO_DRIVE_CLIENT_SECRET', 'STUDIO_DRIVE_REFRESH_TOKEN', 'STUDIO_DRIVE_FOLDER_ID']
const hasKeys = env => driveSettings.every(key => Boolean(env[key]))
// Финал уходит через папку «Финалы» запущенного Google Диска, а если она не сработала — по ключам Google, когда они есть.
export const canExport = async (env, driveId = readDriveId) => hasKeys(env) || Boolean(env.STUDIO_MEDIA_ROOT) && folderReady(env.STUDIO_MEDIA_ROOT, driveId)

export function createTransport(config, log, fetcher = fetch, { driveId = readDriveId, wait = delay, clock } = {}) {
  async function measured(operation, context, timeoutMs, run, { quiet = false, retryDelayMs, requestAttributes } = {}) {
    const start = performance.now()
    let status
    const send = async (url, options) => {
      const response = await fetcher(url, options)
      status = response.status
      return response
    }
    try {
      const value = await run(send)
      log.emit(quiet ? 'TRACE' : 'INFO', 'api.request.completed', {
        context, durationMs: elapsed(start), attributes: { ...requestAttributes, operation, http_status: status, timeout_ms: timeoutMs }
      })
      return value
    } catch (error) {
      const failure = error.code !== 'HTTP_ERROR' ? networkFailure(error) : undefined
      const timedOut = failure?.code === 'TIMEOUT'
      log.emit('WARN', 'api.request.failed', {
        context, durationMs: elapsed(start), error,
        retryable: retryDelayMs !== undefined || timedOut || status === 408 || status === 429 || status >= 500,
        attributes: { ...requestAttributes, operation, http_status: status, timeout_ms: timeoutMs,
          timed_out: timedOut, retry_delay_ms: retryDelayMs, network_reason: failure?.reason }
      })
      throw error
    }
  }

  function request(path, body, context) {
    const operation = path.split('/').at(-1)
    const timeoutMs = 12_000
    const route = 'worker/jobs/' + path
    const traceId = randomUUID()
    const fields = requestFields(route, 'POST')
    return measured(operation, { ...(fields.job_id ? { job_id: fields.job_id } : {}), ...context, trace_id: traceId }, timeoutMs, async send => {
      const response = await send(config.origin + '/api/v1/' + route, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + config.token, 'content-type': 'application/json', [traceHeader]: traceId },
        body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs)
      })
      const data = await response.json().catch(error => {
        if (error.name === 'SyntaxError') return {}
        throw error
      })
      if (response.ok) return data
      throw httpError(data.error ?? 'HTTP ' + response.status, response.status)
    }, { quiet: operation === 'claim' || operation === 'heartbeat' || body.result === 'checking',
      retryDelayMs: operation === 'claim' ? 10_000 : undefined, requestAttributes: fields.attributes })
  }

  function uploadFile(operation, context, url, file, size, signal, headers = {}) {
    const destination = new URL(url)
    if (destination.protocol !== 'https:' &&
        !(destination.protocol === 'http:' && destination.hostname === '127.0.0.1')) throw new Error('Неизвестный адрес загрузки.')
    const timeoutMs = 300_000
    return measured(operation, context, timeoutMs, async send => {
      const result = await send(destination, {
        method: 'PUT', body: createReadStream(file), duplex: 'half', signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        redirect: 'error', headers: { 'content-type': 'video/mp4', 'content-length': String(size), ...headers }
      })
      if (!result.ok) {
        // Supabase Storage reports an existing object as HTTP 400 with statusCode 409 in the body.
        const payload = await result.json().catch(() => undefined)
        throw Object.assign(httpError('Загрузка видео не завершилась: HTTP ' + result.status, result.status),
          { duplicate: result.status === 409 || String(payload?.statusCode) === '409' })
      }
      return result
    })
  }

  async function publishDrive(context, job, file, size, signal) {
    const env = config.env
    const keys = hasKeys(env)
    if (await folderReady(config.media, driveId)) {
      // С ключами есть запасной путь, поэтому папку ждём недолго. Недоставленная копия остаётся в «Финалы».
      const limitMs = (keys ? 10 : 30) * 60_000
      try {
        return await measured('drive.folder', context, limitMs, () => saveToDriveFolder({ media: config.media, title: job.title, file, size, signal, driveId, wait, limitMs, clock }))
      } catch (error) {
        if (!keys || signal.aborted) throw error
      }
    } else if (!keys) throw new Error('Google Диск на компьютере со сборщиком не запущен. Запусти его и собери финал ещё раз.')
    const timeoutMs = 15_000
    const { access_token } = await measured('drive.oauth', context, timeoutMs, async send => {
      const response = await send('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        body: new URLSearchParams({ client_id: env.STUDIO_DRIVE_CLIENT_ID, client_secret: env.STUDIO_DRIVE_CLIENT_SECRET,
          refresh_token: env.STUDIO_DRIVE_REFRESH_TOKEN, grant_type: 'refresh_token' })
      })
      if (!response.ok) throw httpError('Пройдите авторизацию Google Drive на этом сборщике.', response.status)
      return response.json()
    })
    const location = await measured('drive.start', context, timeoutMs, async send => {
      const response = await send('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size&supportsAllDrives=true', {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        headers: { authorization: 'Bearer ' + access_token, 'content-type': 'application/json; charset=utf-8',
          'x-upload-content-type': 'video/mp4', 'x-upload-content-length': String(size) },
        body: JSON.stringify({ name: 'studio-' + job.id + '-' + job.attemptId + '.mp4', parents: [env.STUDIO_DRIVE_FOLDER_ID] })
      })
      const url = response.headers.get('location')
      if (!response.ok || !url || new URL(url).origin !== 'https://www.googleapis.com') {
        throw httpError('Google Drive не начал загрузку финала.', response.status)
      }
      return url
    })
    const result = await uploadFile('drive.put', context, location, file, size, signal, { authorization: 'Bearer ' + access_token })
    const artifact = await result.json()
    if (Number(artifact.size) !== size || !artifact.id) throw new Error('Google Drive не подтвердил файл.')
    return artifact.id
  }

  return { request, uploadFile, publishDrive }
}
