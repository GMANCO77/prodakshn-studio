import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { createDiagnostics } from '../apps/worker/diagnostics/logger.mjs'
import { captureToolLifecycle, observeRemotionProgress } from '../apps/worker/diagnostics/process-logs.mjs'
import { runWorker } from '../apps/worker/run.mjs'

const workspaceRoot = fileURLToPath(new URL('../../', import.meta.url))
const secretText = 'fixture-only transcript text'
const token = 'fixture-only worker credential'
const python = process.env.STUDIO_TEST_PYTHON || 'python3'
const available = (executable, args) => spawnSync(executable, args, { timeout: 5000, stdio: 'ignore' }).status === 0
const supported = process.platform !== 'win32' && available(python, ['-c', 'import hashlib; assert hasattr(hashlib, "file_digest")']) &&
  available('ffmpeg', ['-version']) && available('ffprobe', ['-version'])

async function temporary(t) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'studio-render-diagnostics-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

async function entries(directory) {
  const files = (await readdir(directory)).filter(name => name.endsWith('.jsonl')).sort()
  const data = await Promise.all(files.map(name => readFile(join(directory, name), 'utf8')))
  return data.join('').trim().split('\n').filter(Boolean).map(JSON.parse)
}

function event(events, name) {
  const found = events.find(item => item.event === name)
  assert.ok(found, 'Expected ' + name)
  return found
}

test('the structured pipe accepts bounded stage records and assigns only Worker context', async t => {
  const directory = await temporary(t)
  const log = createDiagnostics({ directory, level: 'TRACE', secrets: [token] })
  const context = { job_id: randomUUID(), attempt_id: randomUUID(), project_id: randomUUID() }
  const assetId = randomUUID()
  const pipe = new PassThrough()
  const finish = captureToolLifecycle(pipe, log, context)
  const closed = once(pipe, 'end')
  const line = JSON.stringify({ event: 'render.asset.failed', context: { job_id: randomUUID() }, duration_ms: 7,
    attributes: { asset_id: assetId, actual_sha256: 'b'.repeat(64), expected_sha256: 15,
      technical_reason: 'asset_missing', text: secretText, url: 'https://fixture.invalid/?token=secret',
      face_boxes: [[1, 2, 3, 4]], line: token }, error: { code: 'ENOENT', process_outcome: 'io_failed', message: token } })
  pipe.write(line.slice(0, 31))
  pipe.write(line.slice(31) + '\n')
  pipe.write('{"event":"render.timeline.segment","attributes":{"start_frame":2,"end_frame":5}}\n')
  pipe.write('{"event":"artifact.upload.completed","attributes":{"bytes":1}}\n')
  pipe.end('{"event":"render.timeline.segment","attributes":{"line":"' + 'z'.repeat(3000) + '"}}\n')
  await closed
  finish()
  await log.close()
  const events = await entries(directory)
  const asset = event(events, 'render.asset.failed')
  assert.equal(asset.job_id, context.job_id)
  assert.equal(asset.attempt_id, context.attempt_id)
  assert.equal(asset.asset_id, assetId)
  assert.equal(asset.error.code, 'ENOENT')
  assert.equal(asset.attributes.actual_sha256, 'b'.repeat(64))
  assert.equal(asset.attributes.expected_sha256, undefined)
  assert.equal(asset.duration_ms, 7)
  assert.equal(event(events, 'render.timeline.segment').attributes.end_frame, 5)
  assert.equal(events.some(item => item.event === 'artifact.upload.completed'), false)
  assert.equal(event(events, 'render.process.output_truncated').attributes.oversized_lines, 1)
  assert.doesNotMatch(JSON.stringify(events), /fixture-only|fixture\.invalid|face_boxes|zzzz/)
})

