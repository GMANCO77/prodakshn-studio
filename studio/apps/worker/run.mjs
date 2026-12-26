import { spawn, execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { revision, uuid } from '../../packages/contracts/revision.mjs'
import { engineRelease } from './engine-release.mjs'
import { verifyPendingSource } from './source-check.mjs'
import { canExport, createTransport } from './transport.mjs'
import { startDelivery } from './diagnostics/delivery.mjs'
import { prepareTranscript, whisperSettings } from './transcribe.mjs'
import { createDiagnostics, diagnosticsConfig, elapsed } from './diagnostics/logger.mjs'
import { heartbeatObserver } from './diagnostics/heartbeat.mjs'
import { buildProgress } from './progress.mjs'
import { captureProcessLogs, captureToolLifecycle, observeRemotionProgress } from './diagnostics/process-logs.mjs'

// Windows передаёт путь к просьбе сама (tools/windows-worker.ps1). На Маке его пишет «Обновить сборщик.command» и сам же
// убирает; просьба старше часа осталась от оборванного обновления, иначе служба больше никогда не взяла бы задание.
export function restartRequested(env, { platform = process.platform, home = homedir(), now = Date.now() } = {}) {
  if (env.STUDIO_RESTART_REQUEST) return existsSync(env.STUDIO_RESTART_REQUEST)
  if (platform !== 'darwin') return false
  const asked = statSync(join(home, '.prodakshn-studio', 'restart-requested'), { throwIfNoEntry: false })
  return Boolean(asked && now - asked.mtimeMs < 3_600_000)
}

function configuration(env) {
  const root = resolve(env.STUDIO_REPO_ROOT ?? process.cwd())
  for (const key of ['STUDIO_URL', 'STUDIO_WORKER_TOKEN', 'STUDIO_MEDIA_ROOT']) {
    if (!env[key]) throw new Error('Отсутствует ' + key)
  }
  const url = new URL(env.STUDIO_URL)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) {
    throw new Error('Адрес Studio должен использовать HTTPS.')
  }
  const python = env.STUDIO_PYTHON ?? join(root, 'tools', 'venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']))
  return {
    root, origin: url.origin, token: env.STUDIO_WORKER_TOKEN, media: resolve(env.STUDIO_MEDIA_ROOT),
    python, whisper: whisperSettings(env, python),
    engine: engineRelease(root),
    env
  }
}

const renderProcess = {
  process: 'python',
  command: 'python tools/studio_render.py <revision> <media> <workspace> <profile>'
}
const validationMessage = /^(?:Исходник отсутствует|Исходник должен|Неподдерживаемая версия|Неподдерживаемый формат|Нужна расшифровка|Склейка выходит|Звуковое событие|FFprobe вернул|Длительность превью)/
const mediaMessage = /^Исходник отсутствует/

