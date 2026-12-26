import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRedactor } from './redact.mjs'
import { JsonlStorage } from './storage.mjs'
import { renderEventLevels } from './render-events.mjs'

const MiB = 1024 * 1024
const levels = Object.freeze({ TRACE: 0, DEBUG: 1, INFO: 2, WARN: 3, ERROR: 4 })
const eventNames = new Set((
  'worker.started worker.configuration.checked worker.ready worker.shutdown.started worker.shutdown.completed worker.unhandled_error ' +
  'diagnostics.events_dropped job.claim.started job.claim.completed job.claim.failed job.claim.empty job.accepted job.rejected ' +
  'job.lease.lost job.completed job.failed job.aborted heartbeat.failed heartbeat.recovered heartbeat.lease_rejected heartbeat.aborted ' +
  'render.preparing render.process.started render.process.exited render.process.failed render.process.output render.process.output_truncated ' +
  'render.completed render.validation.failed artifact.upload.started artifact.upload.completed artifact.upload.failed artifact.upload.retrying ' +
  'artifact.report.completed artifact.report.failed workspace.created workspace.cleanup.started workspace.cleanup.completed workspace.cleanup.failed ' +
  'previews.cleanup.completed previews.cleanup.failed api.request.completed api.request.failed source.check.started source.check.observed source.check.resolved source.check.stage ' +
  'source.check.completed source.check.failed source.check.aborted source.check.lease_lost source.read.started source.read.progress ' +
  'source.read.completed source.read.failed source.hash.compared source.report.started source.report.completed source.report.failed ' +
  'source.speech.completed source.speech.failed'
).trim().split(/\s+/))
for (const event of Object.keys(renderEventLevels)) eventNames.add(event)

const defaults = {
  maxFileBytes: 10 * MiB,
  maxTotalBytes: 200 * MiB,
  retentionDays: 30,
  queueCapacity: 256
}

function integerOr(value, fallback, min, max) {
  if (!/^\d+$/.test(value ?? '')) return fallback
  const number = Number(value)
  return number >= min && number <= max ? number : fallback
}

export function diagnosticsConfig(env) {
  return {
    directory: env.STUDIO_WORKER_LOG_DIR || (process.platform === 'win32'
      ? join(homedir(), '.prodakshn-studio', 'logs') : join(homedir(), 'Library', 'Logs', 'ProdakshnStudio', 'worker')),
    level: env.STUDIO_WORKER_LOG_LEVEL?.toUpperCase(),
    maxFileBytes: integerOr(env.STUDIO_WORKER_LOG_MAX_FILE_BYTES, defaults.maxFileBytes, 2048, 100 * MiB),
    maxTotalBytes: integerOr(env.STUDIO_WORKER_LOG_MAX_TOTAL_BYTES, defaults.maxTotalBytes, 2048, 1024 * MiB),
    retentionDays: integerOr(env.STUDIO_WORKER_LOG_RETENTION_DAYS, defaults.retentionDays, 1, 365),
    queueCapacity: integerOr(env.STUDIO_WORKER_LOG_QUEUE_CAPACITY, defaults.queueCapacity, 1, 4096),
    secrets: Object.entries(env).filter(([key]) => /(?:TOKEN|SECRET|PASSWORD|COOKIE|AUTHORIZATION|(?:API|ANON|ACCESS|SERVICE_ROLE|PRIVATE)_?KEY)/i.test(key))
      .map(([, value]) => value)
  }
}

export function isDiagnosticEventName(name) {
  return eventNames.has(name)
}

export function elapsed(start) {
  return Math.max(0, Math.round(performance.now() - start))
}

class Diagnostics {
  constructor({
    directory, level = 'DEBUG', maxFileBytes = defaults.maxFileBytes, maxTotalBytes = defaults.maxTotalBytes,
    retentionDays = defaults.retentionDays, queueCapacity = defaults.queueCapacity, secrets = [],
    clock = () => new Date(), monotonic = () => performance.now(), onError = () => console.warn('Worker diagnostics: local log unavailable.')
  }) {
    this.sessionId = randomUUID()
    this.storage = new JsonlStorage(directory, this.sessionId, { maxFileBytes, maxTotalBytes, retentionDays })
    this.minimum = Object.hasOwn(levels, level) ? levels[level] : levels.DEBUG
    this.redact = createRedactor(secrets)
    this.clock = clock
    this.monotonic = monotonic
    this.onError = onError
    this.capacity = queueCapacity
    this.queue = []
    this.sequence = 0
    this.queueDropped = 0
    this.writeDropped = 0
    this.retryAt = 0
    this.accepting = true
    this.early = []
    this.scheduleMaintenance()
    this.maintenanceTimer = setInterval(() => this.scheduleMaintenance(), 60 * 60 * 1000).unref()
  }

