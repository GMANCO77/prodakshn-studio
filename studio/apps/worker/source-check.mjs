import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { uuid } from '../../packages/contracts/revision.mjs'
import { sourceAsset } from '../../packages/contracts/source-media.mjs'
import { heartbeatObserver } from './diagnostics/heartbeat.mjs'
import { elapsed } from './diagnostics/logger.mjs'

export async function checkSource(root, asset, signal, observe = result => result) {
  asset = sourceAsset(asset)
  const media = await realpath(root).catch(error => {
    observe('unavailable', 'media_root', { error })
    return null
  })
  if (!media) return 'unavailable'
  let step = 'resolve_source'
  try {
    const file = await realpath(join(media, asset.path))
    const path = relative(media, file)
    if (!path || isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) return observe('unavailable', 'media_boundary')
    step = 'stat_before'
    const before = await stat(file)
    if (!before.isFile()) return observe('unavailable', 'not_file')
    if (before.size < asset.size) return observe('waiting', 'size_smaller', { bytes: before.size })
    if (before.size > asset.size) return observe('changed', 'size_larger', { bytes: before.size })
    step = 'read_hash'
    const hash = createHash('sha256')
    let bytes = 0
    for await (const chunk of createReadStream(file, { signal })) {
      bytes += chunk.length
      if (bytes > asset.size) return observe('changed', 'size_larger', { bytes })
      hash.update(chunk)
    }
    step = 'stat_after'
    const after = await stat(file)
    if (bytes < asset.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs ||
        before.ino !== after.ino) return observe('waiting', 'changed_during_read', { bytes })
    return hash.digest('hex') === asset.sha256 ? 'ready' : observe('changed', 'hash_mismatch', { bytes })
  } catch (error) {
    if (signal?.aborted) throw error
    const result = ['ENOENT', 'EAGAIN', 'ETIMEDOUT'].includes(error.code) ? 'waiting' : 'unavailable'
    return observe(result, step, { error })
  }
}

export async function verifyPendingSource(root, request, check, {
  log, shutdown = new AbortController().signal, wait = delay
} = {}) {
  const asset = sourceAsset(check.asset)
  const ids = { projectId: uuid(check.projectId), sourceId: asset.id, attemptId: uuid(check.attemptId) }
  const context = { project_id: ids.projectId, source_id: ids.sourceId, attempt_id: ids.attemptId }
  const control = new AbortController()
  const signal = AbortSignal.any([control.signal, shutdown])
  const send = result => request('source-report', { ...ids, result }, context)
  const observed = heartbeatObserver(log, context)
  const stage = 'source-check'
  let healthyAt = Date.now()
  let abortReason
  const heartbeat = async () => {
    while (!signal.aborted) {
      try { await wait(15000, undefined, { signal }) } catch { break }
      if (signal.aborted) break
      try {
        await send('checking')
        healthyAt = Date.now()
        observed.recovered(stage)
      } catch (error) {
        const rejected = error.status === 409 || error.status === 403
        abortReason = rejected ? 'lease_rejected' : Date.now() - healthyAt > 60000 ? 'heartbeat_timeout' : undefined
        observed.failed(error, stage, abortReason)
        if (abortReason) control.abort()
      }
    }
  }
  const start = performance.now()
  log?.emit('DEBUG', 'source.check.started', { context, attributes: { expected_bytes: asset.size } })
  const reporting = heartbeat()
  const observe = (result, reason, { error, bytes } = {}) => {
    log?.emit('DEBUG', 'source.check.observed', { context, error,
      attributes: { result, reason, bytes, expected_bytes: asset.size } })
    return result
  }
  try {
    const result = await checkSource(root, asset, signal, observe)
    if (!signal.aborted) {
      await send(result)
      log?.emit('DEBUG', 'source.check.completed', { context, durationMs: elapsed(start), attributes: { result } })
    }
  } catch (error) {
    if (!signal.aborted) {
      log?.emit('WARN', 'source.check.failed', { context, durationMs: elapsed(start), error })
      throw error
    }
    // A lease-aborted probe previously propagated its error to the poll loop.
    if (!shutdown.aborted) throw error
  } finally {
    if (signal.aborted) {
      log?.emit('WARN', 'source.check.aborted', { context, durationMs: elapsed(start),
        attributes: { reason: abortReason ?? shutdown.reason?.kind } })
    }
    control.abort()
    await reporting
  }
}