function renderChild(config, args, signal, log, context, done) {
  const start = performance.now()
  let validationError
  let mediaError
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const grouped = process.platform !== 'win32'
    const env = {
      // Без этого Python на Windows пишет ошибки в старой кодировке, и человек вместо причины видит только код.
      ...config.env, PYTHONIOENCODING: 'utf-8', STUDIO_RENDER_DIAGNOSTICS_FD: '3',
      STUDIO_RENDER_DIAGNOSTICS_DETAIL: log.enabled('TRACE') ? '1' : '0'
    }
    for (const key of ['STUDIO_WORKER_TOKEN', 'STUDIO_DRIVE_CLIENT_SECRET', 'STUDIO_DRIVE_REFRESH_TOKEN']) delete env[key]
    const child = spawn(config.python, args, {
      cwd: config.root, stdio: ['ignore', 'pipe', 'pipe', 'pipe'], detached: grouped, env
    })
    let spawnError
    child.once('error', error => { spawnError = error })
    const stop = () => {
      if (!child.pid) return
      try {
        if (grouped) process.kill(-child.pid, 'SIGTERM')
        // Windows has no process groups: killing Python alone would leave FFmpeg, Node and the browser running.
        else spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
          .once('error', () => child.kill())
      } catch (error) {
        if (error.code !== 'ESRCH') console.warn('Render shutdown:', error.code)
      }
    }
    signal.addEventListener('abort', stop, { once: true })
    const progress = observeRemotionProgress(log, context)
    const finishOutput = captureProcessLogs(child, log, context, line => {
      if (done.output(line)) return false
      if (progress.output(line)) return false
      if (!validationError && validationMessage.test(line)) validationError = line
      if (!mediaError && mediaMessage.test(line)) mediaError = line
    })
    const finishTools = captureToolLifecycle(child.stdio[3], log, context, record => {
      progress.stage(record)
      done.stage(record)
    })
    child.once('spawn', () => log.emit('INFO', 'render.process.started', { context, attributes: renderProcess }))
    // close follows both process exit and closure of the stdio streams.
    child.once('close', (code, exitSignal) => {
      signal.removeEventListener('abort', stop)
      finishOutput()
      finishTools()
      const processOutcome = signal.aborted ? 'cancelled' : spawnError?.code === 'ENOENT' ? 'executable_missing'
        : spawnError ? 'spawn_failed' : exitSignal ? 'signalled' : code === 0 ? 'succeeded' : 'exit_nonzero'
      log.emit('DEBUG', 'render.process.exited', {
        context, durationMs: elapsed(start), attributes: {
          ...renderProcess, exit_code: code, signal: exitSignal, process_outcome: processOutcome
        }
      })
      if (code === 0 && !signal.aborted && !spawnError) {
        resolve()
        return
      }
      const error = spawnError ?? Object.assign(
        new Error(mediaError ?? 'Сборка оборвалась. Нажми «Повторить сборку», а если не поможет, открой «Диагностику».'),
        { code: signal.aborted ? 'RENDER_CANCELLED' : exitSignal ? 'RENDER_PROCESS_SIGNAL' : 'RENDER_EXIT' }
      )
      if (validationError && !signal.aborted) {
        log.emit('ERROR', 'render.validation.failed', {
          context, error: Object.assign(new Error(validationError), { code: 'RENDER_VALIDATION' })
        })
      }
      reject(error)
    })
  }).catch(error => {
    log.emit(signal.aborted ? 'WARN' : 'ERROR', 'render.process.failed', {
      context, durationMs: elapsed(start), error, attributes: renderProcess
    })
    throw error
  })
}

async function transcribeSource(config, source, signal, log) {
  if (!config.whisper) return
  const started = performance.now()
  const context = { project_id: source.projectId, source_id: source.asset?.id, attempt_id: source.attemptId }
  console.info('Расшифровываем речь исходника, это может занять несколько минут.')
  let result
  try { result = await prepareTranscript(config, source, { signal }) } catch (error) {
    if (!signal.aborted) log.emit('WARN', 'source.speech.failed', { context, error, durationMs: elapsed(started) })
    throw error
  }
  log.emit('INFO', 'source.speech.completed', { context, durationMs: elapsed(started) })
  console.info(result === 'exists' ? 'Расшифровка уже есть.' : 'Расшифровка готова за ' + Math.round(elapsed(started) / 1000) + ' с.')
}

async function reportArtifact(transport, target, report, body, log, context) {
  const start = performance.now()
  try {
    await transport.request(target(report), body, context)
    log.emit('DEBUG', 'artifact.report.completed', { context, durationMs: elapsed(start), attributes: { operation: report } })
  } catch (error) {
    log.emit('WARN', 'artifact.report.failed', { context, durationMs: elapsed(start), error, attributes: { operation: report } })
    throw error
  }
}

const uploadRetryDelays = [3000, 10_000, 30_000, 60_000]
// An upload may take five minutes to time out, so the total time is limited along with the number of attempts.
const uploadRetryWindowMs = 600_000
const retryableUpload = error => error?.code !== 'HTTP_ERROR' || error.status === 408 || error.status === 429 || error.status >= 500

async function publishPreview(transport, target, info, file, size, signal, log, context, wait) {
  const start = performance.now()
  let signed
  let sent = false
  for (let attempt = 0; ; attempt++) {
    const repeated = sent
    try {
      // The signed address stays valid between attempts. Signing again would fail if the file had already landed.
      signed ??= (await transport.request(target('upload'), info, context)).signed
      sent = true
      await transport.uploadFile('storage.put', context, signed, file, size, signal)
      return
    } catch (error) {
      // An earlier attempt landed but its answer was lost. The server compares the size before completing the job.
      if (repeated && error.duplicate) return
      const pause = uploadRetryDelays[attempt]
      if (signal.aborted || pause === undefined || !retryableUpload(error) || elapsed(start) > uploadRetryWindowMs) throw error
      log.emit('WARN', 'artifact.upload.retrying', { context, error, retryable: true, attributes: { retry_delay_ms: pause } })
      await wait(pause, undefined, { signal })
    }
  }
}

