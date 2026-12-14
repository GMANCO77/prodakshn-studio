import { spawn } from 'node:child_process'
import { limits, ReferenceMediaError } from './report.mjs'

const outputLimit = 2 * 1024 ** 2
const cutTimeoutMs = 60_000
const frameTimeoutMs = 90_000
const verifyTimeoutMs = 15_000
const decodeArgs = ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'error', '-xerror']
const launchErrors = {
  ENOENT: 'FFMPEG_NOT_FOUND',
  ENOTDIR: 'FFMPEG_NOT_FOUND',
  EACCES: 'FFMPEG_NOT_EXECUTABLE',
  EPERM: 'FFMPEG_NOT_EXECUTABLE',
}

export function assertNotAborted(signal) {
  if (signal?.aborted) throw new ReferenceMediaError('ABORTED')
}

export function runFFmpeg(executable, args, { cwd, timeoutMs, signal }) {
  assertNotAborted(signal)
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, LC_ALL: 'C' },
    })
    const stdout = []
    let bytes = 0
    let failure
    function stop(code) {
      if (failure) return
      failure = code
      stdout.length = 0
      child.kill('SIGKILL')
      child.stdout.destroy()
      child.stderr.destroy()
    }
    const abort = () => stop('ABORTED')
    const timer = setTimeout(() => stop('FFMPEG_TIMEOUT'), timeoutMs)
    const count = chunk => {
      bytes += chunk.length
      if (bytes > outputLimit) stop('FFMPEG_OUTPUT_TOO_LARGE')
    }
    child.stdout.on('data', chunk => {
      count(chunk)
      if (!failure) stdout.push(chunk)
    })
    child.stderr.on('data', count)
    const ioFailed = () => stop('FFMPEG_FAILED')
    child.stdout.once('error', ioFailed)
    child.stderr.once('error', ioFailed)
    child.once('error', error => {
      failure ??= launchErrors[error.code] ?? 'FFMPEG_FAILED'
    })
    signal?.addEventListener('abort', abort, { once: true })
    child.once('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (failure || code !== 0) reject(new ReferenceMediaError(failure ?? 'FFMPEG_FAILED'))
      else resolve(Buffer.concat(stdout).toString('utf8'))
    })
  })
}

function inputArgs(input, streamIndex) {
  return [
    ...decodeArgs, '-n', '-filter_threads', '1',
    '-protocol_whitelist', 'file', '-format_whitelist', 'mov', '-enable_drefs', '0',
    '-threads', '2', '-i', input, '-map', '0:' + streamIndex, '-an', '-sn', '-dn',
  ]
}

function timeline(durationMs) {
  // Subtract the first displayed PTS before rounding to milliseconds.
  return 'setpts=PTS-STARTPTS,settb=1/1000,trim=end_pts=' + durationMs
}

export function parseCutCandidates(output, durationMs) {
  const text = output.trim()
  if (!text) return { cutCandidatesMs: [], truncated: false }

  const lines = text.split(/\r?\n/)
  const candidates = new Set()
  for (let index = 0; index < lines.length; index += 2) {
    const frame = /^frame:\d+\s+pts:(-?\d+)\s+pts_time:\S+\s*$/.exec(lines[index])
    if (!frame || !/^lavfi\.scd\.time=\S+\s*$/.test(lines[index + 1] ?? '')) {
      throw new ReferenceMediaError('CUT_DETECTION_UNAVAILABLE')
    }
    const time = Number(frame[1])
    if (Number.isSafeInteger(time) && time > 0 && time < durationMs) candidates.add(time)
  }
  const times = [...candidates].sort((a, b) => a - b)
  return { cutCandidatesMs: times.slice(0, limits.cuts), truncated: times.length > limits.cuts }
}

export async function detectCuts({ executable, input, streamIndex, durationMs, signal }) {
  const filter = timeline(durationMs) + ',scale=320:320:force_original_aspect_ratio=decrease,' +
    'scdet=t=10:s=1,metadata=mode=print:key=lavfi.scd.time:file=-'
  try {
    const output = await runFFmpeg(executable, [
      ...inputArgs(input, streamIndex), '-vf', filter, '-fps_mode', 'passthrough', '-f', 'null', '-',
    ], { timeoutMs: cutTimeoutMs, signal })
    const { cutCandidatesMs, truncated } = parseCutCandidates(output, durationMs)
    return { cutCandidatesMs, warnings: truncated ? ['CUT_CANDIDATES_TRUNCATED'] : [] }
  } catch (error) {
    assertNotAborted(signal)
    if (error.code === 'FFMPEG_NOT_FOUND' || error.code === 'FFMPEG_NOT_EXECUTABLE') throw error
    return { cutCandidatesMs: [], warnings: ['CUT_DETECTION_UNAVAILABLE'] }
  }
}

export function sampleTargets(durationMs, cuts) {
  const reserved = Math.min(cuts.length, Math.floor(limits.frames / 2))
  const count = Math.min(limits.frames - reserved, Math.ceil(durationMs / 2000))
  const uniform = Array.from({ length: count }, (_, index) => Math.floor(index * durationMs / count))
  const additional = cuts.filter(time => !uniform.includes(time))
  const quota = Math.min(additional.length, limits.frames - count)
  for (let index = 0; index < quota; index++) {
    uniform.push(additional[Math.floor((index + 0.5) * additional.length / quota)])
  }
  return uniform.sort((a, b) => a - b)
}

export function extractFrames({ executable, input, streamIndex, durationMs, targets, cwd, signal }) {
  const steps = targets.filter(time => time > 0)
    .map(time => '+gte(pts,' + time + ')*lt(prev_selected_pts,' + time + ')').join('')
  const select = "select='isnan(prev_selected_pts)+gt(pts,prev_selected_pts)*(0" + steps + ")'"
  const width = 'iw*if(gt(sar,0),sar,1)'
  const ratio = 'min(1,' + limits.frameSide + '/max(' + width + ',ih))'
  const scale = "scale=w='max(1,round(" + ratio + '*' + width + "))':h='max(1,round(" + ratio + "*ih))',setsar=1"
  return runFFmpeg(executable, [
    ...inputArgs(input, streamIndex), '-vf', [timeline(durationMs), select, scale].join(','),
    '-fps_mode', 'passthrough', '-enc_time_base', '1:1000', '-map_metadata', '-1',
    '-threads', '1', '-c:v', 'mjpeg', '-q:v', '4', '-frames:v', String(limits.frames),
    '-f', 'image2', '-frame_pts', '1', '%06d.jpg',
  ], { cwd, timeoutMs: frameTimeoutMs, signal })
}

export async function verifyFrames({ executable, cwd, frames, signal }) {
  const inputs = frames.flatMap(({ path }) => [
    '-protocol_whitelist', 'file', '-threads', '1', '-err_detect', 'explode',
    '-f', 'image2', '-pattern_type', 'none', '-c:v', 'mjpeg', '-i', path,
  ])
  const streams = frames.flatMap((_, index) => ['-map', index + ':v:0'])
  try {
    await runFFmpeg(executable, [
      ...decodeArgs, '-abort_on', 'empty_output_stream', ...inputs, ...streams, '-f', 'null', '-',
    ], { cwd, timeoutMs: verifyTimeoutMs, signal })
  } catch (error) {
    if (error.code === 'FFMPEG_FAILED') throw new ReferenceMediaError('INVALID_FRAME')
    throw error
  }
}
