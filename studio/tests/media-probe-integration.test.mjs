import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { MediaProbeError, probeMedia } from '../packages/media-probe/probe.mjs'
import { runFFprobe } from '../packages/media-probe/process.mjs'

const ffmpeg = process.env.STUDIO_TEST_FFMPEG || 'ffmpeg'
const ffprobePath = process.env.STUDIO_TEST_FFPROBE || undefined
const ffprobe = ffprobePath ?? 'ffprobe'
const options = { ffprobePath }
const processOptions = { timeoutMs: 3000, maxOutputBytes: 1024 }
const available = path => spawnSync(path, ['-version'], { timeout: 5000, stdio: 'ignore' }).status === 0
const missingTools = !available(ffmpeg) || !available(ffprobe)
const generateArgs = ['-y', '-v', 'error', '-filter_threads', '1']
const videoCodec = ['-c:v', 'mpeg4', '-threads', '1']

async function area(t) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'studio-probe-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

function encode(args) {
  const result = spawnSync(ffmpeg, [...generateArgs, ...args], { encoding: 'utf8', timeout: 15_000, windowsHide: true })
  assert.equal(result.status, 0, result.error?.message ?? result.stderr)
}

function colorFile(file, { size = '64x48', rate = '10', frames = '10', format } = {}) {
  encode(['-f', 'lavfi', '-i', 'color=c=blue:s=' + size + ':r=' + rate, '-frames:v', frames,
    ...videoCodec, ...(format ? ['-f', format] : []), file])
}