async function uploadArtifact(transport, job, target, info, folder, metadata, signal, log, context, wait) {
  const start = performance.now()
  const attributes = { profile: job.profile, target: job.profile === 'preview' ? 'supabase' : 'google-drive', bytes: metadata?.size }
  log.emit('INFO', 'artifact.upload.started', { context, attributes })
  try {
    const file = join(folder, 'result.mp4')
    if (job.profile === 'preview') {
      if (metadata.size > 50_000_000) throw new Error('Превью превышает лимит 50 МБ.')
      await publishPreview(transport, target, info, file, metadata.size, signal, log, context, wait)
    } else {
      metadata.driveId = await transport.publishDrive(context, job, file, metadata.size, signal)
    }
    log.emit('INFO', 'artifact.upload.completed', { context, durationMs: elapsed(start), attributes })
  } catch (error) {
    log.emit('ERROR', 'artifact.upload.failed', { context, durationMs: elapsed(start), error, attributes })
    throw error
  }
}

function jobContext(job) {
  return {
    job_id: job?.id, attempt_id: job?.attemptId, project_id: job?.revision?.projectId,
    revision_id: job?.revisionId, trace_id: job?.traceId
  }
}

async function renderJob(config, transport, job, log, shutdown, wait) {
  const start = performance.now()
  const context = jobContext(job)
  let data
  let jobId
  let info
  try {
    data = revision(job.revision)
    if (data.engineReleaseId !== config.engine || !['preview', 'final'].includes(job.profile)) throw new Error('Несовместимая версия движка.')
    jobId = uuid(job.id)
    info = { attemptId: uuid(job.attemptId) }
  } catch (error) {
    log.emit('WARN', 'job.rejected', { context, error, attributes: { reason: 'invalid_job', profile: job?.profile } })
    throw error
  }
  const target = path => jobId + '/' + path
  context.project_id = data.projectId
  const attributes = { profile: job.profile }
  log.emit('INFO', 'job.accepted', { context, attributes })
  const aborter = new AbortController()
  const signal = AbortSignal.any([aborter.signal, shutdown])
  const observed = heartbeatObserver(log, context)
  let stage = 'preparing'
  const done = buildProgress()
  let healthyAt = Date.now()
  let folder
  let abortReason
  const heartbeat = async () => {
    while (!signal.aborted) {
      try { await wait(15000, undefined, { signal }) } catch { break }
      if (signal.aborted) break
      try {
        await transport.request(target('heartbeat'), { ...info, stage, percent: done.percent }, context)
        healthyAt = Date.now()
        observed.recovered(stage)
      } catch (error) {
        const rejected = error.status === 409 || error.status === 403
        const reason = rejected ? 'lease_rejected' : Date.now() - healthyAt > 60000 ? 'heartbeat_timeout' : undefined
        observed.failed(error, stage, reason)
        if (reason && !signal.aborted) {
          abortReason = reason
          log.emit('WARN', 'job.lease.lost', { context, error, attributes: { stage, reason } })
          aborter.abort()
        }
      }
    }
  }
  const heartbeatTask = heartbeat()
  try {
    log.emit('INFO', 'render.preparing', { context, attributes })
    const preparing = performance.now()
    folder = await mkdtemp(join(tmpdir(), 'prodakshn-studio-'))
    log.emit('DEBUG', 'workspace.created', { context, durationMs: elapsed(preparing) })
    const input = join(folder, 'revision.json')
    await writeFile(input, JSON.stringify(data))
    stage = 'rendering'
    const rendering = performance.now()
    await renderChild(config, [join(config.root, 'tools', 'studio_render.py'), input, config.media, folder, job.profile], signal, log, context, done)
    const readStarted = performance.now()
    log.emit('DEBUG', 'render.result.read.started', { context })
    let metadata
    let reason = 'result_unreadable'
    try {
      const raw = await readFile(join(folder, 'result.json'), 'utf8')
      reason = 'result_invalid_json'
      metadata = JSON.parse(raw)
    } catch (error) {
      const attributes = { technical_reason: error.code === 'ENOENT' ? 'result_missing' : reason }
      log.emit('ERROR', 'render.result.read.failed', { context, attributes, error, durationMs: elapsed(readStarted) })
      log.emit('ERROR', 'render.validation.failed', { context, attributes, error })
      throw error
    }
    log.emit('DEBUG', 'render.result.read.completed', { context, durationMs: elapsed(readStarted) })
    log.emit('INFO', 'render.completed', {
      context, durationMs: elapsed(rendering), attributes: { ...attributes, bytes: metadata?.size, duration_ms: metadata?.durationMs }
    })
    stage = 'uploading'
    done.uploading()
    await uploadArtifact(transport, job, target, info, folder, metadata, signal, log, context, wait)
    await reportArtifact(transport, target, 'complete', { ...info, ...metadata }, log, context)
    log.emit('INFO', 'job.completed', { context, durationMs: elapsed(start), attributes })
    console.info('Сборка готова:', job.id)
  } catch (error) {
    if (signal.aborted) {
      log.emit('WARN', 'job.aborted', {
        context, durationMs: elapsed(start), error, attributes: { ...attributes, stage, reason: abortReason ?? shutdown.reason?.kind }
      })
    } else {
      log.emit('ERROR', 'job.failed', { context, durationMs: elapsed(start), error, attributes: { ...attributes, stage } })
      await reportArtifact(transport, target, 'fail', {
        ...info, explanation: error.message.replace(/[\r\n]+/g, ' ').slice(0, 280)
      }, log, context).catch(() => {})
    }
    console.warn('Сборка не завершена:', job.id)
  } finally {
    aborter.abort()
    await heartbeatTask
    if (folder) {
      const cleaning = performance.now()
      log.emit('DEBUG', 'workspace.cleanup.started', { context })
      await log.flush()
      try {
        await rm(folder, { recursive: true, force: true })
        log.emit('DEBUG', 'workspace.cleanup.completed', { context, durationMs: elapsed(cleaning) })
      } catch (error) {
        log.emit('WARN', 'workspace.cleanup.failed', { context, durationMs: elapsed(cleaning), error })
        throw error
      }
    }
  }
}

