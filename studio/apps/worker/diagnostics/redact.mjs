import { constants } from 'node:os'
import { copyRequestAttributes } from '../../../packages/observability/request.mjs'
import { renderBooleans, renderEnums, renderNumbers, signedRenderNumbers } from './render-events.mjs'

const concealed = '[скрыто]'
const vocabulary = new Set((
  'error failed failure invalid cannot could unable no not found missing unable to open read write access denied ' +
  'permission operation permitted timed timeout out expired refused reset connection network unexpected end of file ' +
  'input output stream video audio frame fps size duration bitrate time speed progress encoded encoding decoder encoder ' +
  'codec container format muxer demuxer filter buffer data packet timestamp file directory disk space available left ' +
  'signal terminated killed interrupted exit code status process renderer render rendering remotion ffmpeg ffprobe python ' +
  'traceback most recent call last validation unsupported expected received mismatch changed source asset chromium chrome ' +
  'started finished options arguments argument opening reading writing clipping clipping complete completed device busy ' +
  'и по на из не нет ошибка исходник отсутствует ещё скачан изменён склейка выходит за длительность исходника ' +
  'неподдерживаемая версия движка вернул неожиданный размер кадра или частоту длительность превью отличается от ' +
  'монтажной карты требуется расшифровка нужна неподдерживаемый формат ассета должен быть видеофайлом'
).split(/\s+/u))
const errorNames = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'AbortError', 'TimeoutError', 'AggregateError', 'StudioError'])
const systemCodes = new Set(Object.keys(constants.errno))
const errorCodes = /^(?:ERR_(?:INVALID_ARG_(?:TYPE|VALUE)|OUT_OF_RANGE|INVALID_URL|CHILD_PROCESS_STDIO_MAXBUFFER|STREAM_PREMATURE_CLOSE|STREAM_DESTROYED)|UND_ERR_(?:CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|SOCKET|ABORTED|HTTP_STATUS_CODE)|ABORT_ERR|HTTP_ERROR|RENDER_EXIT|RENDER_VALIDATION|RENDER_CANCELLED|RENDER_PROCESS_SIGNAL|LEASE_LOST)$/
const syscalls = /^(?:open|close|read|write|stat|lstat|fstat|realpath|mkdir|rmdir|unlink|rename|spawn|kill|connect|getaddrinfo|listen|send|recv|uv_spawn)$/
const stackLocation = /(?:^|[/\\])((?:run|source-check|engine-release|transport|logger|storage|redact|process-logs|revision)\.mjs):(\d{1,6}):(\d{1,6})\)?$/
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const sensitiveText = /\b(?:authorization|cookie|set-cookie|bearer|(?:access|refresh|worker|auth|api)[ _-]?(?:token|key)|client[ _-]?secret|password|passwd|credentials?|token|secret|signature|supabase[ _-]?(?:anon|service)|x-amz-[a-z-]+|x-goog-[a-z-]+)\b|(?:^|\W)\.env\b|-----BEGIN /i
const allowedWords = {
  ...renderEnums,
  operation: new Set(['claim', 'heartbeat', 'source-report', 'upload', 'complete', 'fail', 'storage.put', 'drive.oauth', 'drive.start', 'drive.put']),
  stage: new Set(['preparing', 'rendering', 'uploading', 'source-check']),
  profile: new Set(['preview', 'final']),
  target: new Set(['supabase', 'google-drive']),
  stream: new Set(['stdout', 'stderr']),
  process: new Set(['python', 'remotion', 'ffmpeg', 'ffprobe', 'swiftc', 'vision']),
  command: new Set(['python tools/studio_render.py <revision> <media> <workspace> <profile>',
    'ffmpeg <studio cut>', 'ffprobe <image metadata>', 'ffprobe <video metadata>', 'ffmpeg <face detection frame>', 'swiftc <face detector>',
    'faces <frames>', 'python tools/render_cut.py <cut> --out <output>', 'remotion render <composition> <output>']),
  result: new Set(['job', 'source-check', 'empty', 'ready', 'waiting', 'changed', 'unavailable', 'valid', 'cancelled']),
  reason: new Set(['signal', 'fatal', 'normal', 'queue_limit', 'write_failed', 'line_limit', 'output_limit', 'lease_rejected', 'heartbeat_timeout', 'invalid_job', 'media_root', 'resolve_source', 'media_boundary', 'stat_before', 'stat_after', 'not_file', 'size_smaller', 'size_larger', 'read_hash', 'changed_during_read', 'hash_mismatch']),
  source_step: new Set(['root_realpath', 'root_stat', 'source_realpath', 'source_stat_before', 'source_read',
    'source_stat_after', 'source_hash', 'source_report', 'source_heartbeat']),
  source_reason: new Set([
    'MEDIA_ROOT_MISSING', 'MEDIA_ROOT_INACCESSIBLE', 'MEDIA_ROOT_NOT_DIRECTORY', 'SOURCE_NOT_FOUND',
    'SOURCE_ACCESS_DENIED', 'SOURCE_NOT_REGULAR_FILE', 'SOURCE_OUTSIDE_MEDIA_ROOT', 'SOURCE_PATH_FAILED',
    'SOURCE_STAT_FAILED', 'SOURCE_SIZE_INCOMPLETE', 'SOURCE_SIZE_MISMATCH', 'SOURCE_READ_INCOMPLETE',
    'SOURCE_READ_FAILED', 'SOURCE_READ_TIMEOUT', 'SOURCE_CHANGED_DURING_READ', 'SOURCE_HASH_MISMATCH',
    'SOURCE_CHECK_ABORTED', 'SOURCE_LEASE_LOST', 'SOURCE_CHECK_READY'
  ]),
  outcome: new Set(['started', 'ok', 'failed', 'aborted']),
  comparison: new Set(['smaller', 'equal', 'larger']),
  signal: new Set(['SIGINT', 'SIGTERM', 'SIGKILL', 'SIGHUP', 'SIGPIPE', 'SIGABRT', 'SIGSEGV'])
}
const numberFields = new Set([
  ...renderNumbers,
  'count', 'http_status', 'timeout_ms', 'retry_delay_ms', 'consecutive_failures',
  'exit_code', 'process_index', 'bytes', 'expected_bytes', 'actual_bytes', 'read_bytes', 'dropped', 'queue_dropped', 'write_dropped', 'oversized_lines', 'duration_ms'
])
const boolFields = new Set([
  'retryable', 'timed_out', 'drive_configured', 'truncated', 'root_configured', 'root_is_directory', 'inside_media_root',
  'is_regular_file', 'read_incomplete', 'read_aborted', 'hash_matches', 'size_changed', 'mtime_changed', 'file_id_changed'
])
const idFields = ['device_id', 'trace_id', 'project_id', 'revision_id', 'job_id', 'attempt_id', 'source_id']
for (const field of renderBooleans) boolFields.add(field)
idFields.push('asset_id')

