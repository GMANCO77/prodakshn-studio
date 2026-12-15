import { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { MediaProbeError, probeMedia } from '../media-probe/probe.mjs'
import { assertNotAborted, detectCuts, extractFrames, sampleTargets, verifyFrames } from './ffmpeg.mjs'
import { encodeReport, frameFilename, limits, ReferenceMediaError, warningCode } from './report.mjs'

export { ReferenceMediaError, validateReport } from './report.mjs'

function localPath(value) {
  const drivePath = process.platform === 'win32' && typeof value === 'string' && /^[a-z]:[\\/]/i.test(value)
  if (typeof value !== 'string' || !value || value.includes('\0') || /^[\\/]{2}/.test(value) ||
      (!drivePath && /^[a-z][a-z\d+.-]*:/i.test(value))) {
    throw new ReferenceMediaError('LOCAL_PATH_REQUIRED')
  }
  return resolve(value)
}

async function inputInfo(filename) {
  try {
    return await stat(filename)
  } catch {
    throw new ReferenceMediaError('INPUT_UNAVAILABLE')
  }
}

async function resolveInput(inputPath) {
  const file = localPath(inputPath)
  if (extname(file).toLowerCase() !== '.mp4') throw new ReferenceMediaError('MP4_REQUIRED')
  const input = await realpath(file).catch(() => { throw new ReferenceMediaError('INPUT_UNAVAILABLE') })
  const initial = await inputInfo(input)
  if (!initial.isFile() || initial.size === 0) throw new ReferenceMediaError('INPUT_NOT_REGULAR_MEDIA')
  if (initial.size > limits.inputBytes) throw new ReferenceMediaError('INPUT_TOO_LARGE')
  return { input, initial }
}

async function rejectQuickTime(input, sizeBytes, signal) {
  const file = await open(input, 'r').catch(() => { throw new ReferenceMediaError('INPUT_UNAVAILABLE') })
  try {
    const header = Buffer.alloc(20)
    let offset = 0
    while (offset < sizeBytes) {
      assertNotAborted(signal)
      const { bytesRead } = await file.read(header, 0, header.length, offset)
      if (bytesRead < 8) return
      const type = header.toString('latin1', 4, 8)
      const size32 = header.readUInt32BE(0)
      const headerSize = size32 === 1 ? 16 : 8
      if (bytesRead < headerSize) return
      const size = headerSize === 16 ? Number(header.readBigUInt64BE(8)) : size32
      if (size < headerSize || size > sizeBytes - offset) return
      // FFprobe uses one demuxer name for MP4 and QuickTime.
      if (type === 'ftyp') {
        if (size >= headerSize + 8 && bytesRead >= headerSize + 4 &&
            header.toString('latin1', headerSize, headerSize + 4) === 'qt  ') throw new ReferenceMediaError('MP4_REQUIRED')
        return
      }
      if (type !== 'free' && type !== 'skip' && type !== 'wide') return
      offset += size
    }
  } finally {
    await file.close()
  }
}

async function mediaInfo(input, { ffprobePath, signal, sizeBytes }) {
  if (process.env.FFREPORT !== undefined) throw new ReferenceMediaError('FFREPORT_NOT_ALLOWED')
  let probe
  try {
    probe = await probeMedia(input, { ffprobePath, signal })
  } catch (error) {
    assertNotAborted(signal)
    if (error instanceof MediaProbeError) throw new ReferenceMediaError(error.code)
    throw new ReferenceMediaError('PROBE_FAILED')
  }

  if (!probe.containerFormat?.split(',').includes('mp4')) throw new ReferenceMediaError('MP4_REQUIRED')
  await rejectQuickTime(input, sizeBytes, signal)
  const { durationMs, durationExactSeconds: exact, videoStreamIndex, displayWidth, displayHeight, frameRate, hasAudio } = probe
  if (durationMs > limits.durationMs ||
      (durationMs === limits.durationMs && BigInt(exact.numerator) * 1000n > BigInt(exact.denominator) * BigInt(limits.durationMs))) {
    throw new ReferenceMediaError('DURATION_TOO_LONG')
  }
  if (!Number.isSafeInteger(durationMs) || durationMs < 1 || !Number.isSafeInteger(videoStreamIndex) || videoStreamIndex < 0) {
    throw new ReferenceMediaError('VIDEO_TIMELINE_UNAVAILABLE')
  }
  return {
    media: { durationMs, displayWidth, displayHeight, frameRate, hasAudio },
    streamIndex: videoStreamIndex,
    warnings: probe.warnings.filter(code => warningCode.test(code)),
  }
}

function validateOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      (options.signal !== undefined && !(options.signal instanceof AbortSignal))) {
    throw new ReferenceMediaError('INVALID_ARGUMENT')
  }
}

async function probeInput(inputPath, { ffprobePath, signal }) {
  assertNotAborted(signal)
  const { input, initial } = await resolveInput(inputPath)
  return { input, initial, ...await mediaInfo(input, { ffprobePath, signal, sizeBytes: initial.size }) }
}