// Превью проектов, удалённых навсегда, стираются через сутки сами: сервер отдаёт их по одному, пока не кончатся.
const tidyDelayMs = 300_000, tidyEveryMs = 3_600_000, tidySteps = 40
async function tidyPreviews(transport, log, shutdown) {
  const start = performance.now()
  let count = 0
  try {
    for (let step = 0; step < tidySteps && !shutdown.aborted; step++) {
      const { status, removed } = await transport.request('cleanup', {})
      if (removed) count++
      if (status !== 'pending') break
    }
  } catch (error) {
    // 404 — сайт ещё прежней версии. Любой сбой ждёт следующего часа: сборке роликов уборка мешать не должна.
    log.emit('WARN', 'previews.cleanup.failed', { durationMs: elapsed(start), error, retryable: true, attributes: { count } })
    return
  }
  if (count) log.emit('INFO', 'previews.cleanup.completed', { durationMs: elapsed(start), attributes: { count } })
}

export async function runWorker({
  env = process.env, log = createDiagnostics(diagnosticsConfig(env)),
  shutdown = new AbortController().signal, fetcher = fetch, wait = delay, driveId, deliver = false
} = {}) {
  const started = performance.now()
  let failed = false
  let delivery
  log.emit('INFO', 'worker.started')
  try {
    let config
    try {
      if (!['darwin', 'win32'].includes(process.platform) && env.STUDIO_WORKER_ALLOW_OTHER_OS !== '1') {
        throw new Error('Фоновый рендер Продакшн Студио рассчитан на Mac и Windows.')
      }
      config = configuration(env)
      log.setEngineRelease(config.engine)
      if (deliver) delivery = startDelivery({ log, origin: config.origin, token: config.token, fetcher })
      execFileSync('git', ['diff', '--quiet', 'HEAD', '--', 'editor', 'tools', 'studio'], { cwd: config.root })
      log.emit('DEBUG', 'worker.configuration.checked', {
        durationMs: elapsed(started), attributes: { result: 'valid', drive_configured: Boolean(env.STUDIO_DRIVE_FOLDER_ID), root_configured: Boolean(env.STUDIO_MEDIA_ROOT) }
      })
    } catch (error) {
      log.emit('ERROR', 'worker.configuration.checked', {
        error, durationMs: elapsed(started), attributes: { root_configured: Boolean(env.STUDIO_MEDIA_ROOT) }
      })
      throw error
    }
    const transport = createTransport(config, log, fetcher, { driveId, wait })
    log.emit('INFO', 'worker.ready', { durationMs: elapsed(started) })
    console.info('Исполнитель готов. Версия движка:', config.engine)
    let tidyAt = performance.now() + tidyDelayMs
    while (!shutdown.aborted) {
      // «Обновить сборщик»: уходим только здесь, между заданиями, чтобы не оборвать сборку.
      if (restartRequested(env)) {
        console.info('Просьба обновиться: сборщик освобождается.')
        break
      }
      try {
        const claimStart = performance.now()
        log.emit('TRACE', 'job.claim.started')
        let next
        try {
          next = await transport.request('claim', {
            engineReleaseId: config.engine, sourceChecks: true, canExport: await canExport(config.env, driveId)
          })
        } catch (error) {
          log.emit('WARN', 'job.claim.failed', {
            durationMs: elapsed(claimStart), error, retryable: true, attributes: { retry_delay_ms: 10_000 }
          })
          throw error
        }
        if (shutdown.aborted) break
        const { job, sourceCheck } = next
        log.emit(job || sourceCheck ? 'DEBUG' : 'TRACE', 'job.claim.completed', {
          context: job ? jobContext(job) : sourceCheck && {
            project_id: sourceCheck.projectId, source_id: sourceCheck.asset?.id, attempt_id: sourceCheck.attemptId
          },
          durationMs: elapsed(claimStart), attributes: { result: job ? 'job' : sourceCheck ? 'source-check' : 'empty' }
        })
        if (job) await renderJob(config, transport, job, log, shutdown, wait)
        else if (sourceCheck) await verifyPendingSource(config.media, transport.request, sourceCheck, {
          log, shutdown, wait, onReady: (source, signal) => transcribeSource(config, { ...source, attemptId: sourceCheck.attemptId }, signal, log)
        })
        else {
          log.emit('TRACE', 'job.claim.empty')
          if (performance.now() >= tidyAt) {
            tidyAt = performance.now() + tidyEveryMs
            await tidyPreviews(transport, log, shutdown)
          }
          await wait(5000, undefined, { signal: shutdown })
        }
      } catch (error) {
        if (shutdown.aborted) break
        console.warn('Очередь недоступна:', error.status ?? error.code ?? 'worker error')
        await wait(10000, undefined, { signal: shutdown }).catch(waitError => {
          if (!shutdown.aborted) throw waitError
        })
      }
    }
  } catch (error) {
    failed = true
    log.emit('ERROR', 'worker.unhandled_error', { error })
    throw error
  } finally {
    const attributes = { reason: failed ? 'fatal' : shutdown.reason?.kind ?? 'normal', signal: shutdown.reason?.signal }
    if (!shutdown.reason?.reported) log.emit('INFO', 'worker.shutdown.started', { attributes })
    log.emit('INFO', 'worker.shutdown.completed', { durationMs: elapsed(started), attributes })
    await delivery?.close()
    await log.close()
  }
}

