import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { uuid } from '../../packages/contracts/revision.mjs'
import { sourceAsset } from '../../packages/contracts/source-media.mjs'
import { heartbeatObserver } from './diagnostics/heartbeat.mjs'

const localFiles = { realpath, stat, createReadStream: checkedReadStream }
const transient = new Set(['ENOENT', 'EAGAIN', 'ETIMEDOUT'])
const denied = code => code === 'EACCES' || code === 'EPERM'
const timedOut = error => error?.code === 'ETIMEDOUT' || error?.name === 'TimeoutError'
const rejected = error => error?.status === 409 || error?.status === 403
const progressIntervalMs = 5000
const monotonic = () => performance.now()

function sourceChanged() {
  return Object.assign(new Error('Source identity changed before reading'), { code: 'EAGAIN', sourceChanged: true })
}

// Node на Windows может вернуть для пути на обычном диске номер диска 0, а для открытого файла — настоящий.
// Ноль значит «неизвестно»: тогда файл сверяется по номеру файла и пути.
const sameDisk = (left, right) => left === right || (process.platform === 'win32' && (!left || !right))

async function* checkedReadStream(file, { signal, before }) {
  // Open the validated target once and confirm it is still the same file
  // before letting the stream consume bytes.
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(error => {
    throw error?.code === 'ELOOP' ? sourceChanged() : error
  })
  try {
    const current = await handle.stat()
    if (!current.isFile() || !sameDisk(current.dev, before.dev) || current.ino !== before.ino || await realpath(file) !== file) {
      throw sourceChanged()
    }
    signal?.throwIfAborted()
    yield* handle.createReadStream({ signal, autoClose: false })
  } finally {
    await handle.close()
  }
}

function sourceLog(log, context) {
  return (level, event, attributes = {}, { error, durationMs } = {}) => {
    try { log?.emit(level, event, { context, attributes, error, durationMs }) } catch {}
  }
}

function failureReason(error, step) {
  if (error?.sourceChanged === true) return 'SOURCE_CHANGED_DURING_READ'
  if (error?.code === 'ENOENT') return 'SOURCE_NOT_FOUND'
  if (denied(error?.code)) return 'SOURCE_ACCESS_DENIED'
  if (step === 'source_read') return timedOut(error) ? 'SOURCE_READ_TIMEOUT' : 'SOURCE_READ_FAILED'
  if (step === 'source_realpath') return 'SOURCE_PATH_FAILED'
  return 'SOURCE_STAT_FAILED'
}

async function resolveRoot(root, files, emit, now) {
  const started = now()
  const rootConfigured = Boolean(root) && root.length !== 0
  emit('DEBUG', 'source.check.stage', { source_step: 'root_realpath', outcome: 'started', root_configured: rootConfigured })
  try {
    const path = await files.realpath(root)
    emit('DEBUG', 'source.check.stage', {
      source_step: 'root_realpath', outcome: 'ok', root_configured: rootConfigured
    }, { durationMs: now() - started })
    return { path }
  } catch (error) {
    const reason = !rootConfigured || error?.code === 'ENOENT' || error?.code === 'ENOTDIR'
      ? 'MEDIA_ROOT_MISSING' : 'MEDIA_ROOT_INACCESSIBLE'
    emit('DEBUG', 'source.check.stage', {
      source_step: 'root_realpath', outcome: 'failed', root_configured: rootConfigured, source_reason: reason
    }, { error, durationMs: now() - started })
    return { reason, error }
  }
}

async function observeRootType(path, files, emit, now) {
  const started = now()
  try {
    const rootIsDirectory = (await files.stat(path)).isDirectory()
    emit('DEBUG', 'source.check.stage', {
      source_step: 'root_stat', outcome: rootIsDirectory ? 'ok' : 'failed', root_is_directory: rootIsDirectory,
      source_reason: rootIsDirectory ? undefined : 'MEDIA_ROOT_NOT_DIRECTORY'
    }, { durationMs: now() - started })
    return rootIsDirectory
  } catch (error) {
    emit('DEBUG', 'source.check.stage', {
      source_step: 'root_stat', outcome: 'failed', source_reason: 'MEDIA_ROOT_INACCESSIBLE'
    }, { error, durationMs: now() - started })
  }
}

