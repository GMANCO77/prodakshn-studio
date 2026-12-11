import { constants } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { MediaProbeError } from './errors.mjs'
import { normalizeProbe } from './normalize.mjs'
import { runFFprobe } from './process.mjs'

export { MediaProbeError } from './errors.mjs'

const defaultTimeoutMs = 15_000
const defaultMaxOutputBytes = 1024 * 1024
const maxTimerMs = 2_147_483_647
const maxBufferBytes = 16 * 1024 * 1024

const entries = [
  'format=format_name,duration,start_time,bit_rate,size',
  'stream=index,codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,start_time,duration,duration_ts,time_base',
  'stream_disposition=default,attached_pic,timed_thumbnails',
  'stream_tags=rotate,DURATION',
  'stream_side_data=side_data_type,rotation'
].join(':')

function localPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) {
    throw new MediaProbeError('MEDIA_INVALID_ARGUMENT')
  }
  const absoluteWindowsDrive = process.platform === 'win32' && /^[a-z]:[\\/]/i.test(value)
  if (/^[\\/]{2}/.test(value) || (!absoluteWindowsDrive && /^[a-z][a-z\d+.-]*:/i.test(value))) {
    throw new MediaProbeError('MEDIA_LOCAL_PATH_REQUIRED')
  }
  return resolve(value)
}

function fileError(error) {
  if (error instanceof MediaProbeError) return error
  const systemCode = error?.code
  let code = 'MEDIA_FILE_UNAVAILABLE'
  if (systemCode === 'ENOENT' || systemCode === 'ENOTDIR') code = 'MEDIA_FILE_NOT_FOUND'
  if (systemCode === 'EACCES' || systemCode === 'EPERM') code = 'MEDIA_ACCESS_DENIED'
  return new MediaProbeError(code, { systemCode })
}

function checkCancelled(signal) {
  if (signal?.aborted) throw new MediaProbeError('FFPROBE_ABORTED')
}

async function inspectFile(path, signal) {
  try {
    const file = localPath(await realpath(path))
    checkCancelled(signal)
    const info = await stat(file)
    checkCancelled(signal)
    if (!info.isFile()) throw new MediaProbeError('MEDIA_NOT_REGULAR_FILE')
    if (info.size === 0) throw new MediaProbeError('MEDIA_EMPTY_FILE')
    await access(file, constants.R_OK)
    return { file, sizeBytes: info.size }
  } catch (error) {
    throw fileError(error)
  }
}

async function inspectWithAbort(path, signal) {
  checkCancelled(signal)
  if (!signal) return inspectFile(path)
  let abort
  const cancellation = new Promise((_, reject) => {
    abort = () => reject(new MediaProbeError('FFPROBE_ABORTED'))
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([inspectFile(path, signal), cancellation])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

export async function probeMedia(filePath, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new MediaProbeError('MEDIA_INVALID_ARGUMENT')
  }
  const { ffprobePath, timeoutMs = defaultTimeoutMs, maxOutputBytes = defaultMaxOutputBytes, signal } = options
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > maxTimerMs ||
      !Number.isInteger(maxOutputBytes) || maxOutputBytes < 1 || maxOutputBytes > maxBufferBytes ||
      (signal !== undefined && !(signal instanceof AbortSignal))) {
    throw new MediaProbeError('MEDIA_INVALID_ARGUMENT')
  }
  const input = localPath(filePath)
  const executable = ffprobePath === undefined ? 'ffprobe' : localPath(ffprobePath)
  const { file, sizeBytes } = await inspectWithAbort(input, signal)
  const json = await runFFprobe(executable, [
    '-v', 'error', '-protocol_whitelist', 'file',
    '-format_whitelist', 'mov,m4v,matroska,webm', '-show_entries', entries, '-of', 'json', '-i', file
  ], { timeoutMs, maxOutputBytes, signal })
  let metadata
  try { metadata = JSON.parse(json) } catch { throw new MediaProbeError('MEDIA_INVALID_JSON') }
  return normalizeProbe(metadata, { sizeBytes })
}
