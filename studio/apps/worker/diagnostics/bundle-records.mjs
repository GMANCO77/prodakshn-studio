import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { join } from 'node:path'

const workerLogName = /^worker-\d{4}-\d{2}-\d{2}-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-\d{8}\.jsonl$/
const maxFiles = 1024
const maxEntries = 8192
const maxLine = 16 * 1024
const maxRows = 100_000
const maxReadBytes = 200 * 1024 * 1024
const decode = new TextDecoder('utf-8', { fatal: true })
const levels = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR']
const processes = ['ffmpeg', 'python', 'remotion']
const sourceEvents = new Set((
  'source.check.stage source.check.resolved source.check.lease_lost source.read.started source.read.progress ' +
  'source.read.completed source.read.failed source.hash.compared source.report.started source.report.completed source.report.failed'
).split(' '))
// Allow a bounded set of technical labels from IL-02/IL-04 JSONL v1. The
// producer modules are intentionally outside the IL-06 base.
const renderStages = new Set((
  'engine revision assets.verify asset media.probe media timeline cut cut.ffmpeg cut.output captions inserts insert ' +
  'vision vision.compile audio props remotion output.probe output result.write result result.read telemetry'
).split(' '))
const renderActions = new Set((
  'started completed failed loaded verified probed calculated invalid segment prepared detail skipped fallback progress ' +
  'validation_started validation_failed validated written read dropped'
).split(' '))
const sourceSteps = new Set((
  'root_realpath root_stat source_realpath source_stat_before source_read source_stat_after source_hash source_report source_heartbeat'
).split(' '))
const sourceReasons = new Set((
  'MEDIA_ROOT_MISSING MEDIA_ROOT_INACCESSIBLE MEDIA_ROOT_NOT_DIRECTORY SOURCE_NOT_FOUND SOURCE_ACCESS_DENIED ' +
  'SOURCE_NOT_REGULAR_FILE SOURCE_OUTSIDE_MEDIA_ROOT SOURCE_PATH_FAILED SOURCE_STAT_FAILED SOURCE_SIZE_INCOMPLETE ' +
  'SOURCE_SIZE_MISMATCH SOURCE_READ_INCOMPLETE SOURCE_READ_FAILED SOURCE_READ_TIMEOUT SOURCE_CHANGED_DURING_READ ' +
  'SOURCE_HASH_MISMATCH SOURCE_CHECK_ABORTED SOURCE_LEASE_LOST SOURCE_CHECK_READY'
).split(' '))
const processOutcomes = new Set((
  'succeeded timed_out signalled exit_nonzero io_failed invalid_result executable_missing spawn_failed cancelled'
).split(' '))
const renderReasons = new Set((
  'media_root_inaccessible asset_unavailable asset_outside_root asset_not_regular asset_size_mismatch asset_hash_mismatch ' +
  'asset_missing source_type_invalid invalid_segment segment_outside_source vision_platform_unsupported vision_compile_failed ' +
  'vision_not_needed vision_probe_failed vision_frame_failed vision_detection_failed vision_no_faces output_missing ' +
  'output_unreadable output_probe_failed output_geometry_mismatch output_duration_mismatch result_missing result_unreadable ' +
  'result_invalid_json transcript_invalid transcript_unreadable'
).split(' '))
const technicalNumbers = (
  'actual_bytes read_bytes frame_count rendered_frames processed_frame_count segment_count segment_index width height ' +
  'expected_width expected_height expected_fps frame_rate_num frame_rate_den media_duration_ms expected_duration_ms ' +
  'requested_duration_ms calculated_duration_ms duration_delta_ms duration_delta_us duration_tolerance_ms ' +
  'start_us end_us start_frame end_frame emitter_pid audio_rate audio_channels concurrency crf caption_count insert_count'
).split(' ')
const signedMeasurements = new Set(['duration_delta_ms', 'duration_delta_us'])
const additionalRenderCodes = new Set(['RENDER_CANCELLED', 'RENDER_PROCESS_SIGNAL'])
const technicalFlags = (
  'root_configured root_is_directory inside_media_root is_regular_file read_incomplete read_aborted hash_matches size_changed ' +
  'mtime_changed file_id_changed has_audio vision_available faces_detected'
).split(' ')
const technicalEnums = {
  source_step: sourceSteps, source_reason: sourceReasons, process_outcome: processOutcomes, technical_reason: renderReasons,
  outcome: new Set(['started', 'ok', 'failed', 'aborted']), comparison: new Set(['smaller', 'equal', 'larger']),
  browser_mode: new Set(['configured_executable', 'remotion_managed']),
  duration_source: new Set(['container']),
  video_codec: new Set(['libx264', 'h264']),
  audio_codec: new Set(['aac']),
  pixel_format: new Set(['yuv420p']),
  encoder_preset: new Set(['medium']),
  render_outcome: new Set(['verified', 'fallback'])
}

