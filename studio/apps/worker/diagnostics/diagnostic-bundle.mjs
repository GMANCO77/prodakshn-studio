import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { publishBundle, selectBundle } from './bundle-archive.mjs'
import { checkAbort, collectRecords, correlations, hasSha, hasUuid, inspectDirectory, utcMilliseconds } from './bundle-records.mjs'
import { diagnosticsConfig, isDiagnosticEventName } from './logger.mjs'
import { createRedactor } from './redact.mjs'
import { collectSystemHealth } from './system-health.mjs'

const MiB = 1024 * 1024
const defaultMaxBytes = 25 * MiB
const minimumBytes = 8 * 1024
const maximumBytes = 64 * MiB
const maxCandidatesPerTier = 12_000
const candidateBytesPerTier = 8 * MiB
const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const defaultOutputRoot = join(homedir(), 'Library', 'Logs', 'ProdakshnStudio', 'diagnostic-bundles')
const zipName = /^[a-z0-9][a-z0-9._-]{0,112}\.zip$/i
const scopeFields = { projectId: 'project_id', jobId: 'job_id', attemptId: 'attempt_id' }

function normalizeDirectory(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) {
    throw new TypeError('Expected an absolute approved diagnostic directory')
  }
  return resolve(path)
}

function outputFile(directory, input) {
  if (typeof input !== 'string') throw new TypeError('Output must name a ZIP file')
  const name = basename(input)
  const target = join(directory, name)
  if (!zipName.test(name) || input !== name && input !== target) {
    throw new TypeError('Output must be a ZIP directly inside the approved export directory')
  }
  return target
}

async function assertAbsent(target) {
  try {
    await lstat(target)
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  throw Object.assign(new Error('Diagnostic ZIP already exists'), { code: 'EEXIST' })
}

function period(input, now, redact) {
  const end = input.to === undefined ? now.getTime() : utcMilliseconds(input.to)
  const start = input.from === undefined ? end - 24 * 60 * 60_000 : utcMilliseconds(input.from)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) throw new RangeError('Expected an ordered UTC time range')
  const scope = { from: new Date(start).toISOString(), to: new Date(end).toISOString() }
  for (const [option, field] of Object.entries(scopeFields)) {
    const id = input[option]
    if (id === undefined) continue
    if (!hasUuid(id) || !redact.context({ [field]: id })[field]) throw new TypeError('Invalid scope identifier')
    scope[field] = id.toLowerCase()
  }
  return scope
}

function candidateTier({ record, output, correlations: ids }) {
  if (record.level === 'ERROR') return 'error'
  if (record.level === 'WARN') return 'warn'
  if (output) return 'process'
  if (!ids.length) return 'unscoped'
  return record.level === 'INFO' ? 'scoped-milestones' : 'scoped-detail'
}

function retainCandidates(maxBytes) {
  const tierLimit = Math.min(maxBytes, candidateBytesPerTier)
  const tiers = new Map()
  let limited = false
  return {
    add(entry) {
      entry.correlations = correlations(entry.record)
      const tier = candidateTier(entry)
      if (!tiers.has(tier)) tiers.set(tier, { bytes: 0, entries: [] })
      const bucket = tiers.get(tier)
      const bytes = Buffer.byteLength(entry.line)
      if (bucket.entries.length >= maxCandidatesPerTier || bucket.bytes + bytes > tierLimit) {
        limited = true
        return
      }
      bucket.entries.push(entry)
      bucket.bytes += bytes
    },
    values() { return [...tiers.values()].flatMap(bucket => bucket.entries) },
    get limited() { return limited }
  }
}

const healthKeys = new Set((
  'schema_version collected_at component collection_status duration_ms system cpu memory disk process dependencies repository ' +
  'directories media checks warnings collection_errors platform architecture kernel_version kernel_source macos_version uptime_seconds ' +
  'model logical_cpus available_parallelism load_average total_bytes free_bytes_reported pressure pressure_source ' +
  'repository temporary logs media status available_bytes scope pid state started_at_estimate rss_bytes heap_used_bytes heap_total_bytes ' +
  'node python ffmpeg ffprobe git browser remotion vision version installed source helper_executable source_present runtime_verified ' +
  'compiler_available compiler_version commit engine_release branch_kind significant_changes staged_changes working_tree_metadata_differs ' +
  'untracked_files_present incomplete python_environment editor configured metadata_readable writable_by_access id reason system_code'
).split(' '))

