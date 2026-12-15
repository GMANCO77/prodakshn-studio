import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { constants } from 'node:fs'
import { access, chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { analyzeReferenceMedia, readReferenceMediaMetadata, validateReport } from './index.mjs'
import { parseCutCandidates, runFFmpeg, sampleTargets } from './ffmpeg.mjs'
import { encodeReport, frameFilename, limits } from './report.mjs'

const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url))
const hasTools = ['ffmpeg', 'ffprobe'].every(tool => spawnSync(tool, ['-version'], { stdio: 'ignore' }).status === 0)
const requiredTools = hasTools ? false : 'Install FFmpeg and FFprobe for synthetic media tests'

function goodReport() {
  return {
    schemaVersion: 1,
    media: {
      durationMs: 12_000, displayWidth: 640, displayHeight: 360,
      frameRate: { numerator: 25, denominator: 1 }, hasAudio: false,
    },
    frames: [{ timeMs: 0, path: 'frames/000000.jpg' }, { timeMs: 4000, path: 'frames/004000.jpg' }],
    cutCandidatesMs: [4000, 8000],
    warnings: [],
  }
}

async function temporary(t) {
  const area = await mkdtemp(join(tmpdir(), 'workshop-reference-'))
  t.after(() => rm(area, { recursive: true, force: true }))
  return area
}

function build(output, args) {
  execFileSync('ffmpeg', [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-filter_threads', '1', '-filter_complex_threads', '1',
    ...args, '-threads', '1', output,
  ], { timeout: 15_000 })
}

function readVideo(filename) {
  return JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-f', 'image2', '-pattern_type', 'none',
    '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name',
    '-of', 'json', filename,
  ], { timeout: 5000, encoding: 'utf8' })).streams[0]
}

async function verifyBundle(output) {
  assert.deepEqual((await readdir(output)).sort(), ['frames', 'report.json'])
  const raw = await readFile(join(output, 'report.json'))
  assert.ok(raw.length <= limits.reportBytes)
  const report = JSON.parse(raw.toString())
  validateReport(report)
  assert.deepEqual(await readdir(join(output, 'frames')).then(names => names.sort()),
    report.frames.map(({ path }) => path.slice('frames/'.length)))
  for (const { path } of report.frames) {
    const filename = join(output, path)
    const info = await stat(filename)
    assert.ok(info.isFile() && info.size > 0 && info.size <= limits.frameBytes)
    const jpg = readVideo(filename)
    assert.equal(jpg.codec_name, 'mjpeg')
    assert.ok(Math.max(jpg.width, jpg.height) <= limits.frameSide)
  }
  assert.ok(!raw.includes(output))
  return report
}

function sceneClip(file) {
  build(file, [
    '-f', 'lavfi', '-i', 'color=black:size=640x360:rate=25:duration=4',
    '-f', 'lavfi', '-i', 'color=white:size=640x360:rate=25:duration=4',
    '-f', 'lavfi', '-i', 'color=blue:size=640x360:rate=25:duration=4',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0', '-an', '-c:v', 'mpeg4', '-q:v', '7',
  ])
}

async function mockExecutable(folder, script, name = 'ffmpeg-test') {
  const file = join(folder, name)
  await writeFile(file, '#!' + process.execPath + '\n' + script + '\n', { mode: 0o700 })
  return file
}

function runCli(args, tools = {}) {
  const env = { ...process.env }
  delete env.REFERENCE_MEDIA_FFPROBE_PATH
  delete env.REFERENCE_MEDIA_FFMPEG_PATH
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8', timeout: 20_000, env: { ...env, ...tools },
  })
}

function assertCliFailure(result, code) {
  assert.ifError(result.error)
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr.split('\n')[0], code)
}