export const hasSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/i.test(value)
export const hasUuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)

export function checkAbort(signal) {
  if (signal?.aborted) throw new DOMException('Diagnostic export cancelled', 'AbortError')
}

export function utcMilliseconds(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return NaN
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return NaN
  return new Date(time).toISOString() === value.replace(/(\d{2}:\d{2}:\d{2})Z$/, '$1.000Z') ? time : NaN
}

function category(event) {
  if (event.startsWith('source.')) return 'source-checks'
  if (event.startsWith('render.')) return 'render-events'
  return 'worker'
}

function extensionEvent(name) {
  if (sourceEvents.has(name)) return true
  const dot = name.lastIndexOf('.')
  return name.startsWith('render.') && renderStages.has(name.slice(7, dot)) && renderActions.has(name.slice(dot + 1))
}

function sanitizeAttributes(raw, redact) {
  const clean = redact.attributes(raw)
  if (raw === null || typeof raw !== 'object') return clean
  for (const [field, values] of Object.entries(technicalEnums)) if (values.has(raw[field])) clean[field] = raw[field]
  for (const field of technicalNumbers) {
    if (Number.isSafeInteger(raw[field]) && (raw[field] >= 0 || signedMeasurements.has(field))) clean[field] = raw[field]
  }
  for (const field of technicalFlags) if (typeof raw[field] === 'boolean') clean[field] = raw[field]
  for (const field of ['expected_sha256', 'actual_sha256']) {
    if (typeof raw[field] === 'string' && /^[0-9a-f]{64}$/i.test(raw[field]) && !redact.hasSecret(raw[field])) {
      clean[field] = raw[field]
    }
  }
  return clean
}

export function projectRecord(raw, redact, baseEventName) {
  if (raw?.schema_version !== 1 || raw.component !== 'worker' || !hasUuid(raw.event_id) || !hasUuid(raw.session_id) ||
      !Number.isSafeInteger(raw.sequence) || raw.sequence < 1 || !levels.includes(raw.level) ||
      typeof raw.event !== 'string' || raw.event.length > 80) return null
  const time = utcMilliseconds(raw.timestamp)
  if (!Number.isFinite(time)) return null
  if (!(baseEventName(raw.event) || extensionEvent(raw.event))) return { unsupported: true }
  if (!redact.context({ job_id: raw.event_id }).job_id || !redact.context({ attempt_id: raw.session_id }).attempt_id) return null
  const context = redact.context(raw)
  const assetId = raw.event.startsWith('render.') ? redact.context({ source_id: raw.asset_id }).source_id : undefined
  const attributes = sanitizeAttributes(raw.attributes, redact)
  const error = redact.error(raw.error)
  if (error?.stack) delete error.stack
  if (error && raw.event.startsWith('render.') && additionalRenderCodes.has(raw.error?.code) && !redact.hasSecret(raw.error.code)) {
    error.code = raw.error.code
  }
  const record = {
    schema_version: 1, event_id: raw.event_id, timestamp: raw.timestamp, component: 'worker',
    level: raw.level, event: raw.event, session_id: raw.session_id, sequence: raw.sequence, ...context, asset_id: assetId,
    duration_ms: Number.isSafeInteger(raw.duration_ms) && raw.duration_ms >= 0 ? raw.duration_ms : undefined,
    error, attributes
  }
  const group = category(record.event)
  const output = raw.event === 'render.process.output' && processes.includes(attributes.process) &&
    attributes.stream && attributes.line ? attributes.process : null
  return { record, time, group, output, line: JSON.stringify(record) + '\n' }
}

