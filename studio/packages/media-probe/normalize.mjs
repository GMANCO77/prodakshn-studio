import { MediaProbeError } from './errors.mjs'

function asInteger(value) {
  if (Number.isSafeInteger(value)) return value
  if (typeof value === 'string' && /^\d{1,16}$/.test(value)) {
    const number = Number(value)
    if (Number.isSafeInteger(number)) return number
  }
  return null
}

function positiveInteger(value) {
  const number = asInteger(value)
  return number > 0 ? number : null
}

function gcd(a, b) {
  if (a < 0n) a = -a
  while (b) [a, b] = [b, a % b]
  return a
}

function rational(numerator, denominator) {
  const factor = gcd(numerator, denominator)
  return { numerator: numerator / factor, denominator: denominator / factor }
}

function fraction(value) {
  if (typeof value !== 'string') return null
  const parts = /^(\d{1,30})\/(\d{1,30})$/.exec(value)
  if (!parts) return null
  const numerator = BigInt(parts[1])
  const denominator = BigInt(parts[2])
  return numerator > 0n && denominator > 0n ? rational(numerator, denominator) : null
}

function decimal(value) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value)
  if (typeof value !== 'string') return null
  const parts = /^([+-]?)(\d{1,30})(?:\.(\d{1,30}))?(?:[eE]([+-]?\d{1,2}))?$/.exec(value)
  if (!parts) return null
  const [, sign, integer, fraction = '', exponent = '0'] = parts
  const scale = fraction.length - Number(exponent)
  if (Math.abs(scale) > 60) return null
  const numerator = BigInt(sign + integer + fraction)
  return scale < 0 ? rational(numerator * 10n ** BigInt(-scale), 1n) : rational(numerator, 10n ** BigInt(scale))
}

function positiveSeconds(value) {
  const seconds = decimal(value)
  return seconds && seconds.numerator > 0n ? seconds : null
}

function positiveTicks(value) {
  if (Number.isSafeInteger(value) && value > 0) return BigInt(value)
  if (typeof value !== 'string' || !/^\d{1,30}$/.test(value)) return null
  const count = BigInt(value)
  return count > 0n ? count : null
}

function streamDuration(stream) {
  const ticks = positiveTicks(stream?.duration_ts)
  const timeBase = fraction(stream?.time_base)
  const exact = ticks && timeBase && rational(ticks * timeBase.numerator, timeBase.denominator)
  const seconds = positiveSeconds(stream?.duration)
  return { exact, seconds }
}

function zeroStartDurationTag(stream) {
  // Matroska tools may write an end timestamp in this tag. It is usable
  // as a duration when FFprobe confirms that the track starts at zero.
  if (decimal(stream?.start_time)?.numerator !== 0n) return null
  const tag = stream.tags?.DURATION
  if (typeof tag !== 'string') return null
  const parts = /^(\d{1,8}):([0-5]\d):([0-5]\d(?:\.\d{1,9})?)$/.exec(tag)
  if (!parts) return null
  const seconds = decimal(parts[3])
  const minutes = BigInt(parts[1]) * 60n + BigInt(parts[2])
  const span = rational(minutes * 60n * seconds.denominator + seconds.numerator, seconds.denominator)
  return span.numerator > 0n ? span : null
}

function milliseconds(value) {
  if (!value) return null
  const { numerator, denominator } = value
  const absolute = numerator < 0n ? -numerator : numerator
  const rounded = (absolute * 2000n + denominator) / (2n * denominator)
  const result = Number(numerator < 0n ? -rounded : rounded)
  return Number.isSafeInteger(result) ? result : null
}

function exceedsTolerance(a, b, toleranceMs) {
  if (!a || !b) return false
  const numerator = a.numerator * b.denominator - b.numerator * a.denominator
  const absolute = numerator < 0n ? -numerator : numerator
  return absolute * 1000n > toleranceMs * a.denominator * b.denominator
}

