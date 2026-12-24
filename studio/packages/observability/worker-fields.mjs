const sourceSteps = new Set([
  'root_realpath', 'root_stat', 'source_realpath', 'source_stat_before', 'source_read', 'source_stat_after',
  'source_hash', 'source_report', 'source_heartbeat'
])
const sourceReasons = new Set([
  'MEDIA_ROOT_MISSING', 'MEDIA_ROOT_INACCESSIBLE', 'MEDIA_ROOT_NOT_DIRECTORY', 'SOURCE_NOT_FOUND',
  'SOURCE_ACCESS_DENIED', 'SOURCE_NOT_REGULAR_FILE', 'SOURCE_OUTSIDE_MEDIA_ROOT', 'SOURCE_PATH_FAILED',
  'SOURCE_STAT_FAILED', 'SOURCE_SIZE_INCOMPLETE', 'SOURCE_SIZE_MISMATCH', 'SOURCE_READ_INCOMPLETE',
  'SOURCE_READ_FAILED', 'SOURCE_READ_TIMEOUT', 'SOURCE_CHANGED_DURING_READ', 'SOURCE_HASH_MISMATCH',
  'SOURCE_CHECK_ABORTED', 'SOURCE_LEASE_LOST', 'SOURCE_CHECK_READY'
])
const words = {
  operation: new Set(['claim', 'heartbeat', 'source-report', 'upload', 'complete', 'fail', 'storage.put', 'drive.oauth', 'drive.start', 'drive.put', 'drive.folder']),
  source_step: sourceSteps,
  source_reason: sourceReasons,
  result: new Set(['ready', 'waiting', 'changed', 'unavailable', 'cancelled']),
  outcome: new Set(['started', 'ok', 'failed', 'aborted']),
  duration_source: new Set(['video_stream', 'container']),
  process_outcome: new Set(['succeeded', 'timed_out', 'signalled', 'exit_nonzero', 'io_failed', 'invalid_result',
    'executable_missing', 'spawn_failed', 'cancelled'])
}
const counts = [
  'actual_bytes', 'expected_bytes', 'read_bytes', 'process_index', 'emitter_pid', 'frame_count', 'rendered_frames',
  'segment_count', 'media_duration_ms', 'expected_duration_ms', 'requested_duration_ms', 'calculated_duration_ms',
  'duration_tolerance_ms'
]
const signed = ['exit_code', 'duration_delta_ms', 'duration_delta_us']
const flags = ['hash_matches', 'size_changed', 'mtime_changed', 'file_id_changed', 'read_incomplete']
const errorCodes = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EIO', 'EAGAIN', 'ETIMEDOUT',
  'RENDER_CANCELLED', 'RENDER_PROCESS_SIGNAL'])

export function workerErrorCode(code) {
  return errorCodes.has(code)
}

export function workerAttributes(input) {
  const output = {}
  for (const [key, values] of Object.entries(words)) if (values.has(input[key])) output[key] = input[key]
  for (const key of counts) if (Number.isSafeInteger(input[key]) && input[key] >= 0) output[key] = input[key]
  for (const key of signed) if (Number.isSafeInteger(input[key])) output[key] = input[key]
  for (const key of flags) if (typeof input[key] === 'boolean') output[key] = input[key]
  return output
}