async function assertInputUnchanged(input, initial) {
  const current = await inputInfo(input)
  if (current.dev !== initial.dev || current.ino !== initial.ino || current.size !== initial.size ||
      current.mtimeMs !== initial.mtimeMs || current.ctimeMs !== initial.ctimeMs) throw new ReferenceMediaError('INPUT_CHANGED')
}

export async function readReferenceMediaMetadata(inputPath, options = {}) {
  validateOptions(options)
  const { input, initial, media, warnings } = await probeInput(inputPath, options)
  await assertInputUnchanged(input, initial)
  assertNotAborted(options.signal)
  return { media, warnings }
}

function jpegDimensions(data) {
  if (data.length < 4 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9) return null
  // MJPEG writes a Baseline SOF marker before the image scan.
  for (let offset = 2; offset + 3 < data.length && data[offset] === 0xff;) {
    const marker = data[offset + 1]
    if (marker === 0xff) { offset++; continue }
    if (marker === 0xda || marker === 0xd9) break
    const length = data.readUInt16BE(offset + 2)
    if (length < 2 || offset + 2 + length > data.length) break
    if (marker === 0xc0 && length >= 8) {
      return { height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) }
    }
    offset += 2 + length
  }
  return null
}

async function inspectFrames(framesDir, durationMs, signal) {
  const items = (await readdir(framesDir)).sort()
  if (!items.length) throw new ReferenceMediaError('NO_FRAMES')
  if (items.length > limits.frames) throw new ReferenceMediaError('INVALID_FRAME')
  const frames = []
  for (const name of items) {
    assertNotAborted(signal)
    if (!/^\d{6}\.jpg$/.test(name)) throw new ReferenceMediaError('INVALID_FRAME')
    const timeMs = Number.parseInt(name, 10)
    if (timeMs >= durationMs || name !== frameFilename(timeMs)) throw new ReferenceMediaError('INVALID_FRAME')
    const file = join(framesDir, name)
    const info = await lstat(file)
    if (!info.isFile() || info.size === 0 || info.size > limits.frameBytes) throw new ReferenceMediaError('INVALID_FRAME')
    const dimensions = jpegDimensions(await readFile(file, { signal }))
    if (!dimensions?.width || !dimensions.height || Math.max(dimensions.width, dimensions.height) > limits.frameSide) {
      throw new ReferenceMediaError('INVALID_FRAME')
    }
    frames.push({ timeMs, path: 'frames/' + name })
  }
  return frames
}

async function createOutput(output, signal) {
  assertNotAborted(signal)
  try {
    await mkdir(output, { mode: 0o700 })
  } catch (error) {
    throw new ReferenceMediaError(error.code === 'EEXIST' ? 'OUTPUT_EXISTS' : 'OUTPUT_UNAVAILABLE')
  }
  return lstat(output)
}

async function discardOutput(output, original) {
  const current = await lstat(output).catch(() => null)
  if (current?.isDirectory() && current.dev === original.dev && current.ino === original.ino) {
    await rm(output, { recursive: true, force: true }).catch(() => {})
  }
}

export async function analyzeReferenceMedia(inputPath, outPath, options = {}) {
  validateOptions(options)
  const { ffmpegPath, signal } = options
  const executable = ffmpegPath === undefined ? 'ffmpeg' : localPath(ffmpegPath)
  assertNotAborted(signal)
  const requested = localPath(outPath)
  const parent = await realpath(dirname(requested)).catch(() => { throw new ReferenceMediaError('OUTPUT_UNAVAILABLE') })
  const output = join(parent, basename(requested))
  const { input, initial, media, streamIndex, warnings } = await probeInput(inputPath, options)
  const outputInfo = await createOutput(output, signal)

  try {
    const framesDir = join(output, 'frames')
    await mkdir(framesDir, { mode: 0o700 })
    const parameters = { executable, input, streamIndex, durationMs: media.durationMs, signal }
    const cuts = await detectCuts(parameters)
    await extractFrames({ ...parameters, targets: sampleTargets(media.durationMs, cuts.cutCandidatesMs), cwd: framesDir })
    const frames = await inspectFrames(framesDir, media.durationMs, signal)
    await verifyFrames({ executable, cwd: output, frames, signal })
    await assertInputUnchanged(input, initial)
    const report = {
      schemaVersion: 1, media, frames, cutCandidatesMs: cuts.cutCandidatesMs,
      warnings: [...new Set([...warnings, ...cuts.warnings])],
    }
    const temporary = join(output, '.report.tmp')
    await writeFile(temporary, encodeReport(report), { flag: 'wx', mode: 0o600, signal })
    assertNotAborted(signal)
    await rename(temporary, join(output, 'report.json'))
    return report
  } catch (error) {
    await discardOutput(output, outputInfo)
    assertNotAborted(signal)
    throw error instanceof ReferenceMediaError ? error : new ReferenceMediaError('OUTPUT_FAILED')
  }
}