test('v1 validator requires the known schema and permits additional fields', () => {
  const report = goodReport()
  report.extra = 'ignored metadata'
  report.media.displayHeight = null
  report.media.displayWidth = null
  report.media.frameRate = null
  assert.doesNotThrow(() => validateReport(report))
  for (const change of [
    r => { r.schemaVersion = 2 },
    r => { delete r.media.hasAudio },
    r => { r.media.durationMs = 0 },
    r => { r.media.durationMs = 300_001 },
    r => { r.media.displayWidth = -1 },
    r => { r.media.frameRate.denominator = 0 },
    r => { r.frames = [] },
    r => { r.frames[0].path = 'frames/../clip.jpg' },
    r => { r.frames[0].path = 'frames/000001.jpg' },
    r => { r.frames[0].timeMs = -1 },
    r => { r.frames[1].timeMs = r.media.durationMs },
    r => { r.frames.push(r.frames[1]) },
    r => { r.frames.reverse() },
    r => { r.cutCandidatesMs = [0] },
    r => { r.cutCandidatesMs = [8, 8] },
    r => { r.cutCandidatesMs = [2, r.media.durationMs] },
    r => { r.cutCandidatesMs = Array.from({ length: 129 }, (_, i) => i + 1) },
    r => { r.frames = Array.from({ length: 17 }, (_, i) => ({ timeMs: i, path: 'frames/' + frameFilename(i) })) },
    r => { r.warnings = ['some raw ffmpeg output'] },
  ]) {
    const broken = goodReport()
    change(broken)
    assert.throws(() => validateReport(broken), { code: 'INVALID_REPORT' })
  }
  assert.throws(() => encodeReport({ ...report, extra: 'x'.repeat(limits.reportBytes) }), { code: 'REPORT_TOO_LARGE' })
})

test('normalizes cut times and keeps at most 128 unique in-range candidates', () => {
  const output = [0, 300_000, -2, 3, 3, ...Array.from({ length: 150 }, (_, i) => i + 40)].reverse()
    .map((time, index) => 'frame:' + index + ' pts:' + time + ' pts_time:' + time / 1000 +
      '\nlavfi.scd.time=' + time / 1000).join('\n')
  const result = parseCutCandidates(output, 300_000)
  assert.equal(result.truncated, true)
  assert.equal(result.cutCandidatesMs.length, 128)
  assert.deepEqual(result.cutCandidatesMs.slice(0, 3), [3, 40, 41])
  assert.deepEqual(parseCutCandidates('', 1000), { cutCandidatesMs: [], truncated: false })
  assert.throws(() => parseCutCandidates('unrecognized output', 1000), { code: 'CUT_DETECTION_UNAVAILABLE' })
  assert.throws(() => parseCutCandidates(output + '\nframe:999 pts:99 pts_time:0.099', 1000),
    { code: 'CUT_DETECTION_UNAVAILABLE' })
})

test('sample targets cover the clip and incorporate cuts within the frame limit', () => {
  assert.deepEqual(sampleTargets(15, []), [0])
  assert.deepEqual(sampleTargets(12_000, [4000, 8000]), [0, 2000, 4000, 6000, 8000, 10_000])
  const cuts = Array.from({ length: 128 }, (_, i) => i * 2000 + 1)
  const targets = sampleTargets(300_000, cuts)
  assert.equal(targets.length, 16)
  assert.equal(targets[0], 0)
  assert.ok(targets.includes(262_500))
  assert.ok(targets.some(time => cuts.includes(time)))
  assert.equal(new Set(targets).size, targets.length)
  const sparse = sampleTargets(300_000, [41_000])
  assert.equal(sparse.length, limits.frames)
  assert.ok(sparse.includes(41_000))
  assert.equal(sparse.at(-1), 280_000)
})

test('CLI writes a portable v1 package for a synthetic 12 s three-shot clip', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'Тест & склейки.MP4')
  const output = join(area, 'пакет %06d & пробел')
  const unwantedLog = join(area, 'ffprobe.log')
  sceneClip(file)
  const result = runCli(['--input', file, '--out', output], { FFREPORT: 'file=' + unwantedLog + ':level=32' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, '')
  await assert.rejects(stat(unwantedLog), { code: 'ENOENT' })
  const report = await verifyBundle(output)
  assert.deepEqual(report.media, goodReport().media)
  assert.equal(report.cutCandidatesMs.length, 2)
  assert.ok(Math.abs(report.cutCandidatesMs[0] - 4000) <= 40)
  assert.ok(Math.abs(report.cutCandidatesMs[1] - 8000) <= 40)
  assert.deepEqual(report.warnings, [])
  for (const cutMs of report.cutCandidatesMs) {
    assert.ok(report.frames.some(({ timeMs }) => timeMs >= cutMs && timeMs <= cutMs + 40))
  }
  assert.ok(!(await readFile(join(output, 'report.json'), 'utf8')).includes(file))
})