const fakeRemotion = [
  "const { readFileSync, writeFileSync } = require('node:fs')",
  "const { spawnSync } = require('node:child_process')",
  "if (process.env.STUDIO_WORKER_TOKEN || process.env.STUDIO_DRIVE_REFRESH_TOKEN) process.exit(90)",
  "const scenario = process.env.RENDER_FIXTURE",
  "if (scenario === 'remotion_failure') { console.error('invalid render'); process.exit(41) }",
  "if (scenario === 'missing_output') process.exit(0)",
  "if (scenario === 'cancelled') { writeFileSync(process.env.RENDER_READY, '1'); setInterval(() => {}, 1000) }",
  "else {",
  "const props = JSON.parse(readFileSync(process.argv[process.argv.indexOf('--props') + 1], 'utf8'))",
  "const frames = props.frames + (scenario === 'duration_mismatch' ? 12 : 0)",
  "const result = spawnSync('ffmpeg', ['-y','-v','error','-filter_threads','1','-f','lavfi','-i',",
  "'color=c=black:s=' + props.width + 'x' + props.height + ':r=' + props.fps,",
  "'-frames:v', String(frames), '-c:v', 'libx264', '-threads', '1', process.argv[5]], { stdio:'inherit' })",
  "process.exit(result.status ?? 1)",
  "}"
].join('\n')

async function fixture(t, scenario) {
  const area = await temporary(t)
  const root = join(area, 'repo')
  const media = join(area, 'media')
  const logDirectory = join(area, 'logs')
  const toolDir = join(root, 'tools')
  const cli = join(root, 'editor', 'node_modules', '@remotion', 'cli')
  const fonts = join(root, 'editor', 'public', 'styles', 'vox', 'fonts')
  const binaries = join(area, 'bin')
  const ready = join(area, 'ready')
  for (const path of [media, toolDir, cli, fonts, binaries]) await mkdir(path, { recursive: true })
  for (const name of ['cutlib.py', 'glossary.py', 'render_cut.py', 'studio_render.py', 'studio_worker_diagnostics.py']) {
    await copyFile(join(workspaceRoot, 'tools', name), join(toolDir, name))
  }
  await writeFile(join(cli, 'remotion-cli.js'), fakeRemotion)
  if (scenario === 'missing_result') await writeFile(join(toolDir, 'studio_render.py'), 'pass')
  if (scenario === 'bad_result') {
    await writeFile(join(toolDir, 'studio_render.py'),
      'import sys\nfrom pathlib import Path\nPath(sys.argv[3], "result.json").write_text("{invalid")\n')
  }
  for (const name of ['PlayfairDisplay.ttf', 'PlayfairDisplay-Italic.ttf']) await writeFile(join(fonts, name), 'fixture')
  if (scenario === 'ffmpeg_failure') {
    const path = join(binaries, 'ffmpeg')
    await writeFile(path, '#!/bin/sh\nexit 19\n')
    await chmod(path, 0o700)
  }
  if (scenario === 'vision_fallback') {
    const path = join(binaries, 'swiftc')
    await writeFile(path, '#!/bin/sh\nexit 20\n')
    await chmod(path, 0o700)
  }
  const assetFile = join(media, 'synthetic fixture.mp4')
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-filter_threads', '1', '-f', 'lavfi', '-i',
    'color=c=blue:s=64x48:r=30', '-frames:v', '6', '-c:v', 'libx264', '-threads', '1', assetFile])
  if (scenario === 'corrupt_source') await writeFile(assetFile, 'not a video')
  const bytes = await readFile(assetFile)
  if (scenario === 'missing_source') await rm(assetFile)
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'Render Diagnostics Fixture')
  git('config', 'user.email', 'fixture@example.invalid')
  git('add', 'tools')
  git('commit', '-qm', 'Synthetic render fixture')
  const engineReleaseId = git('rev-parse', 'HEAD')
  const asset = {
    id: randomUUID(), path: 'synthetic fixture.mp4', size: bytes.length,
    sha256: scenario === 'hash_mismatch' ? 'a'.repeat(64) : createHash('sha256').update(bytes).digest('hex')
  }
  const job = { id: randomUUID(), attemptId: randomUUID(), revisionId: randomUUID(), traceId: randomUUID(), profile: 'preview',
    revision: { engineReleaseId, schemaVersion: 1, projectId: randomUUID(), parentRevisionId: null,
      compositionId: 'studio-demo', sourceAssetId: asset.id, assets: [asset],
      cut: { segments: [{ start: 0.011, end: scenario === 'out_of_bounds' ? 0.5 : 0.101 }] },
      captions: [{ startMs: 20, endMs: 45, anchor: 'source', text: secretText },
        { startMs: 180, endMs: 190, anchor: 'source', text: secretText }],
      audioCues: [], inserts: scenario === 'vision_fallback' ? [
        { presetId: 'vox-big-number', startMs: 10, endMs: 60, text: '3', anchor: 'timeline', placement: 'auto' }
      ] : [] }
  }
  return {
    job, asset, logDirectory, ready, engineReleaseId,
    env: { PATH: binaries + ':' + process.env.PATH, PYTHONDONTWRITEBYTECODE: '1', RENDER_FIXTURE: scenario,
      RENDER_READY: ready, STUDIO_REPO_ROOT: root, STUDIO_MEDIA_ROOT: scenario === 'missing_root' ? join(area, 'unmounted') : media, STUDIO_URL: 'https://studio.fixture.invalid',
      STUDIO_WORKER_TOKEN: token, STUDIO_DRIVE_REFRESH_TOKEN: 'fixture-only refresh',
      STUDIO_WORKER_ALLOW_OTHER_OS: '1', STUDIO_PYTHON: python, STUDIO_WORKER_LOG_DIR: logDirectory,
      STUDIO_WORKER_LOG_LEVEL: 'TRACE' }
  }
}