async function readAndHash(file, before, expected, signal, files, emit, now) {
  const started = now()
  let nextProgress = started + progressIntervalMs
  let bytes = 0
  let hashMs = 0
  const hash = createHash('sha256')
  emit('DEBUG', 'source.read.started', { source_step: 'source_read', expected_bytes: expected, read_bytes: 0 })
  try {
    for await (const chunk of files.createReadStream(file, { signal, before })) {
      bytes += chunk.length
      if (bytes > expected) break
      const hashing = now()
      hash.update(chunk)
      const tick = now()
      hashMs += tick - hashing
      if (tick >= nextProgress) {
        emit('TRACE', 'source.read.progress', { source_step: 'source_read', expected_bytes: expected, read_bytes: bytes },
          { durationMs: tick - started })
        nextProgress = tick + progressIntervalMs
      }
    }
  } catch (error) {
    const aborted = signal?.aborted === true
    emit('DEBUG', 'source.read.failed', {
      source_step: 'source_read', expected_bytes: expected, read_bytes: bytes, read_aborted: aborted, read_incomplete: true,
      source_reason: aborted ? 'SOURCE_CHECK_ABORTED' : failureReason(error, 'source_read')
    }, { durationMs: now() - started, error })
    throw error
  }
  emit('DEBUG', 'source.read.completed', {
    source_step: 'source_read', expected_bytes: expected, read_bytes: bytes, read_incomplete: bytes !== expected
  }, { durationMs: now() - started })
  if (bytes !== expected) return { bytes }
  const hashing = now()
  const sha256 = hash.digest('hex')
  return { bytes, sha256, hashMs: hashMs + now() - hashing }
}

