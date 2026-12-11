import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, link, lstat, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { assertDirectory, checkAbort, codeOf, timeOrder } from './bundle-records.mjs'

const processLimit = 128 * 1024
const metadataAllowance = 8 * 1024
const zipCommand = '/usr/bin/zip'
const json = value => JSON.stringify(value) + '\n'
const bytes = value => Buffer.byteLength(value)
const warning = item => item.record.level === 'ERROR' || item.record.level === 'WARN'

function processLine({ record }) {
  const { event_id, session_id, sequence, timestamp, project_id, job_id, attempt_id, attributes } = record
  return json({ timestamp, event_id, session_id, sequence, project_id, job_id, attempt_id,
    stream: attributes.stream, line: attributes.line })
}

function shorten(values, limit = 16) {
  return values.length <= limit ? values.join(', ') : values.slice(0, limit).join(', ') + ' …'
}

function versionData(selected, health) {
  const releases = new Map()
  for (const { record } of selected) {
    if (record.engine_release) {
      const sha = record.engine_release.toLowerCase()
      releases.set(sha, 1 + (releases.get(sha) ?? 0))
    }
  }
  return {
    engine_release: releases.size === 1 ? releases.keys().next().value : null,
    event_engine_releases: [...releases].sort(([a], [b]) => a < b ? -1 : 1).slice(0, 32)
      .map(([sha, events]) => ({ sha, events })),
    event_engine_release_count: releases.size,
    events_without_engine_release: selected.filter(item => !item.record.engine_release).length,
    ...(health && { system_health_engine_release: health.repository?.engine_release ?? null,
      system_health_commit: health.repository?.commit ?? null, system_health_collected_at: health.collected_at })
  }
}

function summary(manifest, items, versions) {
  const { created_at, scope, engine_release, sources, missing_sources, event_counts, scan, truncated } = manifest
  const codes = [...new Set(items.flatMap(({ record }) => [
    record.error?.code, record.attributes.source_reason, record.attributes.technical_reason, codeOf(record)
  ]).filter(code => code !== undefined).map(String))].sort()
  const salient = items.filter(item => warning(item) || /\.(?:started|failed|completed|resolved|accepted|validated)$/.test(item.record.event))
  const major = salient.filter(warning)
  const steps = [...new Set([...major, ...salient])].slice(0, 12).sort(timeOrder).map(({ record }) => {
    const code = codeOf(record)
    const phase = record.attributes.source_step ?? record.attributes.technical_reason
    return '- ' + [record.timestamp, record.level, record.event, phase, code].filter(x => x !== undefined).join(' · ')
  })
  const scopeLine = (key, label) => {
    const ids = [...new Set(items.map(item => item.record[key]).filter(Boolean))].sort()
    return '- ' + label + ' — ' + (scope[key] ?? (ids.length ? shorten(ids, 4) : 'сведений нет'))
  }
  const limits = [
    'Порядок по записанному UTC, затем по session_id и sequence. Часы между сеансами могут расходиться.',
    'События относятся к выбранному периоду. Системный снимок, если включён, описывает момент экспорта.',
    'Файлы с данными ограничены разрешёнными полями диагностики. Наличие события само по себе не доказывает первопричину.'
  ]
  if (truncated) limits.push('Экспорт неполный. Причины указаны в manifest.json.')
  if (scan.clock_disagreement) limits.push('Замечено расхождение timestamp и sequence внутри сеанса.')
  if (scan.incomplete_final_lines) limits.push('Пропущены незавершённые последние строки: ' + scan.incomplete_final_lines + '.')
  if (scan.malformed_lines) limits.push('Повреждённые или неподдерживаемые по схеме записи: ' + scan.malformed_lines + '.')
  if (manifest.collection_errors.length) limits.push('Ошибки сбора перечислены в manifest.json.')
  return [
    '# Диагностика Mac Worker', '', '- Сформировано — ' + created_at,
    '- Период (UTC, включительно) — ' + scope.from + ' — ' + scope.to,
    '- Версия формата — ' + manifest.schema_version,
    '- Версия движка в событиях — ' + (engine_release ?? (versions.event_engine_release_count > 1
      ? 'несколько версий, см. versions.json' : 'сведений нет')),
    scopeLine('project_id', 'Проект'), scopeLine('job_id', 'Задание'), scopeLine('attempt_id', 'Попытка'),
    '- Событий — ' + event_counts.included + ' из ' + event_counts.matched,
    '- WARN — ' + event_counts.included_by_level.WARN + ' из ' + event_counts.matched_by_level.WARN,
    '- ERROR — ' + event_counts.included_by_level.ERROR + ' из ' + event_counts.matched_by_level.ERROR,
    '- Коды, видимые в архиве — ' + (codes.length ? shorten(codes) : 'сведений нет'),
    '', '## Доступные источники', '',
    ...(sources.length ? sources.map(source => '- ' + source.id + ' — ' + source.status) : ['- Сведений нет']),
    '', '## Недоступные данные', '',
    ...(missing_sources.length ? missing_sources.map(source => '- ' + source.id + ' — ' + source.reason) : ['- Для выбранной области отсутствующих источников не отмечено']),
    '', '## Значимые события', '', ...(steps.length ? steps : ['- Сведений нет']), '',
    '## Ограничения', '', ...limits.map(limit => '- ' + limit), ''
  ].join('\n')
}

