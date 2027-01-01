export const limits = Object.freeze({
  inputBytes: 250 * 1024 ** 2,
  durationMs: 300_000,
  reportBytes: 64 * 1024,
  frames: 16,
  frameBytes: 2 * 1024 ** 2,
  frameSide: 960,
  cuts: 128,
})

export class ReferenceMediaError extends Error {
  constructor(code) {
    super(code)
    this.name = 'ReferenceMediaError'
    this.code = code
  }
}

export const warningCode = /^[A-Z][A-Z0-9_]{0,47}$/

export function frameFilename(timeMs) {
  return String(timeMs).padStart(6, '0') + '.jpg'
}

const positive = value => Number.isSafeInteger(value) && value > 0
const nullablePositive = value => value === null || positive(value)

export function validateReport(report) {
  const fail = () => { throw new ReferenceMediaError('INVALID_REPORT') }
  if (report?.schemaVersion !== 1) fail()

  const media = report.media
  if (!positive(media?.durationMs) || media.durationMs > limits.durationMs ||
      !nullablePositive(media.displayWidth) || !nullablePositive(media.displayHeight) || typeof media.hasAudio !== 'boolean') fail()
  const rate = media.frameRate
  if (rate !== null && (!positive(rate?.numerator) || !positive(rate?.denominator))) fail()

  if (!Array.isArray(report.frames) || report.frames.length < 1 || report.frames.length > limits.frames ||
      !Array.isArray(report.cutCandidatesMs) || report.cutCandidatesMs.length > limits.cuts ||
      !Array.isArray(report.warnings) || !report.warnings.every(code => typeof code === 'string' && warningCode.test(code))) fail()

  let previous = -1
  for (const frame of report.frames) {
    const time = frame?.timeMs
    if (!Number.isSafeInteger(time) || time <= previous || time >= media.durationMs ||
        frame.path !== 'frames/' + frameFilename(time)) fail()
    previous = time
  }
  previous = 0
  for (const time of report.cutCandidatesMs) {
    if (!Number.isSafeInteger(time) || time <= previous || time >= media.durationMs) fail()
    previous = time
  }
}

export function encodeReport(report) {
  validateReport(report)
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n')
  if (bytes.length > limits.reportBytes) throw new ReferenceMediaError('REPORT_TOO_LARGE')
  return bytes
}