async function inspectSource(root, asset, signal, { log, context, files: overrides, now = monotonic } = {}) {
  const files = overrides ? { ...localFiles, ...overrides } : localFiles
  const emit = sourceLog(log, { source_id: asset.id, ...context })
  const started = now()
  emit('DEBUG', 'source.check.started', { expected_bytes: asset.size, expected_sha256: asset.sha256 })
  let step = 'root_realpath'
  let stageStart = started
  let bytes
  const complete = (result, reason, legacy, error, extra = {}) => {
    const fields = { source_step: step, result, source_reason: reason, expected_bytes: asset.size, ...extra }
    if (legacy) emit('DEBUG', 'source.check.observed', { ...fields, reason: legacy, bytes }, { error })
    emit('DEBUG', 'source.check.resolved', fields, { durationMs: now() - started, error })
    return { result, reason, legacy, error, bytes }
  }
  const media = await resolveRoot(root, files, emit, now)
  if (!media.path) return complete('unavailable', media.reason, 'media_root', media.error)
  // Root metadata is observational. The source path and read still decide the server status.
  const rootIsDirectory = log ? await observeRootType(media.path, files, emit, now) : undefined
  try {
    step = 'source_realpath'
    stageStart = now()
    const file = await files.realpath(join(media.path, asset.path))
    const path = relative(media.path, file)
    const inside = Boolean(path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep))
    emit('DEBUG', 'source.check.stage', {
      source_step: step, outcome: inside ? 'ok' : 'failed', inside_media_root: inside,
      source_reason: inside ? undefined : 'SOURCE_OUTSIDE_MEDIA_ROOT'
    }, { durationMs: now() - stageStart })
    if (!inside) return complete('unavailable', 'SOURCE_OUTSIDE_MEDIA_ROOT', 'media_boundary')

    step = 'source_stat_before'
    stageStart = now()
    const before = await files.stat(file)
    const regular = before.isFile()
    const comparison = before.size < asset.size ? 'smaller' : before.size > asset.size ? 'larger' : 'equal'
    const sizes = { expected_bytes: asset.size, actual_bytes: before.size, comparison }
    emit('DEBUG', 'source.check.stage', {
      source_step: step, outcome: regular ? 'ok' : 'failed', is_regular_file: regular, ...sizes
    }, { durationMs: now() - stageStart })
    if (!regular) return complete('unavailable', 'SOURCE_NOT_REGULAR_FILE', 'not_file')
    if (comparison !== 'equal') {
      bytes = before.size
      return comparison === 'smaller'
        ? complete('waiting', 'SOURCE_SIZE_INCOMPLETE', 'size_smaller', undefined, sizes)
        : complete('changed', 'SOURCE_SIZE_MISMATCH', 'size_larger', undefined, sizes)
    }

    step = 'source_read'
    stageStart = now()
    const read = await readAndHash(file, before, asset.size, signal, files, emit, now)
    bytes = read.bytes
    if (bytes > asset.size) {
      return complete('changed', 'SOURCE_CHANGED_DURING_READ', 'size_larger', undefined, { read_bytes: bytes })
    }
    const matches = read.sha256 === asset.sha256
    if (read.sha256) {
      emit('DEBUG', 'source.hash.compared', {
        source_step: 'source_hash', expected_sha256: asset.sha256, actual_sha256: read.sha256, hash_matches: matches
      }, { durationMs: read.hashMs })
    }

    step = 'source_stat_after'
    stageStart = now()
    const after = await files.stat(file)
    const changes = {
      size_changed: before.size !== after.size, mtime_changed: before.mtimeMs !== after.mtimeMs,
      file_id_changed: before.dev !== after.dev || before.ino !== after.ino || !after.isFile()
    }
    const unstable = Object.values(changes).some(Boolean)
    emit('DEBUG', 'source.check.stage', {
      source_step: step, outcome: 'ok', actual_bytes: after.size, ...changes
    }, { durationMs: now() - stageStart })
    if (unstable) {
      return complete('waiting', 'SOURCE_CHANGED_DURING_READ', 'changed_during_read', undefined, changes)
    }
    if (bytes < asset.size) {
      return complete('waiting', 'SOURCE_READ_INCOMPLETE', 'changed_during_read', undefined, { read_bytes: bytes })
    }
    step = 'source_hash'
    return matches
      ? complete('ready', 'SOURCE_CHECK_READY')
      : complete('changed', 'SOURCE_HASH_MISMATCH', 'hash_mismatch', undefined, { hash_matches: false })
  } catch (error) {
    if (signal?.aborted) {
      if (step !== 'source_read') emit('DEBUG', 'source.check.stage', {
        source_step: step, outcome: 'aborted', source_reason: 'SOURCE_CHECK_ABORTED'
      }, { error, durationMs: now() - stageStart })
      throw error
    }
    // Файл вместо общей папки: Mac отвечает ENOTDIR, Windows — ENOENT. Ждать такой исходник бесполезно.
    const rootIsFile = rootIsDirectory === false && step === 'source_realpath' && ['ENOTDIR', 'ENOENT'].includes(error?.code)
    const result = !rootIsFile && transient.has(error?.code) ? 'waiting' : 'unavailable'
    const reason = rootIsFile ? 'MEDIA_ROOT_NOT_DIRECTORY' : failureReason(error, step)
    if (step !== 'source_read') {
      emit('DEBUG', 'source.check.stage', {
        source_step: step, outcome: 'failed', source_reason: reason
      }, { error, durationMs: now() - stageStart })
    }
    const legacy = { source_realpath: 'resolve_source', source_stat_before: 'stat_before', source_read: 'read_hash', source_stat_after: 'stat_after' }
    return complete(result, reason, legacy[step], error)
  }
}

export async function checkSource(root, asset, signal, observe = result => result, options) {
  const { result, legacy, error, bytes } = await inspectSource(root, sourceAsset(asset), signal, options)
  if (!legacy) return result
  const details = error ? { error } : bytes === undefined ? undefined : { bytes }
  const observed = details ? observe(result, legacy, details) : observe(result, legacy)
  return legacy === 'media_root' ? result : observed
}