function makeFile(path, contentType, source, value, truncated = false) {
  return { path, content_type: contentType, source, value, truncated }
}

function reportEntries({ selected, collected, scope, createdAt, bundleId, health, healthReason, maxBytes, workLimit, selectionLimited }) {
  const items = [...selected].sort(timeOrder)
  const { stats, counts, groupCounts, outputCounts } = collected
  const included = Object.fromEntries(Object.keys(counts).map(level => [level, 0]))
  const files = []
  const sources = []
  const missing = []
  const addSource = (id, matching, found, unavailableReason) => {
    if (found) sources.push({ id, status: 'included', events: found })
    else missing.push({ id, reason: matching ? 'bundle_limit' : unavailableReason })
  }
  const log = (path, group, matching) => {
    const found = items.filter(item => item.group === group)
    addSource(group, matching, found.length, !stats.read_files && collected.source !== 'available'
      ? collected.source : 'no_matching_events')
    if (found.length) files.push(makeFile(path, 'application/x-ndjson', group, found.map(item => item.line).join(''),
      found.length < matching || stats.scan_limited || stats.inventory_limited))
  }
  if (stats.read_files) sources.push({ id: 'worker-jsonl', status: 'read', files: stats.read_files })
  else missing.push({ id: 'worker-jsonl', reason: collected.source })
  log('logs/worker.jsonl', 'worker', groupCounts.worker)
  log('logs/source-checks.jsonl', 'source-checks', groupCounts['source-checks'])
  log('logs/render-events.jsonl', 'render-events', groupCounts['render-events'])
  for (const [processName, matching] of Object.entries(outputCounts)) {
    const found = items.filter(item => item.output === processName)
    const id = 'process-' + processName
    addSource(id, matching, found.length, 'no_matching_output')
    if (found.length) files.push(makeFile('logs/processes/' + processName + '.log', 'application/x-ndjson', id,
      found.map(item => item.processLine).join(''), found.length < matching))
  }
  if (health) {
    sources.push({ id: 'system-health', status: health.collection_status })
    files.push(makeFile('system-health.json', 'application/json', 'system-health', json(health)))
  } else missing.push({ id: 'system-health', reason: healthReason })

  for (const item of items) included[item.record.level]++
  const matched = Object.values(counts).reduce((total, count) => total + count, 0)
  const versions = versionData(items, health)
  const scanIncomplete = stats.scan_limited || stats.inventory_limited || stats.skipped_files > 0 ||
    stats.changed_files > 0 || stats.oversized_lines > 0 || stats.incomplete_final_lines > 0 ||
    stats.malformed_lines > 0 || stats.unsupported_events > 0
  if (items.length) files.push(makeFile('timeline.jsonl', 'application/x-ndjson', 'worker-jsonl',
    items.map(item => item.line).join(''), items.length < matched || scanIncomplete))
  const issues = items.filter(warning)
  if (issues.length) files.push(makeFile('errors.json', 'application/json', 'timeline', json(issues.map(item => item.record)),
    issues.length < counts.ERROR + counts.WARN || scanIncomplete))
  if (versions.event_engine_release_count || health) {
    files.push(makeFile('versions.json', 'application/json', 'timeline-and-system-health', json(versions),
      versions.event_engine_release_count > 32))
  }
  const truncated = items.length < matched || scanIncomplete || healthReason === 'bundle_limit' ||
    versions.event_engine_release_count > 32
  const manifest = {
    schema_version: 1, bundle_id: bundleId, created_at: createdAt, scope, engine_release: versions.engine_release,
    sources, missing_sources: missing, event_counts: {
      matched, included: items.length, matched_by_level: counts, included_by_level: included
    },
    limits: { max_archive_bytes: maxBytes, max_working_bytes: workLimit, max_process_bytes_each: processLimit,
      candidate_limit_reached: selectionLimited },
    scan: stats, truncated, collection_errors: [
      ...collected.errors, ...(healthReason === 'snapshot_failed' ? [{ source: 'system-health', code: healthReason }] : [])
    ]
  }
  const report = makeFile('SUMMARY.md', 'text/markdown', 'bundle-summary', summary(manifest, items, versions))
  files.unshift(report)
  manifest.files = files.map(({ path, content_type, source, value, truncated }) => ({
    path, content_type, source, size_bytes: bytes(value), sha256: createHash('sha256').update(value).digest('hex'), truncated
  }))
  files.unshift(makeFile('manifest.json', 'application/json', 'bundle-index', json(manifest)))
  const upperBound = 128 + files.reduce((total, file) => total + bytes(file.value) + 128 + 2 * bytes(file.path), 0)
  return { files, manifest, upperBound }
}