test('rotates display metadata, keeps audio information and downsizes JPEGs', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const raster = join(area, 'raster.mp4')
  const rotated = join(area, 'rotated.mp4')
  build(raster, [
    '-f', 'lavfi', '-i', 'color=blue:size=1024x576:rate=25:duration=0.4',
    '-f', 'lavfi', '-i', 'sine=frequency=500:sample_rate=44100:duration=0.4',
    '-c:v', 'mpeg4', '-c:a', 'aac',
  ])
  build(rotated, ['-display_rotation', '90', '-i', raster, '-map', '0', '-c', 'copy'])
  const output = join(area, 'out')
  await analyzeReferenceMedia(rotated, output)
  const report = await verifyBundle(output)
  assert.equal(report.media.displayWidth, 576)
  assert.equal(report.media.displayHeight, 1024)
  assert.equal(report.media.hasAudio, true)
  assert.deepEqual(report.cutCandidatesMs, [])
  assert.ok(!report.warnings.includes('CUT_DETECTION_UNAVAILABLE'))
  assert.deepEqual(readVideo(join(output, report.frames[0].path)), { codec_name: 'mjpeg', width: 540, height: 960 })
})

test('JPEG extraction uses the same default video track as Media Probe', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'tracks.mp4')
  build(file, [
    '-f', 'lavfi', '-i', 'color=black:size=96x54:rate=25:duration=0.4',
    '-f', 'lavfi', '-i', 'color=white:size=64x48:rate=25:duration=0.4',
    '-map', '0:v', '-map', '1:v', '-disposition:v:0', '0', '-disposition:v:1', 'default', '-c:v', 'mpeg4',
  ])
  const output = join(area, 'out')
  const report = await analyzeReferenceMedia(file, output)
  assert.equal(report.media.displayWidth, 64)
  assert.equal(report.media.displayHeight, 48)
  assert.deepEqual(readVideo(join(output, report.frames[0].path)), { codec_name: 'mjpeg', width: 64, height: 48 })
})

test('frame names come from actual timestamps for a stream with VFR and a nonzero start', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'vfr.mp4')
  build(file, [
    '-f', 'lavfi', '-i', 'testsrc2=size=96x54:rate=25:duration=6',
    '-vf', "select='not(mod(n,3))+not(mod(n,5))',setpts=PTS+5/TB",
    '-fps_mode', 'vfr', '-c:v', 'mpeg4', '-video_track_timescale', '1000',
  ])
  const decoded = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', file,
  ], { timeout: 5000, encoding: 'utf8' })).frames.map(frame => Number(frame.best_effort_timestamp_time))
  assert.ok(decoded[0] >= 4.9)
  assert.ok(new Set(decoded.slice(1).map((time, index) => Math.round((time - decoded[index]) * 1000))).size > 1)
  const times = new Set(decoded.map(time => Math.round((time - decoded[0]) * 1000)))
  const output = join(area, 'out')
  await analyzeReferenceMedia(file, output)
  const report = await verifyBundle(output)
  assert.ok(report.frames.length >= 2)
  assert.equal(report.frames[0].timeMs, 0)
  assert.ok(report.frames.every(({ timeMs }) => times.has(timeMs)))
  assert.ok(report.cutCandidatesMs.every(timeMs => times.has(timeMs)))
})

test('metadata alone matches the synthetic fixture with no output files', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'fixture.mp4')
  sceneClip(file)
  assert.deepEqual(await readReferenceMediaMetadata(file), { media: goodReport().media, warnings: [] })
  assert.deepEqual(await readdir(area), ['fixture.mp4'])
})

