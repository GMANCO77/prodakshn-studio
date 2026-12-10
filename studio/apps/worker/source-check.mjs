import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { uuid } from '../../packages/contracts/revision.mjs'
import { sourceAsset } from '../../packages/contracts/source-media.mjs'

export async function checkSource(root, asset, signal) {
  asset = sourceAsset(asset)
  const media = await realpath(root).catch(() => null)
  if (!media) return 'unavailable'
  try {
    const file = await realpath(join(media, asset.path))
    const path = relative(media, file)
    if (!path || isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) return 'unavailable'
    const before = await stat(file)
    if (!before.isFile()) return 'unavailable'
    if (before.size < asset.size) return 'waiting'
    if (before.size > asset.size) return 'changed'
    const hash = createHash('sha256')
    let bytes = 0
    for await (const chunk of createReadStream(file, { signal })) {
      bytes += chunk.length
      if (bytes > asset.size) return 'changed'
      hash.update(chunk)
    }
    const after = await stat(file)
    if (bytes < asset.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs ||
        before.ino !== after.ino) return 'waiting'
    return hash.digest('hex') === asset.sha256 ? 'ready' : 'changed'
  } catch (error) {
    if (signal?.aborted) throw error
    return ['ENOENT', 'EAGAIN', 'ETIMEDOUT'].includes(error.code) ? 'waiting' : 'unavailable'
  }
}

export async function verifyPendingSource(root, request, check) {
  const asset = sourceAsset(check.asset)
  const ids = { projectId: uuid(check.projectId), sourceId: asset.id, attemptId: uuid(check.attemptId) }
  const control = new AbortController()
  const send = result => request('source-report', { ...ids, result })
  let healthyAt = Date.now()
  const heartbeat = async () => {
    while (!control.signal.aborted) {
      try { await delay(15000, undefined, { signal: control.signal }) } catch { break }
      try {
        await send('checking')
        healthyAt = Date.now()
      } catch (error) {
        if (error.status === 409 || error.status === 403 || Date.now() - healthyAt > 60000) control.abort()
      }
    }
  }
  const reporting = heartbeat()
  try {
    const result = await checkSource(root, asset, control.signal)
    if (!control.signal.aborted) await send(result)
  } finally {
    control.abort()
    await reporting
  }
}