export async function verifyPendingSource(root, request, check, {
  log, shutdown = new AbortController().signal, wait = delay, files = localFiles, now = monotonic, onReady
} = {}) {
  const asset = sourceAsset(check.asset)
  const ids = { projectId: uuid(check.projectId), sourceId: asset.id, attemptId: uuid(check.attemptId) }
  const context = { project_id: ids.projectId, source_id: ids.sourceId, attempt_id: ids.attemptId }
  const emit = sourceLog(log, context)
  const control = new AbortController()
  const signal = AbortSignal.any([control.signal, shutdown])
  const reportingComplete = new AbortController()
  const heartbeatSignal = AbortSignal.any([signal, reportingComplete.signal])
  const send = result => request('source-report', { ...ids, result }, context)
  const observed = heartbeatObserver({
    emit: (level, event, { attributes, error }) => emit(level, event, attributes, { error })
  }, context)
  const stage = 'source-check'
  let healthyAt = Date.now()
  let abortReason
  const leaseLost = (error, operation) => emit('WARN', 'source.check.lease_lost', {
    source_reason: 'SOURCE_LEASE_LOST', source_step: operation, http_status: error?.status
  }, { error })
  const heartbeat = async () => {
    while (!heartbeatSignal.aborted) {
      try { await wait(15000, undefined, { signal: heartbeatSignal }) } catch { break }
      if (heartbeatSignal.aborted) break
      try {
        await send('checking')
        if (heartbeatSignal.aborted) break
        healthyAt = Date.now()
        observed.recovered(stage)
      } catch (error) {
        if (heartbeatSignal.aborted) break
        abortReason = rejected(error) ? 'lease_rejected' : Date.now() - healthyAt > 60000 ? 'heartbeat_timeout' : undefined
        observed.failed(error, stage, abortReason)
        if (abortReason) {
          leaseLost(error, 'source_heartbeat')
          control.abort()
        }
      }
    }
  }
  const started = now()
  const reporting = heartbeat()
  try {
    const { result, reason } = await inspectSource(root, asset, signal, { log, context, files, now })
    // Пока идёт расшифровка, сборщик продолжает отмечаться. Её неудача сборку не останавливает.
    if (result === 'ready' && onReady && !signal.aborted) {
      await onReady({ projectId: ids.projectId, asset }, signal).catch(error => {
        if (!signal.aborted) console.warn('Расшифровка не получилась:', error.message)
      })
    }
    if (!signal.aborted) {
      // Once the final report starts, its response determines the outcome of this attempt.
      reportingComplete.abort()
      const reportStart = now()
      const attrs = { result, source_reason: reason, source_step: 'source_report' }
      emit('DEBUG', 'source.report.started', attrs)
      try {
        await send(result)
      } catch (error) {
        if (rejected(error)) leaseLost(error, 'source_report')
        emit('WARN', 'source.report.failed', {
          ...attrs, http_status: error?.status
        }, { error, durationMs: now() - reportStart })
        throw error
      }
      emit('DEBUG', 'source.report.completed', attrs, { durationMs: now() - reportStart })
      emit('DEBUG', 'source.check.completed', attrs, { durationMs: now() - started })
    }
  } catch (error) {
    if (!signal.aborted) {
      emit('WARN', 'source.check.failed', {}, { durationMs: now() - started, error })
      throw error
    }
    // Keep the existing poll-loop handling of an aborted lease probe.
    if (!shutdown.aborted) throw error
  } finally {
    if (signal.aborted) {
      emit('WARN', 'source.check.aborted', {
        reason: abortReason ?? shutdown.reason?.kind, source_reason: abortReason ? 'SOURCE_LEASE_LOST' : 'SOURCE_CHECK_ABORTED'
      }, { durationMs: now() - started })
    }
    control.abort()
    await reporting
  }
}