test('the JS API refuses FFprobe file logging without changing its caller environment', async t => {
  const area = await temporary(t)
  const input = join(area, 'clip.mp4')
  const log = join(area, 'ffprobe.log')
  const moduleUrl = new URL('./index.mjs', import.meta.url).href
  await writeFile(input, 'test input')
  const script = [
    'import assert from "node:assert/strict"',
    'import { readReferenceMediaMetadata } from ' + JSON.stringify(moduleUrl),
    'const setting = process.env.FFREPORT',
    'await assert.rejects(readReferenceMediaMetadata(process.argv[1]), { code: "FFREPORT_NOT_ALLOWED" })',
    'assert.equal(process.env.FFREPORT, setting)',
  ].join('\n')
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script, '--', input], {
    env: { ...process.env, FFREPORT: 'file=' + log }, encoding: 'utf8', timeout: 5000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  await assert.rejects(stat(log), { code: 'ENOENT' })
})

test('enforces exact input size and duration limits before rendering', async t => {
  const area = await temporary(t)
  const file = join(area, 'sparse.mp4')
  await writeFile(file, '')
  await truncate(file, limits.inputBytes + 1)
  const missingProbe = join(area, 'missing-probe')
  await assert.rejects(readReferenceMediaMetadata(file, { ffprobePath: missingProbe }), { code: 'INPUT_TOO_LARGE' })

  await truncate(file, limits.inputBytes)
  const metadata = {
    format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2' },
    streams: [{
      index: 0, codec_type: 'video', width: 640, height: 360, avg_frame_rate: '25/1',
      duration_ts: 3_000_000, time_base: '1/10000',
    }],
  }
  const ffprobePath = await mockExecutable(area,
    'process.stdout.write(' + JSON.stringify(JSON.stringify(metadata)) + ')', 'allowed-probe')
  assert.equal((await readReferenceMediaMetadata(file, { ffprobePath })).media.durationMs, limits.durationMs)

  // One tenth of a millisecond over the limit still rounds to 300,000 ms.
  metadata.streams[0].duration_ts += 1
  const tooLong = await mockExecutable(area,
    'process.stdout.write(' + JSON.stringify(JSON.stringify(metadata)) + ')', 'long-probe')
  await assert.rejects(readReferenceMediaMetadata(file, { ffprobePath: tooLong }), { code: 'DURATION_TOO_LONG' })
})

test('rejects non-local paths, non-files and unexpected CLI arguments', async t => {
  const area = await temporary(t)
  const file = join(area, 'input.mp4')
  const output = join(area, 'out')
  await assert.rejects(readReferenceMediaMetadata(file), { code: 'INPUT_UNAVAILABLE' })
  await writeFile(file, '')
  await assert.rejects(readReferenceMediaMetadata(file), { code: 'INPUT_NOT_REGULAR_MEDIA' })
  const directory = join(area, 'folder.mp4')
  await mkdir(directory)
  await assert.rejects(readReferenceMediaMetadata(directory), { code: 'INPUT_NOT_REGULAR_MEDIA' })

  for (const input of ['https://example.invalid/clip.mp4', 'file:///clip.mp4', 'pipe:0', '//server/clip.mp4']) {
    assertCliFailure(runCli(['--input', input, '--out', output]), 'LOCAL_PATH_REQUIRED')
  }
  for (const args of [
    ['--input', file],
    ['--input', file, '--out', output, '--ffprobe-path', 'private-executable'],
    ['--input', file, '--out', output, '--input', 'private-extra'],
    ['--input', file, '--out', output, 'private-extra'],
    ['--input', file, '--out', output, '--'],
  ]) {
    const result = runCli(args)
    assertCliFailure(result, 'INVALID_ARGUMENT')
    assert.doesNotMatch(result.stderr, /private-/)
  }
  await assert.rejects(stat(output), { code: 'ENOENT' })
})

