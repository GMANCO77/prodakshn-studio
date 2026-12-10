import { spawn, execFileSync } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { revision, uuid } from '../../packages/contracts/revision.mjs'
import { engineRelease } from './engine-release.mjs'
import { verifyPendingSource } from './source-check.mjs'

function configuration(env) {
  const root = resolve(env.STUDIO_REPO_ROOT ?? process.cwd())
  for (const key of ['STUDIO_URL', 'STUDIO_WORKER_TOKEN', 'STUDIO_MEDIA_ROOT']) {
    if (!env[key]) throw new Error('Отсутствует ' + key)
  }
  const url = new URL(env.STUDIO_URL)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) {
    throw new Error('Адрес Studio должен использовать HTTPS.')
  }
  return {
    root, origin: url.origin, token: env.STUDIO_WORKER_TOKEN, media: resolve(env.STUDIO_MEDIA_ROOT),
    python: env.STUDIO_PYTHON ?? join(root, 'tools', 'venv', 'bin', 'python'),
    engine: engineRelease(root),
    env
  }
}

function api(config) {
  return async (path, body) => {
    const response = await fetch(config.origin + '/api/v1/worker/jobs/' + path, {
      method: 'POST', headers: { authorization: 'Bearer ' + config.token, 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(12000)
    })
    const data = await response.json().catch(() => ({}))
    if (response.ok) return data
    const error = new Error(data.error ?? 'HTTP ' + response.status)
    error.status = response.status
    throw error
  }
}

function processResult(command, args, options, output) {
  const { signal, ...childOptions } = options
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const grouped = process.platform !== 'win32'
    const child = spawn(command, args, { ...childOptions, detached: grouped })
    const stop = () => {
      if (!child.pid) return
      try {
        if (grouped) process.kill(-child.pid, 'SIGTERM')
        else child.kill()
      } catch (error) { if (error.code !== 'ESRCH') console.warn('Render shutdown:', error.code) }
    }
    signal.addEventListener('abort', stop, { once: true })
    child.stdout.pipe(output, { end: false })
    child.stderr.pipe(output, { end: false })
    child.on('error', error => { signal.removeEventListener('abort', stop); reject(error) })
    child.on('close', (code, exitSignal) => {
      signal.removeEventListener('abort', stop)
      if (code === 0 && !signal.aborted) resolve()
      else reject(new Error('Движок завершился с ошибкой ' + (code ?? exitSignal) + '. Журнал на Mac содержит подробности.'))
    })
  })
}

async function uploadFile(url, file, size, signal, headers = {}) {
  const destination = new URL(url)
  if (destination.protocol !== 'https:' &&
      !(destination.protocol === 'http:' && destination.hostname === '127.0.0.1')) throw new Error('Неизвестный адрес загрузки.')
  const result = await fetch(destination, {
    method: 'PUT', body: createReadStream(file), duplex: 'half', signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
    redirect: 'error', headers: { 'content-type': 'video/mp4', 'content-length': String(size), ...headers }
  })
  if (!result.ok) throw new Error('Загрузка видео не завершилась: HTTP ' + result.status)
  return result
}

async function publishDrive(config, job, file, size, signal) {
  const env = config.env
  const required = ['STUDIO_DRIVE_CLIENT_ID', 'STUDIO_DRIVE_CLIENT_SECRET', 'STUDIO_DRIVE_REFRESH_TOKEN', 'STUDIO_DRIVE_FOLDER_ID']
  if (required.some(key => !env[key])) throw new Error('Для финала настрой папку экспорта Google Drive на Mac.')
  const tokenResult = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    body: new URLSearchParams({ client_id: env.STUDIO_DRIVE_CLIENT_ID, client_secret: env.STUDIO_DRIVE_CLIENT_SECRET,
      refresh_token: env.STUDIO_DRIVE_REFRESH_TOKEN, grant_type: 'refresh_token' })
  })
  if (!tokenResult.ok) throw new Error('Пройдите авторизацию Google Drive на Mac.')
  const { access_token } = await tokenResult.json()
  const start = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size&supportsAllDrives=true', {
    method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    headers: { authorization: 'Bearer ' + access_token, 'content-type': 'application/json',
      'x-upload-content-type': 'video/mp4', 'x-upload-content-length': String(size) },
    body: JSON.stringify({ name: 'studio-' + job.id + '-' + job.attemptId + '.mp4', parents: [env.STUDIO_DRIVE_FOLDER_ID] })
  })
  const location = start.headers.get('location')
  if (!start.ok || !location || new URL(location).origin !== 'https://www.googleapis.com') {
    throw new Error('Google Drive не начал загрузку финала.')
  }
  const result = await uploadFile(location, file, size, signal, { authorization: 'Bearer ' + access_token })
  const artifact = await result.json()
  if (Number(artifact.size) !== size || !artifact.id) throw new Error('Google Drive не подтвердил файл.')
  return artifact.id
}