function frameTolerance(rate) {
  if (!rate) return 50n
  const numerator = BigInt(rate.numerator)
  const oneFrameMs = (1000n * BigInt(rate.denominator) + numerator - 1n) / numerator
  if (oneFrameMs > 250n) return 250n
  return oneFrameMs < 50n ? 50n : oneFrameMs
}

function numericRate(value) {
  const rate = fraction(value)
  if (!rate) return null
  const numerator = Number(rate.numerator)
  const denominator = Number(rate.denominator)
  return Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator) ? { numerator, denominator } : null
}

function designation(value) {
  return typeof value === 'string' && /^[a-z\d_.,-]{1,128}$/i.test(value) ? value : null
}

function flagged(value) {
  return value === 1 || value === '1' || value === true
}

function primary(streams) {
  return streams.find(stream => flagged(stream.disposition?.default)) ?? streams[0]
}

function rotationOf(video, warnings) {
  const matrix = Array.isArray(video.side_data_list)
    ? video.side_data_list.find(side => side?.side_data_type === 'Display Matrix')
    : undefined
  const matrixAngle = decimal(matrix?.rotation)
  const tagExists = video.tags && Object.hasOwn(video.tags, 'rotate')
  const tagAngle = decimal(video.tags?.rotate)
  if (matrix && !matrixAngle) warnings.push('DISPLAY_MATRIX_ROTATION_UNKNOWN')
  let angle
  let source
  if (matrixAngle) {
    // libavutil reports counterclockwise degrees. Use the same clockwise
    // convention for the result as the historical FFmpeg rotate tag.
    angle = { numerator: -matrixAngle.numerator, denominator: matrixAngle.denominator }
    source = 'display_matrix'
  } else if (tagAngle) {
    angle = tagAngle
    source = 'rotate_tag'
  } else if (matrix || tagExists) {
    if (tagExists) warnings.push('ROTATION_TAG_INVALID')
    return { rotation: null, rotationSource: null, displayWidth: null, displayHeight: null }
  } else {
    return { rotation: 0, rotationSource: null, displayWidth: video.width, displayHeight: video.height }
  }
  const turn = angle.denominator * 360n
  const position = ((angle.numerator % turn) + turn) % turn
  const rotation = Number(position) / Number(angle.denominator)
  if (position % (angle.denominator * 90n) !== 0n) {
    warnings.push('NON_ORTHOGONAL_ROTATION')
    return { rotation, rotationSource: source, displayWidth: null, displayHeight: null }
  }
  const swap = rotation === 90 || rotation === 270
  return { rotation, rotationSource: source, displayWidth: swap ? video.height : video.width,
    displayHeight: swap ? video.width : video.height }
}