test('rejects playlists, non-MP4 containers, damage and audio-only input', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const output = join(area, 'out')
  const playlist = '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttps://example.invalid/private-segment.mp4\n#EXT-X-ENDLIST\n'
  await writeFile(join(area, 'playlist.m3u8'), playlist)
  await assert.rejects(readReferenceMediaMetadata(join(area, 'playlist.m3u8')), { code: 'MP4_REQUIRED' })
  const disguised = join(area, 'playlist.mp4')
  await writeFile(disguised, playlist)
  assertCliFailure(runCli(['--input', disguised, '--out', output]), 'FFPROBE_FAILED')

  const namedMp4 = join(area, 'mislabeled.mp4')
  build(namedMp4, ['-f', 'lavfi', '-i', 'color=black:size=16x16:rate=1:duration=1', '-c:v', 'mpeg4', '-f', 'matroska'])
  await assert.rejects(readReferenceMediaMetadata(namedMp4), { code: 'MP4_REQUIRED' })

  const quickTime = join(area, 'quicktime.mp4')
  build(quickTime, ['-f', 'lavfi', '-i', 'color=black:size=16x16:rate=1:duration=1', '-c:v', 'mpeg4', '-f', 'mov'])
  assertCliFailure(runCli(['--input', quickTime, '--out', output]), 'MP4_REQUIRED')

  const broken = join(area, 'private-broken.mp4')
  await writeFile(broken, 'synthetic damage')
  const failed = runCli(['--input', broken, '--out', output])
  assertCliFailure(failed, 'FFPROBE_FAILED')
  assert.doesNotMatch(failed.stderr, /private-broken|moov atom|synthetic damage/)

  const audio = join(area, 'audio.mp4')
  build(audio, ['-f', 'lavfi', '-i', 'sine=frequency=500:duration=0.2', '-c:a', 'aac'])
  await assert.rejects(readReferenceMediaMetadata(audio), { code: 'MEDIA_NO_VIDEO_STREAM' })
  assertCliFailure(runCli(['--input', audio, '--out', output]), 'MEDIA_NO_VIDEO_STREAM')
  await assert.rejects(stat(output), { code: 'ENOENT' })
})

test('rejects unreadable input without probing it', async t => {
  const area = await temporary(t)
  const file = join(area, 'private-input.mp4')
  const output = join(area, 'out')
  await writeFile(file, 'synthetic input')
  await chmod(file, 0)
  if (await access(file, constants.R_OK).then(() => true, () => false)) {
    t.skip('Current effective permissions allow reading the file despite its mode')
    return
  }
  const result = runCli(['--input', file, '--out', output], { REFERENCE_MEDIA_FFPROBE_PATH: join(area, 'missing-probe') })
  assertCliFailure(result, 'MEDIA_ACCESS_DENIED')
  assert.doesNotMatch(result.stderr, /private-input/)
  await assert.rejects(stat(output), { code: 'ENOENT' })
})

test('reports missing or non-executable trusted tools with safe stderr', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'fixture.mp4')
  sceneClip(file)
  const output = join(area, 'out')
  const args = ['--input', file, '--out', output]
  const missing = join(area, 'private-missing')
  const disabled = join(area, 'private-disabled')
  await writeFile(disabled, '', { mode: 0o600 })

  for (const [name, code] of [['REFERENCE_MEDIA_FFPROBE_PATH', 'FFPROBE'], ['REFERENCE_MEDIA_FFMPEG_PATH', 'FFMPEG']]) {
    for (const [path, expected] of [[missing, code + '_NOT_FOUND'], [disabled, code + '_NOT_EXECUTABLE'],
      ['https://example.invalid/private-override', 'INVALID_TOOL_PATH'], ['private-relative', 'INVALID_TOOL_PATH']]) {
      const result = runCli(args, { [name]: path })
      assertCliFailure(result, expected)
      assert.match(result.stderr, new RegExp(code))
      assert.doesNotMatch(result.stderr, /private-/)
      await assert.rejects(stat(output), { code: 'ENOENT' })
    }
  }
})