async function worker(scenario, t, { cancel = false, brokenLogger = false } = {}) {
  const f = await fixture(t, scenario)
  const controller = new AbortController()
  const requests = []
  if (brokenLogger) await writeFile(f.logDirectory, 'unrelated diagnostic fixture')
  async function fetcher(url, options) {
    const target = new URL(url)
    const operation = target.pathname.split('/').at(-1)
    requests.push(operation)
    if (operation === 'claim') {
      assert.equal(target.hostname, 'studio.fixture.invalid')
      if (requests.length === 1) return Response.json({ job: f.job })
      controller.abort()
      return Response.json({})
    }
    if (operation === 'heartbeat') {
      assert.equal(cancel, true)
      return Response.json({ error: 'Lease expired' }, { status: 409 })
    }
    if (operation === 'upload') return Response.json({ signed: 'https://store.fixture.invalid/put' })
    if (operation === 'put') {
      assert.equal(target.hostname, 'store.fixture.invalid')
      for await (const chunk of options.body) assert.ok(chunk.length)
      return new Response()
    }
    if (operation === 'complete') {
      const result = JSON.parse(options.body)
      assert.deepEqual(Object.keys(result).sort(), ['attemptId', 'durationMs', 'sha256', 'size'])
      assert.equal(result.durationMs, 100)
    } else {
      assert.equal(operation, 'fail')
    }
    return Response.json({})
  }
  const wait = cancel ? async (ms, _, { signal }) => {
    assert.equal(ms, 15000)
    while (!await stat(f.ready).catch(() => null)) await delay(5, undefined, { signal })
  } : undefined
  await runWorker({ env: f.env, fetcher, shutdown: controller.signal, wait })
  if (brokenLogger) return { f, requests }
  return { f, requests, events: await entries(f.logDirectory) }
}

test('synthetic render stages correlate with the job and preserve the verified output contract',
  { timeout: 15000, skip: !supported && 'Python 3.11+, FFmpeg and FFprobe required' }, async t => {
    const { f, requests, events } = await worker('success', t)
    assert.deepEqual(requests, ['claim', 'upload', 'put', 'complete', 'claim'])
    for (const name of ['render.engine.started', 'render.assets.verify.completed', 'render.media.probed',
      'render.timeline.calculated', 'render.cut.ffmpeg.completed', 'render.cut.completed', 'render.captions.prepared',
      'render.inserts.prepared', 'render.remotion.completed', 'render.output.probed', 'render.output.validated',
      'render.result.read.completed', 'workspace.cleanup.completed']) {
      const row = event(events, name)
      assert.equal(row.job_id, f.job.id, name)
      assert.equal(row.attempt_id, f.job.attemptId, name)
      assert.equal(row.engine_release, f.engineReleaseId, name)
      assert.equal(row.revision_id, f.job.revisionId, name)
      assert.equal(row.trace_id, f.job.traceId, name)
    }
    const hash = event(events, 'render.asset.verified')
    assert.equal(hash.asset_id, f.asset.id)
    assert.equal(hash.attributes.actual_sha256, f.asset.sha256)
    const cut = event(events, 'render.timeline.calculated')
    assert.equal(cut.attributes.requested_duration_ms, 90)
    assert.equal(cut.attributes.calculated_duration_ms, 100)
    assert.equal(cut.attributes.duration_delta_ms, 10)
    assert.equal(event(events, 'render.timeline.segment').attributes.end_frame, 3)
    const subtitle = event(events, 'render.captions.prepared')
    assert.equal(subtitle.attributes.caption_count, 1)
    assert.equal(subtitle.attributes.dropped_event_count, 1)
    const output = event(events, 'render.output.validated')
    assert.equal(output.attributes.duration_tolerance_ms, 250)
    assert.match(output.attributes.actual_sha256, /^[a-f0-9]{64}$/)
    assert.ok(events.some(row => row.event === 'render.process.exited' && row.attributes.command === 'ffmpeg <studio cut>' &&
      row.attributes.exit_code === 0))
    assert.doesNotMatch(JSON.stringify(events), /fixture-only|fixture\.mp4|\.invalid|PlayfairDisplay/)
  })

