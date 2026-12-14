import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { analyzeReferenceMedia, validateReport } from './index.mjs'
import { parseCutCandidates, sampleTargets } from './ffmpeg.mjs'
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
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name',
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

async function mockExecutable(folder, script) {
  const file = join(folder, 'ffmpeg-test')
  await writeFile(file, '#!' + process.execPath + '\n' + script + '\n', { mode: 0o700 })
  return file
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
    .map((time, index) => 'frame:' + index + ' pts:' + time + ' pts_time:' + time / 1000).join('\n')
  const result = parseCutCandidates(output, 300_000)
  assert.equal(result.truncated, true)
  assert.equal(result.cutCandidatesMs.length, 128)
  assert.deepEqual(result.cutCandidatesMs.slice(0, 3), [3, 40, 41])
  assert.deepEqual(parseCutCandidates('', 1000), { cutCandidatesMs: [], truncated: false })
  assert.throws(() => parseCutCandidates('unrecognized output', 1000), { code: 'CUT_DETECTION_UNAVAILABLE' })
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
})

test('CLI writes a portable v1 package for a synthetic 12 s three-shot clip', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'Тест & склейки.MP4')
  const output = join(area, 'пакет %06d & пробел')
  sceneClip(file)
  const result = spawnSync(process.execPath, [cli, '--input', file, '--out', output], { encoding: 'utf8', timeout: 20_000 })
  assert.equal(result.status, 0, result.stderr)
  const report = await verifyBundle(output)
  assert.deepEqual(report.media, goodReport().media)
  assert.equal(report.cutCandidatesMs.length, 2)
  assert.ok(Math.abs(report.cutCandidatesMs[0] - 4000) <= 40)
  assert.ok(Math.abs(report.cutCandidatesMs[1] - 8000) <= 40)
  assert.deepEqual(report.warnings, [])
  assert.ok(report.frames.some(frame => frame.timeMs >= 8000))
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
})

test('rejects oversized, unsupported, and damaged inputs without a partial package', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const output = join(area, 'out')
  const large = join(area, 'sparse.mp4')
  await writeFile(large, '')
  await truncate(large, limits.inputBytes + 1)
  await assert.rejects(analyzeReferenceMedia(large, output), { code: 'INPUT_TOO_LARGE' })
  await assert.rejects(analyzeReferenceMedia('https://example.invalid/example.mp4', output), { code: 'LOCAL_PATH_REQUIRED' })

  const tooLong = join(area, 'long.mp4')
  build(tooLong, ['-f', 'lavfi', '-i', 'color=black:size=16x16:rate=1:duration=301', '-c:v', 'mpeg4'])
  await assert.rejects(analyzeReferenceMedia(tooLong, output), { code: 'DURATION_TOO_LONG' })

  const namedMp4 = join(area, 'mislabeled.mp4')
  build(namedMp4, ['-f', 'lavfi', '-i', 'color=black:size=16x16:rate=1:duration=1', '-c:v', 'mpeg4', '-f', 'matroska'])
  await assert.rejects(analyzeReferenceMedia(namedMp4, output), { code: 'MP4_REQUIRED' })

  const broken = join(area, 'private-broken.mp4')
  await writeFile(broken, 'synthetic damage')
  const failed = spawnSync(process.execPath, [cli, '--input', broken, '--out', output], { encoding: 'utf8', timeout: 20_000 })
  assert.notEqual(failed.status, 0)
  assert.doesNotMatch(failed.stderr, /private-broken|moov atom|synthetic damage/)
  await assert.rejects(stat(output), { code: 'ENOENT' })
})

test('preserves an existing output and removes only newly created partial bundles', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'clip.mp4')
  build(file, ['-f', 'lavfi', '-i', 'color=blue:size=64x48:rate=25:duration=0.2', '-c:v', 'mpeg4'])
  const existing = join(area, 'existing')
  await mkdir(existing)
  await writeFile(join(existing, 'report.json'), 'unchanged')
  await assert.rejects(analyzeReferenceMedia(file, existing), { code: 'OUTPUT_EXISTS' })
  assert.equal(await readFile(join(existing, 'report.json'), 'utf8'), 'unchanged')
  const partial = join(area, 'partial')
  const ffmpegPath = await mockExecutable(area, [
    "const {writeFileSync} = require('node:fs')",
    "if (!process.argv.some(arg => arg.includes('scdet='))) {",
    "  writeFileSync('000000.jpg', 'partial'); process.stderr.write('PRIVATE STDERR'); process.exit(1)",
    "}",
  ].join('\n'))
  await assert.rejects(analyzeReferenceMedia(file, partial, { ffmpegPath }), { code: 'FFMPEG_FAILED', message: 'FFMPEG_FAILED' })
  await assert.rejects(stat(partial), { code: 'ENOENT' })
  assert.equal(await readFile(join(existing, 'report.json'), 'utf8'), 'unchanged')
})

test('a missing scene filter still yields usable frames with a stable warning', { skip: requiredTools }, async t => {
  const area = await temporary(t)
  const file = join(area, 'clip.mp4')
  build(file, ['-f', 'lavfi', '-i', 'color=blue:size=64x48:rate=25:duration=0.2', '-c:v', 'mpeg4'])
  const ffmpegPath = await mockExecutable(area, [
    "const args = process.argv.slice(2)",
    "if (args.some(arg => arg.includes('scdet='))) { process.stderr.write('PRIVATE STDERR'); process.exit(1) }",
    "process.exit(require('node:child_process').spawnSync('ffmpeg', args, { stdio: 'inherit' }).status)",
  ].join('\n'))
  const output = join(area, 'out')
  await analyzeReferenceMedia(file, output, { ffmpegPath })
  const report = await verifyBundle(output)
  assert.deepEqual(report.cutCandidatesMs, [])
  assert.deepEqual(report.warnings, ['CUT_DETECTION_UNAVAILABLE'])
  assert.equal(report.frames.length, 1)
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