export function correlations(record) {
  return ['attempt_id', 'job_id', 'source_id'].filter(field => record[field])
    .map(field => field + ':' + record[field].toLowerCase())
}

export const codeOf = ({ error, attributes }) => error?.code ?? attributes.source_reason ??
  attributes.technical_reason ?? attributes.process_outcome

export function timeOrder(a, b) {
  const sa = a.record.session_id.toLowerCase()
  const sb = b.record.session_id.toLowerCase()
  return a.time - b.time || compare(sa, sb) || a.record.sequence - b.record.sequence ||
    compare(a.record.event_id.toLowerCase(), b.record.event_id.toLowerCase())
}

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

export async function inspectDirectory(path) {
  // Reject symlinks in any path element and directories writable by other users.
  const info = await lstat(path)
  if (!info.isDirectory() || await realpath(path) !== path || (info.mode & 0o022) !== 0 ||
      (process.getuid && info.uid !== process.getuid())) {
    throw Object.assign(new Error('Unapproved diagnostic directory'), { code: 'UNSAFE_DIRECTORY' })
  }
  return info
}

export async function assertDirectory(path, expected) {
  const current = await inspectDirectory(path)
  if (current.dev !== expected.dev || current.ino !== expected.ino) {
    throw Object.assign(new Error('Diagnostic directory changed'), { code: 'DIRECTORY_CHANGED' })
  }
}

function sameFile(file, initial) {
  return file.isFile() && file.nlink === 1 && (!process.getuid || file.uid === process.getuid()) &&
    file.dev === initial.dev && file.ino === initial.ino
}

async function inventory(root, stats, signal) {
  const info = await inspectDirectory(root)
  const files = []
  let examined = 0
  for await (const entry of await opendir(root)) {
    checkAbort(signal)
    if (++examined > maxEntries) {
      stats.inventory_limited = true
      break
    }
    if (!workerLogName.test(entry.name)) continue
    if (!entry.isFile()) {
      stats.skipped_files++
      continue
    }
    files.push(entry.name)
  }
  files.sort().reverse()
  if (files.length > maxFiles) {
    stats.skipped_files += files.length - maxFiles
    stats.inventory_limited = true
    files.length = maxFiles
  }
  return { files, info }
}

async function scanFile(root, name, directory, stats, signal, consume) {
  await assertDirectory(root, directory)
  const path = join(root, name)
  const initial = await lstat(path)
  if (!sameFile(initial, initial)) throw new Error('Unapproved log file')
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const current = await file.stat()
    if (!sameFile(current, initial)) throw new Error('Log changed before opening')
    const stop = Math.min(current.size, maxReadBytes - stats.scanned_bytes)
    const chunk = Buffer.allocUnsafe(64 * 1024)
    const line = Buffer.allocUnsafe(maxLine)
    let size = 0
    let oversized = false
    let offset = 0
    stats.read_files++
    while (offset < stop && stats.lines < maxRows) {
      checkAbort(signal)
      const { bytesRead } = await file.read(chunk, 0, Math.min(chunk.length, stop - offset), offset)
      if (bytesRead === 0) break
      offset += bytesRead
      stats.scanned_bytes += bytesRead
      for (let start = 0; start < bytesRead && stats.lines < maxRows;) {
        const next = chunk.indexOf(10, start)
        const end = next < 0 || next >= bytesRead ? bytesRead : next
        const part = end - start
        if (size + part > maxLine) oversized = true
        if (!oversized) {
          chunk.copy(line, size, start, end)
          size += part
        }
        if (end < bytesRead) {
          stats.lines++
          if (oversized) stats.oversized_lines++
          else consume(line.subarray(0, size))
          size = 0
          oversized = false
        }
        start = end + 1
      }
    }
    if (offset < stop) {
      if (stats.lines < maxRows) stats.changed_files++
      else stats.scan_limited = true
    }
    if (current.size > stop || stats.lines >= maxRows) stats.scan_limited = true
    if (size || oversized) stats.incomplete_final_lines++
  } finally {
    await file.close()
  }
}

