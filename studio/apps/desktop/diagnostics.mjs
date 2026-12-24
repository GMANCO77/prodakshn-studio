import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, open, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CommandError } from './draft-state.mjs'

const source = new URL('../../packages/observability/events.mjs', import.meta.url)
const bundled = new URL('./observability/events.mjs', import.meta.url)
const { createDiagnosticLogger } = await import((existsSync(fileURLToPath(source)) ? source : bundled).href)
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const logName = /^desktop-[a-f0-9-]{36}-\d+\.jsonl$/

async function installationId(directory) {
  const path = join(directory, 'device-id')
  const read = async () => {
    const file = await stat(path)
    if (!file.isFile() || file.size !== 36) return null
    const existing = await readFile(path, 'utf8')
    return idPattern.test(existing) ? existing : null
  }
  const existing = await read().catch(() => null)
  if (existing) return existing
  const id = randomUUID()
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    await writeFile(path, id, { mode: 0o600, flag: 'wx' })
    return id
  } catch {
    return await read().catch(() => null) ?? id
  }
}

export function createDesktopLogWriter(directory, sessionId, {
  maxFileBytes = 1024 * 1024, maxFiles = 5, maxPending = 128
} = {}) {
  if (!idPattern.test(sessionId)) throw new Error('Invalid diagnostics session')
  let file
  let bytes = 0
  let generation = 0
  let pending = 0
  let tail = Promise.resolve()

  async function rotate() {
    await file?.close()
    file = undefined
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const name = 'desktop-' + sessionId + '-' + ++generation + '.jsonl'
    file = await open(join(directory, name), 'ax', 0o600)
    bytes = 0
    try {
      const entries = await readdir(directory, { withFileTypes: true })
      const previous = await Promise.all(entries.filter(entry =>
        entry.isFile() && entry.name !== name && logName.test(entry.name)
      ).map(async entry => {
        const path = join(directory, entry.name)
        const info = await stat(path).catch(() => null)
        return info && { path, modified: info.mtimeMs }
      }))
      const newest = previous.filter(Boolean).sort((a, b) =>
        b.modified - a.modified || b.path.localeCompare(a.path, 'en', { numeric: true })
      )
      await Promise.all(newest.slice(maxFiles - 1).map(entry => unlink(entry.path).catch(() => {})))
    } catch {
      // Retention trouble cannot prevent writing the current file.
    }
  }

  function write(line) {
    const length = Buffer.byteLength(line)
    if (pending >= maxPending || length > maxFileBytes) return Promise.reject(new Error('Diagnostics limit reached'))
    pending++
    const result = tail.then(async () => {
      if (!file || bytes + length > maxFileBytes) await rotate()
      bytes += length
      await file.appendFile(line)
    }).finally(() => { pending-- })
    tail = result.catch(() => {})
    return result
  }
  async function close() {
    await tail
    await file?.close()
    file = undefined
  }
  return { write, close }
}

// Причина словом из общего словаря: сам текст ошибки может содержать имена и пути, поэтому в журнал он не попадает.
const systemCodes = { ENOENT: 'NOT_FOUND', EACCES: 'FORBIDDEN', EPERM: 'FORBIDDEN', EBUSY: 'CONFLICT', EEXIST: 'CONFLICT', ENOSPC: 'STORAGE',
  EIO: 'STORAGE', ETIMEDOUT: 'TIMEOUT', ENOTFOUND: 'NETWORK', ECONNRESET: 'NETWORK', ECONNREFUSED: 'NETWORK' }
// INVALID_INPUT — программа отказала словами на экране (занятое имя, знак в названии): это не поломка.
export const failureCode = error => (error instanceof CommandError || error?.status === 400 ? 'INVALID_INPUT' : undefined) ?? systemCodes[error?.code] ?? systemCodes[error?.cause?.code] ?? (error?.traceId ? 'NETWORK' : 'INTERNAL')

export async function createDesktopDiagnostics(userData) {
  const directory = join(userData, 'diagnostics')
  const sessionId = randomUUID()
  const writer = createDesktopLogWriter(directory, sessionId)
  const lines = []
  const logger = createDiagnosticLogger({ component: 'desktop', deviceId: await installationId(directory),
    sessionId, write: line => {
      lines.push(line)
      if (lines.length > 100) lines.shift()
      return writer.write(line)
    } })
  return { ...logger, close: writer.close, snapshot: () => lines.slice(), clear: () => { lines.length = 0 } }
}
