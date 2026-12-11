import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MediaProbeError } from '../packages/media-probe/probe.mjs'
import { normalizeProbe } from '../packages/media-probe/normalize.mjs'

const video = overrides => ({
  index: 0, codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080,
  duration: '10.000000', r_frame_rate: '30/1', avg_frame_rate: '30/1', ...overrides
})
const audio = overrides => ({
  index: 1, codec_type: 'audio', codec_name: 'aac', duration: '10.000000', ...overrides
})

test('exact stream ticks take precedence and fractional rates remain rational', () => {
  const data = normalizeProbe({
    streams: [video({ duration: '1.001001', duration_ts: 30, time_base: '1001/30000',
      avg_frame_rate: '60000/2002', r_frame_rate: '30000/1001' }), audio({ duration: '1.001' })],
    format: { duration: '1.001', bit_rate: '3000000', size: '123', format_name: 'mov,mp4,m4a,3gp,3g2,mj2' }
  }, { sizeBytes: 321 })
  assert.equal(data.schemaVersion, 1)
  assert.equal(data.durationMs, 1001)
  assert.deepEqual(data.durationExactSeconds, { numerator: '1001', denominator: '1000' })
  assert.equal(data.durationSource, 'video_stream')
  assert.equal(data.durationMethod, 'duration_ts')
  assert.deepEqual(data.frameRate, { numerator: 30000, denominator: 1001 })
  assert.deepEqual(data.nominalFrameRate, data.frameRate)
  assert.equal(data.frameRateSource, 'avg_frame_rate')
  assert.equal(data.frameRateMode, 'unknown')
  assert.equal(data.bitRate, 3000000)
  assert.equal(data.sizeBytes, 321)
  assert.equal(data.containerFormat, 'mov,mp4,m4a,3gp,3g2,mj2')
  assert.equal(data.hasAudio, true)
  assert.equal(data.audioTracks, 1)
  assert.equal(data.audioCodec, 'aac')
  assert.deepEqual(data.warnings, [])
})

test('duration remains a video measurement when the container and primary audio run longer', () => {
  const data = normalizeProbe({
    streams: [video({ duration: '9.0', duration_ts: '240000', time_base: '1/30000' }),
      audio({ codec_name: 'opus' }), audio({ codec_name: 'aac', disposition: { default: 1 } })],
    format: { duration: '10.2' }
  })
  assert.equal(data.durationMs, 8000)
  assert.equal(data.audioTracks, 2)
  assert.equal(data.audioCodec, 'aac')
  assert.deepEqual(data.warnings, [
    'VIDEO_DURATION_METADATA_MISMATCH', 'VIDEO_CONTAINER_DURATION_MISMATCH', 'AUDIO_VIDEO_DURATION_MISMATCH'
  ])
})

test('stream duration in seconds works when timestamps or time base are unusable', () => {
  const data = normalizeProbe({ streams: [video({ duration: '0.599500', duration_ts: 600, time_base: '0/0' })] })
  assert.equal(data.durationMs, 600)
  assert.deepEqual(data.durationExactSeconds, { numerator: '1199', denominator: '2000' })
  assert.equal(data.durationMethod, 'stream_duration')
  assert.deepEqual(data.warnings, [])
})

test('container fallback preserves its span and records video/container start times separately', () => {
  const data = normalizeProbe({
    streams: [video({ duration: 'N/A', duration_ts: 'N/A', start_time: '5.420' })],
    format: { duration: '9.8765', start_time: '-0.10050' }
  })
  assert.equal(data.durationMs, 9877)
  assert.equal(data.durationSource, 'container')
  assert.equal(data.durationMethod, 'container_duration')
  assert.equal(data.startTimeMs, 5420)
  assert.equal(data.containerStartTimeMs, -101)
  assert.deepEqual(data.warnings, ['DURATION_FROM_CONTAINER', 'VIDEO_START_DIFFERS_FROM_CONTAINER'])
})