async function renderJob(config, request, job) {
  const data = revision(job.revision)
  if (data.engineReleaseId !== config.engine || !['preview', 'final'].includes(job.profile)) throw new Error('Несовместимая версия движка.')
  const jobId = uuid(job.id)
  const target = path => jobId + '/' + path
  const info = { attemptId: uuid(job.attemptId) }
  const aborter = new AbortController()
  let stage = 'preparing'
  let healthyAt = Date.now()
  let stop = false
  const heartbeat = async () => {
    while (!stop) {
      try { await delay(15000, undefined, { signal: aborter.signal }) } catch { break }
      if (stop) break
      try {
        await request(target('heartbeat'), { ...info, stage })
        healthyAt = Date.now()
      } catch (error) {
        if (error.status === 409 || error.status === 403 || Date.now() - healthyAt > 60000) aborter.abort()
      }
    }
  }
  const heartbeatTask = heartbeat()
  const folder = await mkdtemp(join(tmpdir(), 'prodakshn-studio-'))
  const log = createWriteStream(join(folder, 'worker.log'), { flags: 'a' })
  log.on('error', error => console.warn('Render log unavailable:', error.code))
  try {
    const input = join(folder, 'revision.json')
    await writeFile(input, JSON.stringify(data))
    stage = 'rendering'
    await processResult(config.python, [join(config.root, 'tools', 'studio_render.py'), input, config.media, folder, job.profile],
      { cwd: config.root, stdio: ['ignore', 'pipe', 'pipe'], signal: aborter.signal }, log).catch(async error => {
      const diagnostic = await readFile(join(folder, 'worker.log'), 'utf8').catch(() => '')
      if (diagnostic) console.error(diagnostic.slice(-2500))
      const mediaError = diagnostic.split(/\r?\n/).find(line => line.startsWith('Исходник отсутствует'))
      throw mediaError ? new Error(mediaError) : error
    })
    const metadata = JSON.parse(await readFile(join(folder, 'result.json'), 'utf8'))
    stage = 'uploading'
    const file = join(folder, 'result.mp4')
    if (job.profile === 'preview') {
      if (metadata.size > 50_000_000) throw new Error('Превью превышает лимит 50 МБ.')
      const { signed } = await request(target('upload'), info)
      await uploadFile(signed, file, metadata.size, aborter.signal)
    } else {
      metadata.driveId = await publishDrive(config, job, file, metadata.size, aborter.signal)
    }
    await request(target('complete'), { ...info, ...metadata })
    console.info('Сборка готова:', job.id)
  } catch (error) {
    if (!aborter.signal.aborted) {
      await request(target('fail'), { ...info, explanation: error.message.replace(/[\r\n]+/g, ' ').slice(0, 280) })
        .catch(() => {})
    }
    console.warn('Сборка не завершена:', job.id, error.message)
  } finally {
    stop = true
    aborter.abort()
    await heartbeatTask
    log.end()
    await rm(folder, { recursive: true, force: true })
  }
}

if (process.platform !== 'darwin' && process.env.STUDIO_WORKER_ALLOW_OTHER_OS !== '1') {
  throw new Error('Фоновый рендер Продакшн Студио рассчитан на Mac.')
}
const config = configuration(process.env)
execFileSync('git', ['diff', '--quiet', 'HEAD', '--', 'editor', 'tools', 'studio'], { cwd: config.root })
const request = api(config)
console.info('Исполнитель готов. Версия движка:', config.engine)
while (true) {
  try {
    const { job, sourceCheck } = await request('claim', { engineReleaseId: config.engine, sourceChecks: true })
    if (job) await renderJob(config, request, job)
    else if (sourceCheck) await verifyPendingSource(config.media, request, sourceCheck)
    else await delay(5000)
  } catch (error) {
    console.warn('Очередь недоступна:', error.message)
    await delay(10000)
  }
}