test('errors stay associated with their actual render stage',
  { timeout: 45000, skip: !supported && 'Python 3.11+, FFmpeg and FFprobe required' }, async t => {
    for (const [scenario, name, reason, systemCode, exitCode] of [
      ['missing_source', 'render.asset.failed', 'asset_missing', 'ENOENT'],
      ['missing_root', 'render.assets.verify.failed', 'media_root_inaccessible', 'ENOENT'],
      ['hash_mismatch', 'render.asset.failed', 'asset_hash_mismatch'],
      ['corrupt_source', 'render.media.probe.failed', undefined, undefined, 1],
      ['out_of_bounds', 'render.timeline.invalid', 'segment_outside_source'],
      ['ffmpeg_failure', 'render.cut.ffmpeg.failed', undefined, undefined, 19],
      ['remotion_failure', 'render.remotion.failed', undefined, undefined, 41],
      ['missing_output', 'render.output.validation_failed', 'output_missing', 'ENOENT'],
      ['duration_mismatch', 'render.output.validation_failed', 'output_duration_mismatch'],
      ['missing_result', 'render.result.read.failed', 'result_missing', 'ENOENT'],
      ['bad_result', 'render.result.read.failed', 'result_invalid_json']
    ]) {
      await t.test(scenario, async child => {
        const { events, requests } = await worker(scenario, child)
        assert.deepEqual(requests, ['claim', 'fail', 'claim'])
        const failed = event(events, name)
        if (reason) assert.equal(failed.attributes.technical_reason, reason)
        if (systemCode) assert.equal(failed.error.code, systemCode)
        if (exitCode) assert.equal(failed.attributes.exit_code, exitCode)
        if (scenario === 'duration_mismatch') assert.equal(failed.attributes.duration_delta_ms, 400)
        assert.equal(events.some(row => row.event === 'render.output.validated'), false)
      })
    }
  })

test('Vision falls back without disrupting rendering and reports no geometry or captions in logs',
  { timeout: 15000, skip: !supported && 'Python 3.11+, FFmpeg and FFprobe required' }, async t => {
    const { events, requests } = await worker('vision_fallback', t)
    assert.deepEqual(requests, ['claim', 'upload', 'put', 'complete', 'claim'])
    const vision = event(events, 'render.vision.fallback')
    assert.equal(vision.attributes.vision_available, false)
    assert.equal(vision.attributes.technical_reason,
      process.platform === 'darwin' ? 'vision_compile_failed' : 'vision_platform_unsupported')
    const insert = event(events, 'render.insert.prepared')
    assert.equal(insert.attributes.technique_id, 'vox-big-number')
    assert.equal(insert.attributes.placement_strategy, 'center_fallback')
    assert.doesNotMatch(JSON.stringify(events), /fixture-only|face_boxes|"boxes"|"text"/)
  })

test('the Windows face finder answers with one list per frame and survives a broken file',
  { timeout: 20000, skip: process.platform !== 'win32' && 'Windows required' }, async t => {
    const area = await temporary(t)
    const blank = join(area, 'кадр 1.bmp')
    // A 64x64 grey 24-bit bitmap.
    const header = Buffer.alloc(54)
    header.write('BM')
    header.writeUInt32LE(54 + 64 * 64 * 3, 2)
    for (const [value, offset] of [[54, 10], [40, 14], [64, 18], [64, 22]]) header.writeUInt32LE(value, offset)
    header.writeUInt16LE(1, 26)
    header.writeUInt16LE(24, 28)
    await writeFile(blank, Buffer.concat([header, Buffer.alloc(64 * 64 * 3, 128)]))
    const broken = join(area, 'broken.jpg')
    await writeFile(broken, 'not an image')
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      join(workspaceRoot, 'tools', 'faces.ps1'), blank, broken, join(area, 'missing.jpg')], { encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), [[], [], []])
    assert.equal(result.stderr.match(/faces: /g).length, 2, 'the blank frame opens, the other two do not')
  })

