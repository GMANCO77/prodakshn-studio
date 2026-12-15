import { isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'
import { analyzeReferenceMedia, ReferenceMediaError } from './index.mjs'

const hints = {
  INVALID_ARGUMENT: 'Usage: node studio/packages/reference-media/cli.mjs --input <clip.mp4> --out <new-directory>',
  INVALID_TOOL_PATH: 'Set REFERENCE_MEDIA_FFPROBE_PATH and REFERENCE_MEDIA_FFMPEG_PATH to absolute executable paths.',
  FFPROBE_NOT_FOUND: 'Install FFprobe on PATH or set REFERENCE_MEDIA_FFPROBE_PATH.',
  FFPROBE_NOT_EXECUTABLE: 'Check execute permissions for FFprobe and its parent directories.',
  FFMPEG_NOT_FOUND: 'Install FFmpeg on PATH or set REFERENCE_MEDIA_FFMPEG_PATH.',
  FFMPEG_NOT_EXECUTABLE: 'Check execute permissions for FFmpeg and its parent directories.',
}

function toolPath(name) {
  const value = process.env[name]
  if (value !== undefined && (!isAbsolute(value) || /^[\\/]{2}/.test(value))) {
    throw new ReferenceMediaError('INVALID_TOOL_PATH')
  }
  return value
}

const controller = new AbortController()
const abort = () => controller.abort()
// FFprobe inherits the CLI environment and FFREPORT can log its full command.
delete process.env.FFREPORT
process.once('SIGINT', abort)
process.once('SIGTERM', abort)

try {
  let parsed
  try {
    parsed = parseArgs({ tokens: true, options: { input: { type: 'string' }, out: { type: 'string' } } })
  } catch {
    throw new ReferenceMediaError('INVALID_ARGUMENT')
  }
  const { values, tokens } = parsed
  if (tokens.length !== 2 || !values.input || !values.out) throw new ReferenceMediaError('INVALID_ARGUMENT')
  await analyzeReferenceMedia(values.input, values.out, {
    ffprobePath: toolPath('REFERENCE_MEDIA_FFPROBE_PATH'),
    ffmpegPath: toolPath('REFERENCE_MEDIA_FFMPEG_PATH'),
    signal: controller.signal,
  })
} catch (error) {
  const code = error instanceof ReferenceMediaError ? error.code : 'ANALYSIS_FAILED'
  console.error(code)
  if (Object.hasOwn(hints, code)) console.error(hints[code])
  process.exitCode = code === 'ABORTED' ? 130 : 1
} finally {
  process.removeListener('SIGINT', abort)
  process.removeListener('SIGTERM', abort)
}