export async function collectRecords({ root, scope, redact, baseEventName, candidates, signal }) {
  const stats = {
    read_files: 0, skipped_files: 0, changed_files: 0, malformed_lines: 0, oversized_lines: 0,
    incomplete_final_lines: 0, unsupported_events: 0, duplicates: 0, lines: 0, scanned_bytes: 0,
    inventory_limited: false, scan_limited: false, clock_disagreement: false
  }
  const seen = new Set()
  const sessions = new Map()
  const groupCounts = { worker: 0, 'source-checks': 0, 'render-events': 0 }
  const outputCounts = { ffmpeg: 0, python: 0, remotion: 0 }
  const counts = Object.fromEntries(levels.map(level => [level, 0]))
  const errors = []
  const from = Date.parse(scope.from)
  const to = Date.parse(scope.to)

  function consume(bytes) {
    let entry
    try {
      entry = projectRecord(JSON.parse(decode.decode(bytes)), redact, baseEventName)
    } catch {
      stats.malformed_lines++
      return
    }
    if (!entry) {
      stats.malformed_lines++
      return
    }
    if (entry.unsupported) {
      stats.unsupported_events++
      return
    }
    const { record, time, group, output } = entry
    if (time < from || time > to || scope.project_id && scope.project_id !== record.project_id?.toLowerCase() ||
        scope.job_id && scope.job_id !== record.job_id?.toLowerCase() ||
        scope.attempt_id && scope.attempt_id !== record.attempt_id?.toLowerCase()) return
    const id = record.event_id.toLowerCase()
    if (seen.has(id)) {
      stats.duplicates++
      return
    }
    seen.add(id)
    const sessionId = record.session_id.toLowerCase()
    const previous = sessions.get(sessionId)
    if (previous && ((record.sequence > previous.sequence && time < previous.time) ||
                    (record.sequence < previous.sequence && time > previous.time))) stats.clock_disagreement = true
    if (!previous || record.sequence > previous.sequence) sessions.set(sessionId, { sequence: record.sequence, time })
    counts[record.level]++
    groupCounts[group]++
    if (output) outputCounts[output]++
    candidates(entry)
  }

  let source = 'available'
  try {
    const { files, info } = await inventory(root, stats, signal)
    if (!files.length) source = 'no_logs'
    for (let index = 0; index < files.length; index++) {
      if (stats.scanned_bytes >= maxReadBytes || stats.lines >= maxRows) {
        stats.skipped_files += files.length - index
        stats.scan_limited = true
        break
      }
      checkAbort(signal)
      try {
        await scanFile(root, files[index], info, stats, signal, consume)
      } catch {
        checkAbort(signal)
        stats.skipped_files++
      }
    }
    if (files.length && stats.read_files === 0) source = 'unreadable_logs'
  } catch (error) {
    checkAbort(signal)
    source = error?.code === 'ENOENT' ? 'missing_directory'
      : error?.code === 'UNSAFE_DIRECTORY' ? 'unsafe_directory' : 'directory_unavailable'
  }
  if (!['available', 'no_logs', 'missing_directory'].includes(source)) errors.push({ source: 'worker-jsonl', code: source })
  if (stats.skipped_files) errors.push({ source: 'worker-jsonl', code: 'log_files_skipped', count: stats.skipped_files })
  checkAbort(signal)
  return { source, stats, groupCounts, outputCounts, counts, errors }
}
