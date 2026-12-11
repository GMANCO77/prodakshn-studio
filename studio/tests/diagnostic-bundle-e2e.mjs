import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDiagnosticBundler } from '../apps/worker/diagnostics/diagnostic-bundle.mjs'

const [sourceCheckout, renderCheckout, destination] = process.argv.slice(2)
if (!sourceCheckout || !renderCheckout || !destination) {
  throw new Error('Expected the IL-02 checkout, IL-04 checkout and an existing example output directory')
}

const load = (checkout, module) => import(pathToFileURL(join(checkout, 'studio/apps/worker', module)))
const [sourceLogger, renderLogger, { verifyPendingSource }, { renderEvent }] = await Promise.all([
  load(sourceCheckout, 'diagnostics/logger.mjs'), load(renderCheckout, 'diagnostics/logger.mjs'),
  load(sourceCheckout, 'source-check.mjs'), load(renderCheckout, 'diagnostics/render-events.mjs')
])
const out = await realpath(destination)
const root = await mkdtemp(join(await realpath(tmpdir()), 'studio-bundle-e2e-'))
const logs = join(root, 'logs')
const syntheticMedia = join(root, 'test-media')
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const project = id(1)
const job = id(2)
const attempt = id(3)
const release = 'a'.repeat(40)
const time = '2026-12-10T12:00:00.000Z'
const clock = () => new Date(time)
const shasum = data => createHash('sha256').update(data).digest('hex')

try {
  await mkdir(logs, { mode: 0o700 })
  await mkdir(syntheticMedia, { mode: 0o700 })
  const log = sourceLogger.createDiagnostics({ directory: logs, clock })
  log.setEngineRelease(release)
  const reported = []
  try {
    await verifyPendingSource(syntheticMedia, async (type, body) => reported.push({ type, ...body }), {
      projectId: project, attemptId: attempt,
      asset: { id: id(4), path: 'scratch-incidence/never-created.mp4', size: 1024, sha256: 'b'.repeat(64) }
    }, { log })
  } finally {
    assert.equal(await log.close(), true)
  }
  assert.ok(reported.some(row => row.type === 'source-report' && row.result === 'waiting'))

  const render = renderLogger.createDiagnostics({ directory: logs, clock: () => new Date(clock().getTime() + 1000) })
  render.setEngineRelease(release)
  const context = { project_id: project, job_id: job, attempt_id: attempt }
  try {
    render.emit('INFO', 'job.accepted', { context })
    renderEvent(render, context, { event: 'render.media.probed', attributes: {
      duration_source: 'container', media_duration_ms: 2090, frame_rate_num: 30, frame_rate_den: 1
    } })
    renderEvent(render, context, { event: 'render.timeline.calculated', attributes: {
      requested_duration_ms: 2001, calculated_duration_ms: 2000, duration_delta_ms: -1
    } })
    renderEvent(render, context, { event: 'render.remotion.started', attributes: { frame_count: 60, width: 1280, height: 720 } })
    renderEvent(render, context, { event: 'render.remotion.failed', duration_ms: 42, error: {
      process_outcome: 'exit_nonzero', code: 'RENDER_EXIT', exit_code: 1
    } })
    render.emit('DEBUG', 'render.process.output', { context, attributes: {
      process: 'python', stream: 'stderr', line: 'Remotion error at /Users/Example/private-path.json'
    } })
    render.emit('ERROR', 'job.failed', { context })
  } finally {
    assert.equal(await render.close(), true)
  }

  let healthCalls = 0
  const bundle = createDiagnosticBundler({ diagnosticsRoot: logs, outputRoot: out }, {
    now: clock, collectHealth: async () => {
      healthCalls++
      return {
        schema_version: 1, component: 'worker', collected_at: time, collection_status: 'complete',
        system: { platform: 'darwin', architecture: 'arm64', macos_version: '26.1', kernel_version: '25.1.0' },
        memory: { total_bytes: 8589934592, pressure: 'normal' },
        dependencies: { node: { status: 'ok', version: '22.12.0' } },
        repository: { status: 'ok', commit: 'c'.repeat(40), engine_release: 'd'.repeat(40) }
      }
    }
  })
  const window = { projectId: project, attemptId: attempt, from: '2026-12-10T12:00:00Z', to: '2026-12-10T12:01:00Z' }
  const without = await bundle({ ...window, jobId: job, outputPath: 'il06-synthetic-logs.zip' })
  assert.equal(healthCalls, 0)
  assert.ok(!without.manifest.files.some(file => file.path === 'system-health.json'))
  assert.ok(!without.manifest.files.some(file => file.path === 'logs/source-checks.jsonl'))
  const withHealth = await bundle({ ...window, outputPath: 'il06-synthetic-incident.zip', includeSystemHealth: true })
  assert.equal(healthCalls, 1)
  const read = (file, entry) => execFileSync('/usr/bin/unzip', ['-p', file, entry])
  const rows = (file, entry) => read(file, entry).toString('utf8').trim().split('\n').map(JSON.parse)
  const sourceRows = rows(withHealth.outputPath, 'logs/source-checks.jsonl')
  const renderRows = rows(withHealth.outputPath, 'logs/render-events.jsonl')
  assert.ok(sourceRows.some(row => row.event === 'source.check.resolved' &&
    row.attributes.source_reason === 'SOURCE_NOT_FOUND' && row.error?.code === 'ENOENT'))
  assert.ok(renderRows.some(row => row.event === 'render.remotion.failed' &&
    row.attributes.process_outcome === 'exit_nonzero' && row.error.code === 'RENDER_EXIT' && row.job_id === job))
  const media = renderRows.find(row => row.event === 'render.media.probed')
  assert.equal(media.attributes.duration_source, 'container')
  assert.equal(media.attributes.media_duration_ms, 2090)
  const timing = renderRows.find(row => row.event === 'render.timeline.calculated')
  assert.equal(timing.attributes.requested_duration_ms, 2001)
  assert.equal(timing.attributes.calculated_duration_ms, 2000)
  assert.equal(timing.attributes.duration_delta_ms, -1)
  const versions = JSON.parse(read(withHealth.outputPath, 'versions.json'))
  assert.equal(versions.engine_release, release)
  assert.equal(versions.system_health_engine_release, 'd'.repeat(40))
  assert.equal(rows(withHealth.outputPath, 'timeline.jsonl').length, withHealth.manifest.event_counts.included)

  for (const result of [without, withHealth]) {
    execFileSync('/usr/bin/unzip', ['-tqq', result.outputPath])
    for (const { path, sha256, size_bytes } of result.manifest.files) {
      const data = read(result.outputPath, path)
      assert.equal(data.length, size_bytes)
      assert.equal(shasum(data), sha256)
      assert.doesNotMatch(data.toString('utf8'), /scratch-incidence|never-created|private-path|\/Users\//)
    }
    console.log(JSON.stringify({ file: result.outputPath.split('/').at(-1), bytes: result.sizeBytes,
      entries: result.manifest.files.length + 1, events: result.manifest.event_counts.included }))
  }
} finally {
  await rm(root, { recursive: true, force: true })
}