test('losing a lease cancels the render child and prevents publication',
  { timeout: 15000, skip: !supported && 'Python 3.11+, FFmpeg and FFprobe required' }, async t => {
    const { events, requests } = await worker('cancelled', t, { cancel: true })
    assert.deepEqual(requests, ['claim', 'heartbeat', 'claim'])
    event(events, 'render.remotion.started')
    assert.equal(event(events, 'job.lease.lost').attributes.reason, 'lease_rejected')
    assert.equal(event(events, 'job.aborted').error.code, 'RENDER_CANCELLED')
    assert.ok(events.some(row => row.event === 'render.process.exited' && row.attributes.process_outcome === 'cancelled'))
    assert.equal(events.some(row => row.event === 'render.output.validated'), false)
  })

test('a blocked diagnostics sink does not block a synthetic render',
  { timeout: 15000, skip: !supported && 'Python 3.11+, FFmpeg and FFprobe required' }, async t => {
    const { requests, f } = await worker('success', t, { brokenLogger: true })
    assert.deepEqual(requests, ['claim', 'upload', 'put', 'complete', 'claim'])
    assert.equal(await readFile(f.logDirectory, 'utf8'), 'unrelated diagnostic fixture')
  })

test('Remotion progress accepts only counts consistent with the current render and limits the rate', async t => {
  const directory = await temporary(t)
  const log = createDiagnostics({ directory, level: 'TRACE' })
  let now = 0
  const progress = observeRemotionProgress(log, {}, () => now)
  assert.equal(progress.output('Rendered 2/5'), false)
  progress.stage({ event: 'render.remotion.started', attributes: { frame_count: 5 } })
  assert.equal(progress.output('Rendered 2/7'), false)
  assert.equal(progress.output('Rendered 6/5'), false)
  assert.equal(progress.output('Rendered 1/5'), true)
  assert.equal(progress.output('Rendered 2/5'), true)
  now = 1000
  assert.equal(progress.output('Rendered 3/5, time remaining: 1s'), true)
  assert.equal(progress.output('Rendered 5/5'), true)
  progress.stage({ event: 'render.remotion.completed' })
  assert.equal(progress.output('Rendered 5/5'), false)
  await log.close()
  assert.deepEqual((await entries(directory)).map(item => item.attributes.rendered_frames), [1, 3, 5])
})

test('Python process telemetry retains native launch errors and timeout codes',
  { timeout: 5000, skip: !supported && 'Python 3.11+ required' }, async t => {
    const directory = await temporary(t)
    const log = createDiagnostics({ directory })
    const script = [
      'from studio_worker_diagnostics import observe',
      'import subprocess, sys',
      'try:',
      '    observe("swiftc", subprocess.run, [sys.executable, "-c", "import time; time.sleep(2)"], timeout=0.05, check=True)',
      'except subprocess.TimeoutExpired:',
      '    pass',
      'try:',
      '    observe("ffprobe-video", subprocess.run, ["./missing-synthetic-executable"], check=True)',
      'except FileNotFoundError:',
      '    pass',
    ].join('\n')
    const child = spawn(python, ['-c', script], { cwd: join(workspaceRoot, 'tools'),
      env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1', STUDIO_RENDER_DIAGNOSTICS_FD: '3' },
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'] })
    const finish = captureToolLifecycle(child.stdio[3], log, { job_id: randomUUID() })
    const [code] = await once(child, 'close')
    assert.equal(code, 0)
    finish()
    await log.close()
    const failures = (await entries(directory)).filter(row => row.event === 'render.process.failed')
    assert.deepEqual(failures.map(row => [row.attributes.process_outcome, row.error.code]), [
      ['timed_out', 'ETIMEDOUT'], ['executable_missing', 'ENOENT']
    ])
    assert.equal(new Set(failures.map(row => row.attributes.emitter_pid)).size, 1)
    assert.ok(failures[0].attributes.emitter_pid > 0)
  })