export function normalizeProbe(info, { sizeBytes } = {}) {
  if (!Array.isArray(info?.streams)) throw new MediaProbeError('MEDIA_METADATA_INVALID')
  const videos = info.streams.filter(stream => stream?.codec_type === 'video' &&
    !flagged(stream.disposition?.attached_pic) && !flagged(stream.disposition?.timed_thumbnails))
  if (!videos.length) throw new MediaProbeError('MEDIA_NO_VIDEO_STREAM')
  const usable = videos.filter(stream => positiveInteger(stream.width) && positiveInteger(stream.height))
  const selected = primary(usable)
  if (!selected) throw new MediaProbeError('MEDIA_METADATA_INVALID')
  const video = { ...selected, width: positiveInteger(selected.width), height: positiveInteger(selected.height) }
  const audioTracks = info.streams.filter(stream => stream?.codec_type === 'audio')
  const audio = primary(audioTracks)
  const format = info.format
  const containerFormat = designation(format?.format_name)
  const matroska = containerFormat?.split(',').some(name => name === 'matroska' || name === 'webm')
  const warnings = []
  if (usable.length !== videos.length) warnings.push('VIDEO_DIMENSIONS_UNAVAILABLE')

  const averageRate = numericRate(video.avg_frame_rate)
  const nominalFrameRate = numericRate(video.r_frame_rate)
  const frameRate = averageRate ?? nominalFrameRate
  const frameRateSource = averageRate ? 'avg_frame_rate' : nominalFrameRate ? 'r_frame_rate' : null
  if (!frameRate) warnings.push('FRAME_RATE_UNKNOWN')
  if (averageRate && nominalFrameRate && (averageRate.numerator !== nominalFrameRate.numerator ||
      averageRate.denominator !== nominalFrameRate.denominator)) warnings.push('FRAME_RATE_ESTIMATES_DIFFER')

  const stream = streamDuration(video)
  const container = positiveSeconds(format?.duration)
  const tolerance = frameTolerance(frameRate)
  let videoTag = matroska && !stream.exact && !stream.seconds ? zeroStartDurationTag(video) : null
  if (videoTag && container && videoTag.numerator * container.denominator > container.numerator * videoTag.denominator &&
      exceedsTolerance(videoTag, container, tolerance)) {
    warnings.push('VIDEO_DURATION_TAG_CONFLICT')
    videoTag = null
  }
  const videoDuration = stream.exact || stream.seconds || videoTag
  const duration = videoDuration || container
  if (!duration) throw new MediaProbeError('MEDIA_DURATION_UNKNOWN')
  const durationMs = milliseconds(duration)
  if (durationMs === null) throw new MediaProbeError('MEDIA_METADATA_INVALID')
  if (durationMs === 0) warnings.push('DURATION_ROUNDS_TO_ZERO')
  if (videoTag) warnings.push('DURATION_FROM_STREAM_TAG')
  if (!videoDuration) warnings.push('DURATION_FROM_CONTAINER')
  if (exceedsTolerance(stream.exact, stream.seconds, tolerance)) warnings.push('VIDEO_DURATION_METADATA_MISMATCH')
  if (exceedsTolerance(videoDuration, container, tolerance)) warnings.push('VIDEO_CONTAINER_DURATION_MISMATCH')
  const audioTiming = streamDuration(audio)
  const audioDuration = audioTiming.exact || audioTiming.seconds || (matroska && zeroStartDurationTag(audio))
  if (exceedsTolerance(videoDuration, audioDuration, tolerance)) {
    warnings.push('AUDIO_VIDEO_DURATION_MISMATCH')
  }
  const videoStart = decimal(video.start_time)
  const containerStart = decimal(format?.start_time)
  if (exceedsTolerance(videoStart, containerStart, tolerance)) warnings.push('VIDEO_START_DIFFERS_FROM_CONTAINER')

  const streamIndex = asInteger(video.index)
  return {
    schemaVersion: 1,
    durationMs,
    durationExactSeconds: { numerator: String(duration.numerator), denominator: String(duration.denominator) },
    durationSource: videoDuration ? 'video_stream' : 'container',
    durationMethod: stream.exact ? 'duration_ts' : stream.seconds ? 'stream_duration' : videoTag ? 'matroska_duration_tag' : 'container_duration',
    startTimeMs: milliseconds(videoStart),
    containerStartTimeMs: milliseconds(containerStart),
    videoStreamIndex: streamIndex !== null && streamIndex >= 0 ? streamIndex : null,
    width: video.width,
    height: video.height,
    ...rotationOf(video, warnings),
    frameRate,
    frameRateSource,
    nominalFrameRate,
    frameRateMode: 'unknown',
    videoCodec: designation(video.codec_name),
    audioCodec: designation(audio?.codec_name),
    hasAudio: audioTracks.length > 0,
    audioTracks: audioTracks.length,
    bitRate: positiveInteger(format?.bit_rate),
    sizeBytes: positiveInteger(sizeBytes) ?? positiveInteger(format?.size),
    containerFormat,
    warnings
  }
}