test('real FFprobe metadata on locally generated media', { skip: missingTools && 'Install FFmpeg and FFprobe for format checks' }, async t => {
  const directory = await area(t)

  await t.test('10-second MP4 and a video with a longer audio track', async () => {
    const ten = join(directory, 'ten.mp4')
    colorFile(ten, { frames: '100' })
    const mp4 = await probeMedia(ten, options)
    assert.equal(mp4.durationMs, 10000)
    assert.equal(mp4.durationSource, 'video_stream')
    assert.equal(mp4.videoCodec, 'mpeg4')
    assert.equal(mp4.sizeBytes, (await stat(ten)).size)
    assert.deepEqual([mp4.width, mp4.height], [64, 48])

    const drift = join(directory, 'longer-audio.mp4')
    encode(['-f', 'lavfi', '-i', 'color=c=green:s=64x48:r=10:d=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
      ...videoCodec, '-c:a', 'aac', drift])
    const clip = await probeMedia(drift, options)
    assert.equal(clip.durationMs, 2000)
    assert.equal(clip.hasAudio, true)
    assert.equal(clip.audioCodec, 'aac')
    assert.ok(clip.warnings.includes('AUDIO_VIDEO_DURATION_MISMATCH'))
    assert.ok(clip.warnings.includes('VIDEO_CONTAINER_DURATION_MISMATCH'))
  })

  await t.test('short M4V with a fractional rate and a Unicode filename works without audio', async () => {
    const file = join(directory, '-Короткий клип & пример.m4v')
    colorFile(file, { rate: '30000/1001', frames: '18', format: 'mp4' })
    const short = await probeMedia(file, options)
    assert.equal(short.durationMs, 601)
    assert.deepEqual(short.durationExactSeconds, { numerator: '3003', denominator: '5000' })
    assert.deepEqual(short.frameRate, { numerator: 30000, denominator: 1001 })
    assert.equal(short.hasAudio, false)
    assert.equal(short.audioCodec, null)
    assert.equal(short.audioTracks, 0)
  })

  await t.test('vertical MOV and rotation metadata preserve native and display dimensions', async () => {
    const vertical = join(directory, 'vertical.mov')
    colorFile(vertical, { size: '48x80' })
    const portrait = await probeMedia(vertical, options)
    assert.deepEqual([portrait.width, portrait.height, portrait.displayWidth, portrait.displayHeight], [48, 80, 48, 80])
    assert.equal(portrait.rotation, 0)

    const landscape = join(directory, 'landscape.mov')
    const rotated = join(directory, 'rotated.mov')
    colorFile(landscape, { size: '80x48' })
    const current = spawnSync(ffmpeg, [...generateArgs, '-display_rotation', '90', '-i', landscape, '-c', 'copy', rotated],
      { encoding: 'utf8', timeout: 15_000, windowsHide: true })
    if (current.status !== 0) {
      // Older FFmpeg releases write the same matrix via the clockwise legacy tag.
      assert.match(current.stderr ?? '', /Unrecognized option|Option .* not found/i)
      encode(['-i', landscape, '-c', 'copy', '-metadata:s:v:0', 'rotate=270', rotated])
    }
    const oriented = await probeMedia(rotated, options)
    assert.equal(oriented.rotation, 270)
    assert.equal(oriented.rotationSource, 'display_matrix')
    assert.deepEqual([oriented.width, oriented.height, oriented.displayWidth, oriented.displayHeight], [80, 48, 48, 80])
  })

  await t.test('Matroska with two video and two audio tracks picks the defaults', async () => {
    const file = join(directory, 'tracks.mkv')
    encode(['-f', 'lavfi', '-i', 'color=c=red:s=64x48:r=10:d=1',
      '-f', 'lavfi', '-i', 'color=c=green:s=48x80:r=10:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=360:sample_rate=48000:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=480:sample_rate=48000:duration=1',
      '-map', '0:v', '-map', '1:v', '-map', '2:a', '-map', '3:a', ...videoCodec,
      '-c:a:0', 'aac', '-c:a:1', 'pcm_s16le', '-disposition:v:0', '0', '-disposition:v:1', 'default',
      '-disposition:a:0', '0', '-disposition:a:1', 'default', file])
    const tracks = await probeMedia(file, options)
    assert.equal(tracks.videoStreamIndex, 1)
    assert.equal(tracks.audioTracks, 2)
    assert.equal(tracks.audioCodec, 'pcm_s16le')
    assert.deepEqual([tracks.width, tracks.height], [48, 80])
    assert.match(tracks.containerFormat, /matroska/)
    assert.ok(tracks.durationMs >= 1000 && tracks.durationMs < 1100)
    assert.ok(['matroska_duration_tag', 'duration_ts', 'stream_duration'].includes(tracks.durationMethod))
  })

  const encoders = spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 5000, windowsHide: true }).stdout ?? ''
  const webmCodec = /\blibvpx\s/.test(encoders) ? 'libvpx' : /\blibvpx-vp9\s/.test(encoders) ? 'libvpx-vp9' : null
  await t.test('WebM exposes its one-second duration without guessing a frame rate mode', { skip: !webmCodec && 'FFmpeg lacks libvpx' }, async () => {
    const file = join(directory, 'sample.webm')
    encode(['-f', 'lavfi', '-i', 'color=c=blue:s=64x32:r=5', '-frames:v', '5',
      '-c:v', webmCodec, '-deadline', 'realtime', '-cpu-used', '6', '-threads', '1', file])
    const webm = await probeMedia(file, options)
    assert.equal(webm.durationMs, 1000)
    assert.equal(webm.frameRateMode, 'unknown')
    assert.match(webm.containerFormat, /webm/)
  })

  await t.test('Matroska uses track timing when audio extends beyond video', async () => {
    const file = join(directory, 'longer-audio.mkv')
    encode(['-f', 'lavfi', '-i', 'color=c=green:s=64x48:r=10:d=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
      ...videoCodec, '-c:a', 'pcm_s16le', file])
    const clip = await probeMedia(file, options)
    assert.equal(clip.durationMs, 2000)
    assert.equal(clip.durationSource, 'video_stream')
    assert.ok(clip.warnings.includes('VIDEO_CONTAINER_DURATION_MISMATCH'))
    assert.ok(clip.warnings.includes('AUDIO_VIDEO_DURATION_MISMATCH'))
  })

  await t.test('attached cover art does not displace the video stream', async () => {
    const file = join(directory, 'cover.mp4')
    const cover = join(directory, 'cover.png')
    const base = join(directory, 'without-cover.mp4')
    colorFile(base)
    encode(['-f', 'lavfi', '-i', 'color=c=black:s=32x32', '-frames:v', '1', '-threads', '1', '-update', '1', cover])
    encode(['-i', base, '-i', cover, '-map', '0:v', '-map', '1:v', '-c', 'copy', '-disposition:v:1', 'attached_pic', file])
    const clip = await probeMedia(file, options)
    assert.equal(clip.videoCodec, 'mpeg4')
    assert.deepEqual([clip.width, clip.height], [64, 48])
  })

  await t.test('a VFR fixture stays unclassified and an input longer than 20 minutes is accepted', async () => {
    const vfrFile = join(directory, 'variable.mp4')
    encode(['-f', 'lavfi', '-i', 'color=c=black:s=32x32:r=30:d=1',
      '-vf', "select='eq(n,0)+eq(n,1)+eq(n,4)+eq(n,9)+eq(n,15)'", '-fps_mode', 'vfr', ...videoCodec, vfrFile])
    const vfr = await probeMedia(vfrFile, options)
    assert.equal(vfr.frameRateMode, 'unknown')
    assert.ok(vfr.durationMs > 0 && vfr.durationMs < 1000)
    const longFile = join(directory, 'long.mp4')
    colorFile(longFile, { size: '16x16', rate: '1', frames: '1202' })
    const long = await probeMedia(longFile, options)
    assert.equal(long.durationMs, 1_202_000)
  })

  await t.test('corrupt media, audio-only files and playlists give controlled errors', async () => {
    const corrupt = join(directory, 'broken.mp4')
    await writeFile(corrupt, 'synthetic damage')
    await assert.rejects(probeMedia(corrupt, options), { code: 'FFPROBE_FAILED' })
    const audio = join(directory, 'audio.m4a')
    encode(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1', '-c:a', 'aac', audio])
    await assert.rejects(probeMedia(audio, options), { code: 'MEDIA_NO_VIDEO_STREAM' })
    const playlist = join(directory, 'playlist.ffconcat')
    await writeFile(playlist, "ffconcat version 1.0\nfile 'ten.mp4'\n")
    await assert.rejects(probeMedia(playlist, options), { code: 'FFPROBE_FAILED' })
  })

  await t.test('a raw M4V stream without timing does not get an invented duration', async () => {
    const file = join(directory, 'elementary.m4v')
    colorFile(file, { format: 'm4v' })
    await assert.rejects(probeMedia(file, options), { code: 'MEDIA_DURATION_UNKNOWN' })
  })
})