test('the CLI uses trusted binaries and exits with failure when probing produces metadata but no frames', async t => {
  const area = await temporary(t)
  const file = join(area, 'fixture & local.mp4')
  await writeFile(file, 'synthetic input for the probe stub')
  const ffprobe = await mockExecutable(area, [
    'const assert = require("node:assert/strict")',
    'const args = process.argv.slice(2)',
    'assert.equal(args[args.indexOf("-protocol_whitelist") + 1], "file")',
    'assert.equal(args[args.indexOf("-i") + 1], ' + JSON.stringify(await realpath(file)) + ')',
    'process.stderr.write("PRIVATE PROBE STDERR")',
    'process.stdout.write(JSON.stringify({',
    '  format: { format_name: "mov,mp4" },',
    '  streams: [{ index: 0, codec_type: "video", width: 640, height: 360, avg_frame_rate: "25/1", duration: "12" }]',
    '}))',
  ].join('\n'), 'trusted ffprobe')
  const ffmpeg = await mockExecutable(area, 'process.stderr.write("PRIVATE FFMPEG STDERR")', 'trusted ffmpeg')
  const output = join(area, 'out')
  const result = runCli(['--input', file, '--out', output], {
    REFERENCE_MEDIA_FFPROBE_PATH: ffprobe, REFERENCE_MEDIA_FFMPEG_PATH: ffmpeg,
  })
  assertCliFailure(result, 'NO_FRAMES')
  assert.equal(result.stderr, 'NO_FRAMES\n')
  await assert.rejects(stat(output), { code: 'ENOENT' })
})

test('a partial extraction can be retried and a subsequent run preserves the finished bundle', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'исходник с пробелом.mp4')
  const output = join(area, 'пакет для повтора')
  build(file, ['-f', 'lavfi', '-i', 'color=blue:size=64x48:rate=25:duration=0.2', '-c:v', 'mpeg4'])
  const ffmpegPath = await mockExecutable(area, [
    "const {writeFileSync} = require('node:fs')",
    "if (!process.argv.some(arg => arg.includes('scdet='))) {",
    "  writeFileSync('000000.jpg', 'partial'); process.stderr.write('PRIVATE STDERR'); process.exit(1)",
    "}",
  ].join('\n'))
  const args = ['--input', file, '--out', output]
  const failed = runCli(args, { REFERENCE_MEDIA_FFMPEG_PATH: ffmpegPath })
  assertCliFailure(failed, 'FFMPEG_FAILED')
  assert.equal(failed.stderr, 'FFMPEG_FAILED\n')
  await assert.rejects(stat(output), { code: 'ENOENT' })

  const retry = runCli(args)
  assert.equal(retry.status, 0, retry.stderr)
  const report = await verifyBundle(output)
  const reportPath = join(output, 'report.json')
  const framePath = join(output, report.frames[0].path)
  const before = await Promise.all([readFile(reportPath), readFile(framePath)])
  assertCliFailure(runCli(args), 'OUTPUT_EXISTS')
  assert.deepEqual(await Promise.all([readFile(reportPath), readFile(framePath)]), before)
})

test('a damaged video packet prevents publishing a package even with valid metadata', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'damaged-packet.mp4')
  const output = join(area, 'out')
  build(file, ['-f', 'lavfi', '-i', 'testsrc2=size=96x54:rate=10:duration=4', '-c:v', 'mpeg4', '-g', '1'])
  const { packets } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pos,size', '-of', 'json', file,
  ], { timeout: 5000, encoding: 'utf8' }))
  const packet = packets[Math.floor(packets.length / 2)]
  const pos = Number(packet.pos)
  const size = Number(packet.size)
  const data = await readFile(file)
  assert.ok(pos > 0 && size > 0 && pos + size < data.length)
  data.fill(0, pos, pos + size)
  await writeFile(file, data)

  assert.equal((await readReferenceMediaMetadata(file)).media.durationMs, 4000)
  assertCliFailure(runCli(['--input', file, '--out', output]), 'FFMPEG_FAILED')
  await assert.rejects(stat(output), { code: 'ENOENT' })
})