export function createRedactor(secrets = []) {
  const known = [...new Set(secrets.filter(value => typeof value === 'string' && value.length > 0))]
    .sort((a, b) => b.length - a.length)
  const containsKnown = value => known.some(secret => value.includes(secret))

  // Only known technical vocabulary is emitted from untrusted free text. Paths,
  // arguments, payloads and arbitrary prose never become log fields.
  function text(value) {
    if (typeof value !== 'string' || value.length === 0) return ''
    if (value.length > 8192) return concealed
    let safe = value.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    if (sensitiveText.test(safe)) return concealed
    for (const secret of known) safe = safe.replaceAll(secret, ' █ ')
    safe = safe
      .replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s"'<>]+/gi, ' █ ')
      .replace(/(?:^|[\s("'=])(?:[a-z]:[\\/]|\.{0,2}[\\/]|~[\\/])[^\s"'<>]+/gi, ' █ ')
    const chunks = safe.match(/[\p{L}\p{N}_.@%+~=?#&/\\:-]+|█/gu) ?? []
    const result = []
    for (const chunk of chunks) {
      const word = chunk.replace(/:$/, '')
      const progress = /^(?:frame|fps|size|time|bitrate|speed)=[0-9:.]{1,14}(?:x|ms|kB|MiB)?$/i.test(word)
      const next = vocabulary.has(word.toLowerCase()) || progress ? word : concealed
      if (next !== concealed || result.at(-1) !== concealed) result.push(next)
    }
    return (result.join(' ').slice(0, 480) || concealed)
  }

  function code(value) {
    if (typeof value === 'number' && Number.isSafeInteger(value)) return value
    if (typeof value !== 'string' || containsKnown(value)) return undefined
    // Node не знает имён части ошибок macOS (например, EDEADLK) и пишет вместо кода «Unknown system error -11».
    const number = /^Unknown system error -(\d{1,4})$/.exec(value)?.[1]
    if (number) return Object.keys(constants.errno).find(name => constants.errno[name] === Number(number)) ?? -Number(number)
    return systemCodes.has(value) || errorCodes.test(value) ? value : undefined
  }

  function error(value, retryable, depth = 0) {
    if (value == null) return null
    if (typeof value !== 'object') return { name: 'Error', message: text(value) || concealed }
    const frames = typeof value.stack === 'string' ? value.stack.slice(0, 8192).split('\n').slice(1, 13)
      .map(frame => stackLocation.exec(frame.trim()))
      .filter(Boolean)
      .map(([, file, line, column]) => 'at ' + file + ':' + line + ':' + column) : []
    const result = {
      name: errorNames.has(value.name) ? value.name : 'Error',
      code: code(value.code),
      message: text(value.message) || concealed,
      syscall: typeof value.syscall === 'string' && syscalls.test(value.syscall) ? value.syscall : undefined,
      retryable: typeof retryable === 'boolean' ? retryable : typeof value.retryable === 'boolean' ? value.retryable : undefined,
      stack: frames.length ? frames.join('\n') : undefined
    }
    if (depth < 2 && value.cause != null) result.cause = error(value.cause, undefined, depth + 1)
    return result
  }

  function attributes(input = {}) {
    const result = {}
    for (const key of [...numberFields, ...boolFields, ...Object.keys(allowedWords), 'line']) {
      const value = input?.[key]
      if (typeof value === 'boolean' && boolFields.has(key)) result[key] = value
      if (Number.isSafeInteger(value) && (value >= 0 || key === 'exit_code' || signedRenderNumbers.has(key)) && numberFields.has(key)) result[key] = value
      if (typeof value === 'string' && allowedWords[key]?.has(value)) result[key] = value
      if (key === 'line' && typeof value === 'string') result.line = text(value)
    }
    for (const key of ['expected_sha256', 'actual_sha256']) {
      const value = input?.[key]
      if (typeof value === 'string' && /^[\da-f]{64}$/i.test(value) && !containsKnown(value)) result[key] = value
    }
    copyRequestAttributes(input ?? {}, result)
    return result
  }

  function context(input = {}) {
    const result = {}
    for (const key of idFields) {
      const value = input?.[key]
      if (typeof value === 'string' && (uuid.test(value) || (key === 'trace_id' && /^[\da-f]{32}$/i.test(value))) && !containsKnown(value)) result[key] = value
    }
    const release = input?.engine_release
    if (typeof release === 'string' && /^[\da-f]{40}$/i.test(release) && !containsKnown(release)) result.engine_release = release
    return result
  }

  return { text, error, attributes, context }
}