test('very short video preserves the exact duration and can round to zero milliseconds', () => {
  const data = normalizeProbe({ streams: [video({ duration: '0.0003' })] })
  assert.equal(data.durationMs, 0)
  assert.deepEqual(data.durationExactSeconds, { numerator: '3', denominator: '10000' })
  assert.deepEqual(data.warnings, ['DURATION_ROUNDS_TO_ZERO'])
})

test('long video has no render-duration cap', () => {
  const data = normalizeProbe({ streams: [video({ duration: '10800.001' })] })
  assert.equal(data.durationMs, 10_800_001)
  assert.equal(data.durationSource, 'video_stream')
})

test('primary stream selection excludes cover art and thumbnails and honors default disposition', () => {
  const data = normalizeProbe({ streams: [
    video({ index: 0, width: 512, height: 512, disposition: { attached_pic: 1, default: 1 } }),
    video({ index: 1, width: 64, height: 64, disposition: { timed_thumbnails: '1', default: true } }),
    video({ index: 2, width: 1280, height: 720 }),
    video({ index: 5, width: 720, height: 1280, disposition: { default: '1' } })
  ] })
  assert.equal(data.videoStreamIndex, 5)
  assert.equal(data.displayWidth, 720)
  assert.equal(data.displayHeight, 1280)
  assert.equal(data.hasAudio, false)
  assert.equal(data.audioTracks, 0)
  assert.equal(data.audioCodec, null)
})

test('a malformed default video stream falls back to the first stream with real dimensions', () => {
  const data = normalizeProbe({ streams: [
    video({ index: 1, width: 0, disposition: { default: true } }),
    video({ index: 2, width: 32, height: 64 }),
    video({ index: 3 })
  ] })
  assert.equal(data.videoStreamIndex, 2)
  assert.deepEqual(data.warnings, ['VIDEO_DIMENSIONS_UNAVAILABLE'])
})

test('rotation uses the display matrix before the legacy tag and swaps quarter-turn dimensions', () => {
  const data = normalizeProbe({ streams: [video({ tags: { rotate: '180' },
    side_data_list: [{ side_data_type: 'Display Matrix', rotation: 90 }] })] })
  assert.equal(data.rotation, 270)
  assert.equal(data.rotationSource, 'display_matrix')
  assert.equal(data.width, 1920)
  assert.equal(data.height, 1080)
  assert.equal(data.displayWidth, 1080)
  assert.equal(data.displayHeight, 1920)
})

test('legacy rotation, arbitrary angles and malformed display matrix metadata are explicit', () => {
  const normal = normalizeProbe({ streams: [video({ tags: { rotate: '-270' } })] })
  assert.equal(normal.rotation, 90)
  assert.equal(normal.rotationSource, 'rotate_tag')
  assert.equal(normal.displayWidth, 1080)
  const arbitrary = normalizeProbe({ streams: [video({ tags: { rotate: '45' } })] })
  assert.equal(arbitrary.rotation, 45)
  assert.equal(arbitrary.displayWidth, null)
  assert.equal(arbitrary.displayHeight, null)
  assert.deepEqual(arbitrary.warnings, ['NON_ORTHOGONAL_ROTATION'])
  const unreadable = normalizeProbe({ streams: [video({ side_data_list: [{ side_data_type: 'Display Matrix' }] })] })
  assert.equal(unreadable.rotation, null)
  assert.equal(unreadable.displayWidth, null)
  assert.deepEqual(unreadable.warnings, ['DISPLAY_MATRIX_ROTATION_UNKNOWN'])
})

test('different rate estimates remain distinct without classifying CFR or VFR', () => {
  const data = normalizeProbe({ streams: [video({ avg_frame_rate: '24000/1001', r_frame_rate: '30000/1001' })] })
  assert.deepEqual(data.frameRate, { numerator: 24000, denominator: 1001 })
  assert.deepEqual(data.nominalFrameRate, { numerator: 30000, denominator: 1001 })
  assert.equal(data.frameRateMode, 'unknown')
  assert.deepEqual(data.warnings, ['FRAME_RATE_ESTIMATES_DIFFER'])
  const nominal = normalizeProbe({ streams: [video({ avg_frame_rate: '0/0' })] })
  assert.equal(nominal.frameRateSource, 'r_frame_rate')
  assert.deepEqual(nominal.frameRate, { numerator: 30, denominator: 1 })
})