// IL-05 is the only source of this snapshot. Restrict its exported fields as
// well so later additions such as a path or a branch name do not enter a ZIP.
function approvedHealth(value, secrets) {
  if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return value
  if (typeof value === 'string') return /^[a-z0-9_ @().:+-]{1,100}$/i.test(value) &&
    !secrets.some(secret => secret.length >= 4 && value.includes(secret)) ? value : undefined
  if (Array.isArray(value)) return value.slice(0, 64).map(item => approvedHealth(item, secrets)).filter(item => item !== undefined)
  if (typeof value !== 'object') return undefined
  return Object.fromEntries(Object.entries(value).filter(([key]) => healthKeys.has(key))
    .map(([key, item]) => [key, approvedHealth(item, secrets)]).filter(([, item]) => item !== undefined))
}

async function getHealth(collect, options, now, secrets) {
  try {
    const snapshot = approvedHealth(await collect(options), secrets)
    checkAbort(options.signal)
    const collected = utcMilliseconds(snapshot?.collected_at)
    if (snapshot?.schema_version !== 1 || snapshot.component !== 'worker' ||
        !['complete', 'partial', 'deadline'].includes(snapshot.collection_status) ||
        !Number.isFinite(collected) || Math.abs(now().getTime() - collected) > 60_000) {
      return { health: null, healthReason: 'snapshot_failed' }
    }
    if (snapshot.repository && !hasSha(snapshot.repository.engine_release)) snapshot.repository.engine_release = null
    if (snapshot.repository && !hasSha(snapshot.repository.commit)) snapshot.repository.commit = null
    return { health: snapshot, healthReason: null }
  } catch {
    checkAbort(options.signal)
    return { health: null, healthReason: 'snapshot_failed' }
  }
}

/**
 * Bind owner-approved paths at application startup. Never fill these
 * settings with request parameters. The optional services support fixtures.
 */
export function createDiagnosticBundler({ diagnosticsRoot, outputRoot, secrets = [] }, services = {}) {
  const root = normalizeDirectory(diagnosticsRoot)
  const output = normalizeDirectory(outputRoot)
  const known = secrets.filter(value => typeof value === 'string' && value.length)
  const redact = { ...createRedactor(known), hasSecret: value => known.some(secret => value.includes(secret)) }
  const clock = services.now ?? (() => new Date())
  const collect = services.collectHealth ?? collectSystemHealth

  return async function bundle(input = {}) {
    const { outputPath, includeSystemHealth = false, maxBytes = defaultMaxBytes, signal } = input
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError('Expected an AbortSignal')
    checkAbort(signal)
    if (typeof includeSystemHealth !== 'boolean') throw new TypeError('Expected a system health selection')
    if (!Number.isSafeInteger(maxBytes) || maxBytes < minimumBytes || maxBytes > maximumBytes) {
      throw new RangeError('maxBytes must be between 8192 and 67108864')
    }
    const target = outputFile(output, outputPath)
    const scope = period(input, clock(), redact)
    const outputInfo = await inspectDirectory(output)
    await assertAbsent(target)

    const pool = retainCandidates(maxBytes)
    const collected = await collectRecords({ root, scope, redact, baseEventName: isDiagnosticEventName, candidates: pool.add, signal })
    const snapshot = includeSystemHealth
      ? await getHealth(collect, { repoRoot, logRoot: root, includeLaunchAgent: false, signal }, clock, known)
      : { health: null, healthReason: 'not_requested' }
    checkAbort(signal)
    const pack = { candidates: pool.values(), collected, scope, createdAt: clock().toISOString(),
      bundleId: randomUUID(), ...snapshot, maxBytes, selectionLimited: pool.limited }
    const publish = report => publishBundle({ outputRoot: output, outputInfo, outputPath: target, bundle: report, maxBytes, signal })
    let report = selectBundle(pack)
    let size
    try {
      size = await publish(report)
    } catch (error) {
      if (error?.code !== 'ZIP_LIMIT') throw error
      report = selectBundle({ ...pack, conservative: true })
      size = await publish(report)
    }
    return { outputPath: target, sizeBytes: size, manifest: report.manifest }
  }
}

export function createDiagnosticBundle(options) {
  const config = diagnosticsConfig(process.env)
  return createDiagnosticBundler({ diagnosticsRoot: config.directory, outputRoot: defaultOutputRoot, secrets: config.secrets })(options)
}