function rankOf(entry, related) {
  if (entry.record.level === 'ERROR') return 0
  if (entry.record.level === 'WARN') return 1
  if (!entry.output && entry.correlations.some(id => related.has(id))) return 2
  if (!entry.output) return 3
  return 4
}

export function selectBundle({ candidates, conservative = false, ...options }) {
  const workLimit = options.maxBytes + (conservative ? 0 : metadataAllowance)
  options.workLimit = workLimit
  const related = new Set(candidates.filter(warning).flatMap(item => item.correlations))
  const ordered = candidates.sort((a, b) => rankOf(a, related) - rankOf(b, related) ||
    b.time - a.time || timeOrder(a, b))
  const empty = reportEntries({ ...options, selected: [], health: null })
  const selected = []
  let remaining = workLimit - empty.upperBound - 512
  const processBytes = { ffmpeg: 0, python: 0, remotion: 0 }
  for (const item of ordered) {
    if (item.output) {
      item.processLine = processLine(item)
      if (processBytes[item.output] + bytes(item.processLine) > processLimit) continue
    }
    const cost = bytes(item.line) * (warning(item) ? 3 : 2) + (item.output ? bytes(item.processLine) : 0)
    if (cost > remaining) continue
    remaining -= cost
    selected.push(item)
    if (item.output) processBytes[item.output] += bytes(item.processLine)
  }
  let report = reportEntries({ ...options, selected })
  if (report.upperBound > workLimit && options.health) {
    report = reportEntries({ ...options, health: null, healthReason: 'bundle_limit', selected })
  }
  while (report.upperBound > workLimit && selected.length) {
    selected.length -= Math.max(1, Math.ceil(selected.length * 0.1))
    report = reportEntries({ ...options, selected, health: null,
      healthReason: options.health ? 'bundle_limit' : options.healthReason })
  }
  if (report.upperBound > workLimit) throw new RangeError('Bundle limit is too small for the report')
  return report
}

async function compress(staging, archive, files, signal) {
  checkAbort(signal)
  await new Promise((resolve, reject) => {
    const child = spawn(zipCommand, ['-q', '-6', '-X', archive, ...files], {
      cwd: staging, stdio: 'ignore', signal, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', TZ: 'UTC' }
    })
    let error
    child.once('error', value => { error = value })
    child.once('close', code => {
      if (signal?.aborted) reject(new DOMException('Diagnostic export cancelled', 'AbortError'))
      else if (error || code !== 0) reject(Object.assign(new Error('ZIP creation failed'), { code: 'ZIP_FAILED' }))
      else resolve()
    })
  })
}

export async function publishBundle({ outputRoot, outputInfo, outputPath, bundle, maxBytes, signal }) {
  checkAbort(signal)
  await assertDirectory(outputRoot, outputInfo)
  const staging = await mkdtemp(join(outputRoot, '.worker-diagnostics-'))
  let stagingInfo
  try {
    stagingInfo = await lstat(staging)
    const directories = new Set([staging])
    for (const { path, value } of bundle.files) {
      checkAbort(signal)
      const target = join(staging, path)
      const dir = dirname(target)
      if (!directories.has(dir)) {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        directories.add(dir)
      }
      await writeFile(target, value, { flag: 'wx', mode: 0o600, signal })
    }
    const archive = join(staging, 'bundle.zip')
    await compress(staging, archive, bundle.files.map(file => file.path), signal)
    await chmod(archive, 0o600)
    const { size } = await stat(archive)
    if (size > maxBytes) throw Object.assign(new RangeError('ZIP exceeds the requested limit'), { code: 'ZIP_LIMIT' })
    await assertDirectory(outputRoot, outputInfo)
    checkAbort(signal)
    // A hard link publishes the finished ZIP atomically and refuses an existing name.
    await link(archive, outputPath)
    return size
  } finally {
    const current = await lstat(staging).catch(() => null)
    if (stagingInfo && current?.dev === stagingInfo.dev && current.ino === stagingInfo.ino) {
      await rm(staging, { recursive: true, force: true })
    }
  }
}