  enabled(level) {
    return this.accepting && Object.hasOwn(levels, level) && levels[level] >= this.minimum
  }

  // Каждая принятая запись уходит и слушателю; то, что было до него, он получает сразу.
  listen(listener) {
    this.listener = listener
    for (const entry of this.early.splice(0)) this.tell(entry)
  }

  tell(entry) {
    if (!this.listener) { if (this.early.length < 50) this.early.push(entry); return }
    try { this.listener(entry) } catch {}
  }

  setEngineRelease(release) {
    this.engine = this.redact.context({ engine_release: release }).engine_release
  }

  record(level, event, { context, durationMs, error, retryable, attributes } = {}) {
    return {
      schema_version: 1,
      event_id: randomUUID(),
      timestamp: this.clock().toISOString(),
      component: 'worker',
      level,
      event,
      session_id: this.sessionId,
      sequence: ++this.sequence,
      engine_release: this.engine,
      ...this.redact.context(context),
      duration_ms: Number.isFinite(durationMs) && durationMs >= 0 ? Math.round(durationMs) : undefined,
      error: this.redact.error(error, retryable),
      attributes: this.redact.attributes(attributes)
    }
  }

  emit(level, event, details) {
    if (!this.enabled(level) || !isDiagnosticEventName(event)) return
    if (this.monotonic() < this.retryAt) {
      this.writeDropped++
      return
    }
    try {
      if (this.queue.length >= this.capacity) {
        this.queueDropped++
        // Preserve the order of accepted records while reserving space for higher severity.
        const lower = this.queue.findIndex(record => levels[record.level] < levels[level])
        if (lower === -1) return
        this.queue.splice(lower, 1)
      }
      const entry = this.record(level, event, details)
      this.queue.push(entry)
      this.tell(entry)
      this.pump()
    } catch {
      this.queueDropped++
    }
  }

  scheduleMaintenance() {
    this.maintenance = true
    if (this.monotonic() >= this.retryAt) this.pump()
  }

  pump() {
    this.draining ??= Promise.resolve().then(() => this.drain()).finally(() => { this.draining = undefined })
    return this.draining
  }

  serialize(entry) {
    const line = JSON.stringify(entry) + '\n'
    if (Buffer.byteLength(line) <= this.storage.maxFileBytes) return line
    const { line: _, ...attributes } = entry.attributes
    const error = entry.error && { name: entry.error.name, code: entry.error.code, message: '[сокращено]' }
    return JSON.stringify({ ...entry, error, attributes: { ...attributes, truncated: true } }) + '\n'
  }

  async drain() {
    let entry
    try {
      while (this.maintenance || this.queue.length || this.queueDropped || this.writeDropped) {
        entry = undefined
        if (this.maintenance) {
          this.maintenance = false
          await this.storage.maintain(this.clock().toISOString().slice(0, 10))
        }
        if (!this.queue.length && !this.queueDropped && !this.writeDropped) break
        const loss = this.queue.length === 0
        const queueDropped = this.queueDropped
        const writeDropped = this.writeDropped
        entry = loss ? this.record('WARN', 'diagnostics.events_dropped', {
          attributes: { dropped: queueDropped + writeDropped, queue_dropped: queueDropped, write_dropped: writeDropped }
        }) : this.queue.shift()
        await this.storage.write(this.serialize(entry), entry.timestamp.slice(0, 10))
        if (loss) {
          this.queueDropped -= queueDropped
          this.writeDropped -= writeDropped
        }
        this.warned = false
      }
      return true
    } catch {
      this.writeDropped += (entry && entry.event !== 'diagnostics.events_dropped' ? 1 : 0) + this.queue.length
      this.queue.length = 0
      this.retryAt = this.monotonic() + 2000
      if (!this.warned) {
        this.warned = true
        try { this.onError() } catch {}
      }
      return false
    }
  }

  async flush(timeoutMs = 250) {
    return this.withDeadline(this.draining ?? this.pump(), timeoutMs)
  }

  close(timeoutMs = 1500) {
    clearInterval(this.maintenanceTimer)
    this.accepting = false
    this.closing ??= this.withDeadline(this.finish(), timeoutMs)
    return this.closing
  }

  async finish() {
    const flushed = await (this.draining ?? this.pump())
    try {
      await this.storage.close()
      return flushed
    } catch {
      return false
    }
  }

  async withDeadline(work, timeoutMs) {
    let timer
    try {
      return await Promise.race([work, new Promise(resolve => { timer = setTimeout(() => resolve(false), timeoutMs) })])
    } finally {
      clearTimeout(timer)
    }
  }
}

export function createDiagnostics(options) {
  return new Diagnostics(options)
}