test('a JPEG with a frame header but no image data leaves no package', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const source = join(area, 'clip.mp4')
  const output = join(area, 'out')
  build(source, ['-f', 'lavfi', '-i', 'color=blue:size=64x48:rate=25:duration=0.2', '-c:v', 'mpeg4'])
  const ffmpegPath = await mockExecutable(area, [
    'const args = process.argv.slice(2)',
    'if (args.includes("-pattern_type")) {',
    '  process.exit(require("node:child_process").spawnSync("ffmpeg", args, { stdio: "inherit" }).status)',
    '}',
    'if (!args.some(arg => arg.includes("scdet="))) {',
    '  const headerOnly = Buffer.from("ffd8ffc0000b080004000403011100ffd9", "hex")',
    '  require("node:fs").writeFileSync("000000.jpg", headerOnly)',
    '}',
  ].join('\n'))

  const result = runCli(['--input', source, '--out', output], { REFERENCE_MEDIA_FFMPEG_PATH: ffmpegPath })
  assertCliFailure(result, 'INVALID_FRAME')
  assert.equal(result.stderr, 'INVALID_FRAME\n')
  await assert.rejects(stat(output), { code: 'ENOENT' })
})

test('a missing scene filter still yields usable frames with a stable warning', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'clip.mp4')
  build(file, ['-f', 'lavfi', '-i', 'color=blue:size=64x48:rate=25:duration=0.2', '-c:v', 'mpeg4'])
  const ffmpegPath = await mockExecutable(area, [
    "const args = process.argv.slice(2)",
    "if (args.some(arg => arg.includes('scdet='))) {",
    "  process.stdout.write('frame:0 pts:120 pts_time:0.12\\nlavfi.scd.time=0.12\\n', () => process.exit(1))",
    "} else {",
    "  process.exit(require('node:child_process').spawnSync('ffmpeg', args, { stdio: 'inherit' }).status)",
    "}",
  ].join('\n'))
  const output = join(area, 'out')
  await analyzeReferenceMedia(file, output, { ffmpegPath })
  const report = await verifyBundle(output)
  assert.deepEqual(report.cutCandidatesMs, [])
  assert.deepEqual(report.warnings, ['CUT_DETECTION_UNAVAILABLE'])
  assert.equal(report.frames.length, 1)
})

test('stops a stalled process and bounds its combined stdout and stderr', { timeout: 7000 }, async () => {
  await assert.rejects(runFFmpeg(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 120 }),
    { code: 'FFMPEG_TIMEOUT' })

  await assert.rejects(runFFmpeg(process.execPath, [
    '-e', 'process.stdout.write(Buffer.alloc(1_250_000)); process.stderr.write(Buffer.alloc(1_250_000))',
  ], { timeoutMs: 5000 }), { code: 'FFMPEG_OUTPUT_TOO_LARGE' })
})

test('empty extraction fails and an aborted extraction leaves no package', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'clip.mp4')
  build(file, ['-f', 'lavfi', '-i', 'color=blue:size=64x48:rate=25:duration=0.2', '-c:v', 'mpeg4'])
  const output = join(area, 'out')
  const empty = await mockExecutable(area, 'process.exit(0)')
  await assert.rejects(analyzeReferenceMedia(file, output, { ffmpegPath: empty }), { code: 'NO_FRAMES' })
  await assert.rejects(stat(output), { code: 'ENOENT' })

  await rm(empty)
  const hanging = await mockExecutable(area, [
    "if (process.argv.some(arg => arg.includes('scdet='))) process.exit(0)",
    "require('node:fs').writeFileSync('000000.jpg', 'partial')",
    "setInterval(() => {}, 1000)",
  ].join('\n'))
  const controller = new AbortController()
  const attempt = analyzeReferenceMedia(file, output, { ffmpegPath: hanging, signal: controller.signal })
  try {
    let generated = false
    for (let index = 0; index < 200 && !generated; index++) {
      generated = await stat(join(output, 'frames', '000000.jpg')).then(() => true, () => false)
      if (!generated) await delay(10)
    }
    assert.ok(generated)
  } finally {
    controller.abort('private cancellation reason')
    await assert.rejects(attempt, { code: 'ABORTED', message: 'ABORTED' })
  }
  await assert.rejects(stat(output), { code: 'ENOENT' })
})