test('paths, options, empty files, missing FFprobe and invalid JSON produce typed errors', async t => {
  const directory = await area(t)
  const source = join(directory, 'fixture.mp4')
  const empty = join(directory, 'empty.mp4')
  const folder = join(directory, 'folder.mp4')
  await writeFile(source, 'synthetic file')
  await writeFile(empty, '')
  await mkdir(folder)
  await assert.rejects(probeMedia(join(directory, 'missing.mp4')), { code: 'MEDIA_FILE_NOT_FOUND', systemCode: 'ENOENT' })
  await assert.rejects(probeMedia(empty), { code: 'MEDIA_EMPTY_FILE' })
  await assert.rejects(probeMedia(folder), { code: 'MEDIA_NOT_REGULAR_FILE' })
  for (const path of ['https://example.invalid/clip.mp4', 'file:///tmp/clip.mp4', '//example.invalid/folder/clip.mp4',
    '\\\\example.invalid\\share\\clip.mp4', 'concat:clip.mp4']) {
    await assert.rejects(probeMedia(path), { code: 'MEDIA_LOCAL_PATH_REQUIRED' })
  }
  await assert.rejects(probeMedia(source, { timeoutMs: 0 }), { code: 'MEDIA_INVALID_ARGUMENT' })
  await assert.rejects(probeMedia(source, { signal: {} }), { code: 'MEDIA_INVALID_ARGUMENT' })
  await assert.rejects(probeMedia(source, { ffprobePath: join(directory, 'missing-ffprobe') }),
    { code: 'FFPROBE_NOT_FOUND', systemCode: 'ENOENT' })
  // Node also implements "-v", but prints a version string instead of JSON.
  await assert.rejects(probeMedia(source, { ffprobePath: process.execPath }), { code: 'MEDIA_INVALID_JSON' })
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(probeMedia(source, { ffprobePath: join(directory, 'missing'), signal: controller.signal }),
    { code: 'FFPROBE_ABORTED' })
})

test('child runner preserves arguments, limits both output streams and sanitizes child errors', async () => {
  const args = ['-example', 'Юникод & пробелы']
  const output = await runFFprobe(process.execPath, ['-e', 'console.log(JSON.stringify(process.argv.slice(1)))', '--', ...args], processOptions)
  assert.deepEqual(JSON.parse(output), args)
  for (const stream of ['stdout', 'stderr']) {
    await assert.rejects(runFFprobe(process.execPath, ['-e', 'process.' + stream + '.write("x".repeat(4096))'], processOptions),
      { code: 'FFPROBE_OUTPUT_TOO_LARGE' })
  }
  await assert.rejects(runFFprobe(process.execPath, ['-e', 'console.error("private text"); process.exit(5)'], processOptions), error => {
    assert.ok(error instanceof MediaProbeError)
    assert.equal(error.code, 'FFPROBE_FAILED')
    assert.equal(error.exitCode, 5)
    assert.doesNotMatch(error.message, /private text/)
    assert.equal(error.cause, undefined)
    return true
  })
})

test('child runner terminates a stalled process on timeout and abort', { timeout: 8000 }, async t => {
  await assert.rejects(runFFprobe(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
    { ...processOptions, timeoutMs: 150 }), { code: 'FFPROBE_TIMEOUT' })

  const directory = await area(t)
  const marker = join(directory, 'child.pid')
  const controller = new AbortController()
  const pending = assert.rejects(runFFprobe(process.execPath, ['-e',
    'require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)', marker
  ], { ...processOptions, timeoutMs: 5000, signal: controller.signal }), { code: 'FFPROBE_ABORTED' })
  let pid
  try {
    for (let count = 0; count < 200 && !pid; count++) {
      const file = await readFile(marker, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error })
      pid = Number(file)
      if (!pid) await delay(10)
    }
    assert.ok(pid > 0, 'child started and recorded a PID')
  } finally {
    controller.abort()
  }
  await pending
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})