test('unknown optional values stay null and unsupported metadata returns controlled codes', () => {
  const data = normalizeProbe({ streams: [video({
    index: undefined, start_time: 'N/A', avg_frame_rate: '0/0', r_frame_rate: '1/0', codec_name: undefined
  })] })
  for (const field of ['videoStreamIndex', 'frameRate', 'frameRateSource', 'nominalFrameRate', 'videoCodec',
    'startTimeMs', 'containerStartTimeMs', 'containerFormat', 'bitRate', 'sizeBytes']) {
    assert.equal(data[field], null, field)
  }
  assert.deepEqual(data.warnings, ['FRAME_RATE_UNKNOWN'])
  for (const [streams, code] of [
    [null, 'MEDIA_METADATA_INVALID'],
    [[audio()], 'MEDIA_NO_VIDEO_STREAM'],
    [[video({ disposition: { attached_pic: 1 } })], 'MEDIA_NO_VIDEO_STREAM'],
    [[video({ height: 'N/A' })], 'MEDIA_METADATA_INVALID'],
    [[video({ duration: 'N/A', nb_frames: '90' }), audio()], 'MEDIA_DURATION_UNKNOWN'],
    [[video({ duration: '9e20' })], 'MEDIA_METADATA_INVALID']
  ]) {
    assert.throws(() => normalizeProbe({ streams }), error => error instanceof MediaProbeError && error.code === code)
  }
})

test('unsafe JSON numbers are never converted to exact timestamp ticks', () => {
  const data = normalizeProbe({ streams: [video({ duration_ts: Number.MAX_SAFE_INTEGER + 1, time_base: '1/90000' })] })
  assert.equal(data.durationMethod, 'stream_duration')
  assert.equal(data.durationMs, 10000)
})


test('Matroska track tags are estimates used only with a known zero start', () => {
  const format = { duration: '3.000000', format_name: 'matroska,webm' }
  const track = video({ start_time: '0.000000', duration: 'N/A', tags: { DURATION: '00:00:02.150000000' } })
  const data = normalizeProbe({ streams: [track], format })
  assert.equal(data.durationMs, 2150)
  assert.equal(data.durationSource, 'video_stream')
  assert.equal(data.durationMethod, 'matroska_duration_tag')
  assert.deepEqual(data.warnings, ['DURATION_FROM_STREAM_TAG', 'VIDEO_CONTAINER_DURATION_MISMATCH'])

  for (const start_time of ['0.500000', undefined]) {
    const offset = normalizeProbe({ streams: [{ ...track, start_time }], format })
    assert.equal(offset.durationMethod, 'container_duration')
    assert.equal(offset.durationMs, 3000)
    assert.deepEqual(offset.warnings, ['DURATION_FROM_CONTAINER'])
  }
})

test('Matroska tags that exceed the container and malformed clock tags are not trusted', () => {
  const format = { duration: '3.000000', format_name: 'matroska,webm' }
  for (const [DURATION, warnings] of [
    ['00:00:05.000000000', ['VIDEO_DURATION_TAG_CONFLICT', 'DURATION_FROM_CONTAINER']],
    ['00:99:75', ['DURATION_FROM_CONTAINER']]
  ]) {
    const result = normalizeProbe({
      streams: [video({ start_time: '0.000000', duration: 'N/A', tags: { DURATION } })], format
    })
    assert.equal(result.durationMs, 3000)
    assert.deepEqual(result.warnings, warnings)
  }
})


test('low reported frame rates do not suppress warnings about substantial timing disagreements', () => {
  const data = normalizeProbe({
    streams: [video({ avg_frame_rate: '1/60', r_frame_rate: '1/60' }), audio({ duration: '11' })],
    format: { duration: '11' }
  })
  assert.equal(data.durationMs, 10000)
  assert.deepEqual(data.warnings, ['VIDEO_CONTAINER_DURATION_MISMATCH', 'AUDIO_VIDEO_DURATION_MISMATCH'])
})