async function main() {
  const controller = new AbortController()
  const log = createDiagnostics(diagnosticsConfig(process.env))
  function stop(kind, signal, error) {
    if (error) log.emit('ERROR', 'worker.unhandled_error', { error })
    if (controller.signal.aborted) return
    if (kind === 'fatal') process.exitCode = 1
    const reason = { kind, signal, reported: true }
    log.emit('INFO', 'worker.shutdown.started', { attributes: { reason: kind, signal } })
    controller.abort(reason)
    setTimeout(() => process.exit(process.exitCode ?? 1), 15_000).unref()
  }
  const term = () => stop('signal', 'SIGTERM')
  const interrupt = () => stop('signal', 'SIGINT')
  const fatal = error => stop('fatal', undefined, error)
  process.once('SIGTERM', term)
  process.once('SIGINT', interrupt)
  process.on('uncaughtException', fatal)
  process.on('unhandledRejection', fatal)
  try {
    await runWorker({ log, shutdown: controller.signal, deliver: true })
  } catch {
    process.exitCode = 1
    console.error('Worker stopped after an error. See the local diagnostics log.')
  } finally {
    process.off('SIGTERM', term)
    process.off('SIGINT', interrupt)
    process.off('uncaughtException', fatal)
    process.off('unhandledRejection', fatal)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
