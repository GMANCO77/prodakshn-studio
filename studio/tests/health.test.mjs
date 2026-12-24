import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { CommandError } from '../apps/desktop/commands.mjs'
import { failureCode } from '../apps/desktop/diagnostics.mjs'
import { diagnosticBatch } from '../apps/web/server/diagnostic-batch.mjs'
import { startDelivery } from '../apps/worker/diagnostics/delivery.mjs'
import { createDiagnostics } from '../apps/worker/diagnostics/logger.mjs'
import { createDelivery } from '../packages/observability/delivery.mjs'
import { explain, history, lostBuilders, studioHealth } from '../packages/ui/health.mjs'

const now = Date.parse('2026-12-24T18:00:00Z')
const ago = minutes => new Date(now - minutes * 60000).toISOString()
const event = fields => ({ schema_version: 1, event_id: randomUUID(), session_id: randomUUID(), device_id: randomUUID(), sequence: 1,
  timestamp: ago(1), component: 'worker', level: 'WARN', attributes: {}, ...fields })
const refusal = status => Object.assign(new Error('нет'), { status })

test('the server takes every event the program writes', async () => {
  const code = await readFile(new URL('../apps/desktop/main.mjs', import.meta.url), 'utf8')
  const names = new Set([...code.matchAll(/record\([^']*'(?:INFO|WARN|ERROR)'(?: : 'WARN')?, '([a-z_.]+)'/g)].map(match => match[1]))
  for (const [, operation] of code.matchAll(/, '([a-z]+_?[a-z]+)'\)$/gm)) if (/^(?:source|claude|style|builder)/.test(operation)) names.add(operation + '.finished').add(operation + '.failed')
  const workshop = await readFile(new URL('../apps/desktop/workshop-operation.mjs', import.meta.url), 'utf8')
  for (const [, name] of workshop.matchAll(/\['workshop-[a-z-]+', \['([a-z_]+)'/g)) names.add('workshop.' + name + '.failed')
  for (const needed of ['request.completed', 'request.failed', 'app.started', 'style_save.failed', 'builder_start.failed', 'claude.finished', 'workshop.analysis.failed']) assert.ok(names.has(needed), needed)
  for (const name of names) assert.doesNotThrow(() => diagnosticBatch({ events: [event({ component: 'desktop', event: name })] }, 'user'), name)
})

test('delivery sends errors once, keeps them without a connection and is not blocked by one bad event', async () => {
  const project_id = randomUUID()
  const got = []
  let answer = () => ({})
  const delivery = createDelivery({ send: async (projectId, events) => { await answer(events); got.push([projectId, events]); return { stored: events.length } } })
  assert.equal(delivery.add(event({ level: 'DEBUG', event: 'job.claim.completed' })), false)
  const lost = event({ event: 'job.claim.failed', session_id: project_id })
  assert.equal(delivery.add(lost), true)
  assert.equal(delivery.add(lost), false, 'та же запись')
  assert.equal(delivery.add({ ...lost, event_id: randomUUID(), timestamp: ago(3) }), false, 'то же самое через пару минут')
  assert.equal(delivery.add({ ...lost, event_id: randomUUID(), timestamp: ago(30) }), true)
  answer = () => { throw refusal(503) }
  assert.deepEqual(await delivery.flush(), { stored: 0, refused: 0, waiting: 2 })
  answer = () => ({})
  assert.deepEqual(await delivery.flush(), { stored: 2, refused: 0, waiting: 0 })

  // Без проекта сервер не может сверить версию: такая ссылка раньше губила весь пакет.
  delivery.add(event({ event: 'request.failed', component: 'web', revision_id: randomUUID() }))
  await delivery.flush()
  assert.equal(got.at(-1)[1][0].revision_id, undefined)

  const bad = event({ level: 'ERROR', event: 'job.failed', project_id })
  for (let n = 0; n < 6; n++) delivery.add(event({ level: 'ERROR', event: 'job.failed', project_id }))
  delivery.add(bad)
  answer = events => { if (events.some(item => item.event_id === bad.event_id)) throw refusal(400) }
  assert.deepEqual(await delivery.flush(), { stored: 6, refused: 1, waiting: 0 })
  answer = () => { throw refusal(403) }
  delivery.add(event({ level: 'ERROR', event: 'job.failed', project_id }))
  assert.deepEqual(await delivery.flush(), { stored: 0, refused: 1, waiting: 0 }, 'чужой проект не ждём вечно')
})

test('the builder sends its errors, private text stays, and the cut-off run is delivered next time', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-delivery-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const sent = []
  const fetcher = async (url, init) => {
    assert.equal(url, 'https://studio.example/api/v1/worker/diagnostics/events')
    assert.equal(init.headers.authorization, 'Bearer key')
    assert.doesNotMatch(init.body, /secret-client/)
    sent.push(...diagnosticBatch(JSON.parse(init.body), 'worker').events)
    return Response.json({ stored: 1, duplicates: 0 })
  }
  const first = createDiagnostics({ directory })
  first.emit('INFO', 'worker.started')
  first.emit('ERROR', 'worker.unhandled_error', { error: new Error('C:/secret-client/video.mp4') })
  await first.flush(2000)
  await first.close() // выключения в журнале нет: запуск оборвался

  const log = createDiagnostics({ directory })
  log.emit('INFO', 'worker.started') // до подключения отправки
  const delivery = startDelivery({ log, origin: 'https://studio.example', token: 'key', fetcher, everyMs: 20 })
  for (let n = 0; n < 100 && sent.length < 3; n++) await delay(20)
  log.emit('INFO', 'worker.shutdown.completed')
  await delivery.close()
  await log.close()
  assert.deepEqual(sent.map(item => item.event).sort(), ['worker.shutdown.completed', 'worker.started', 'worker.started', 'worker.unhandled_error'])
})

test('without the server the builder closes in time', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-delivery-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const log = createDiagnostics({ directory })
  const delivery = startDelivery({ log, origin: 'https://studio.example', token: 'key', fetcher: () => new Promise(() => {}) })
  log.emit('INFO', 'worker.started')
  const started = performance.now()
  await delivery.close(100)
  await log.close()
  assert.ok(performance.now() - started < 1500)
})

const engine = 'a'.repeat(40)
const data = (change = {}) => ({ expectedEngineRelease: engine, projects: [{ id: 'p', title: 'Зерно' }], jobs: [], revisions: [{ id: 'r', project_id: 'p', created_at: ago(20) }],
  workers: [{ id: 'w', name: 'Windows автора', lastSeen: ago(0), engineReleaseId: engine }, { id: 'm', name: 'Mac редактора', lastSeen: ago(3000), engineReleaseId: 'b'.repeat(40) }], ...change })

test('health says «всё в порядке» only when it is known', () => {
  const health = change => studioHealth({ data: data(), events: [], journal: 'ready', now, ...change })
  assert.deepEqual([health().tone, health().problems], ['ok', []], 'выключенный второй сборщик — не беда')
  assert.equal(health({ journal: 'failed' }).tone, 'unknown')
  assert.equal(health({ journal: 'loading' }).title, 'Проверяем…')

  const gone = health({ data: data({ workers: [{ ...data().workers[0], lastSeen: ago(50) }], jobs: [{ revision_id: 'x', profile: 'preview', state: 'queued' }] }) })
  assert.deepEqual([gone.tone, gone.problems[0].title, gone.problems[0].at], ['bad', 'Сборщик не в сети', ago(50)])
  assert.match(gone.problems[0].hint, /в очереди: 1/)
  assert.equal(health({ data: data({ workers: [{ ...data().workers[0], engineReleaseId: 'c'.repeat(40) }] }) }).problems[0].title, 'Сборщик старой версии')

  const failed = health({ data: data({ jobs: [{ revision_id: 'r', profile: 'preview', state: 'failed', error: 'Нет картинки.' }] }) })
  assert.deepEqual([failed.problems[0].title, failed.problems[0].hint, failed.problems[0].projectId], ['«Зерно» не собрался', 'Нет картинки.', 'p'])
})

test('a failure counts until the same thing works', () => {
  const device_id = randomUUID()
  const bad = event({ component: 'desktop', device_id, level: 'ERROR', event: 'style_save.failed', error: { code: 'FORBIDDEN' }, timestamp: ago(30) })
  const good = event({ component: 'desktop', device_id, level: 'INFO', event: 'style_save.finished', timestamp: ago(10) })
  const problems = events => studioHealth({ data: data(), events, journal: 'ready', now }).problems
  assert.equal(problems([bad])[0].title, 'Стиль не сохранился')
  assert.match(problems([bad])[0].hint, /^Нет доступа к файлу или папке\. /)
  assert.deepEqual(problems([bad, good]), [])
  assert.deepEqual(problems([{ ...bad, timestamp: ago(60 * 25) }]), [])
  assert.equal(problems([bad, { ...good, device_id: randomUUID() }]).length, 1, 'на другом компьютере получилось, а здесь нет')
})

test('history speaks plainly and folds repeats', () => {
  const worker_name = 'Windows автора', job_id = randomUUID(), attempt_id = randomUUID()
  const cut = event({ level: 'INFO', event: 'worker.started', worker_name, timestamp: ago(300) })
  const events = [cut, event({ level: 'INFO', event: 'worker.started', worker_name, timestamp: ago(100) }),
    ...[90, 70, 50].map(minutes => event({ event: 'job.claim.failed', worker_name, timestamp: ago(minutes) })),
    event({ level: 'ERROR', event: 'render.captions.failed', worker_name, job_id, attempt_id, project_id: 'p', timestamp: ago(41) }),
    event({ level: 'ERROR', event: 'job.failed', worker_name, job_id, attempt_id, project_id: 'p', timestamp: ago(40) })]
  const rows = history(events, { projects: [{ id: 'p', title: 'Зерно' }] })
  assert.deepEqual(rows.map(row => [row.text, row.count, row.project]), [['Ролик не собрался', 1, 'Зерно'], ['Сборщик терял связь со студией', 3, ''], ['Сборщик включился', 1, ''], ['Сборщик включился', 1, '']])
  assert.equal(rows[0].reason, 'не вышли субтитры')
  assert.match(rows[2].reason, /пропал без предупреждения/)
  const stopped = history([...events, event({ level: 'INFO', event: 'worker.shutdown.completed', worker_name, session_id: cut.session_id, timestamp: ago(200) })])
  assert.ok(!stopped.find(row => row.at === ago(100)).reason)
  assert.equal(explain(event({ level: 'DEBUG', event: 'render.process.output' })), null)
})

test('the alarm waits two minutes and names the last builder', () => {
  const workers = minutes => [{ name: 'A', lastSeen: ago(minutes) }, { name: 'B', lastSeen: ago(500) }]
  assert.equal(lostBuilders(workers(0), now), null)
  assert.equal(lostBuilders(workers(1), now), null, 'обновляется')
  assert.deepEqual(lostBuilders(workers(5), now), { name: 'A', since: ago(5) })
  assert.equal(lostBuilders([], now), null)
})

test('the reason of a failure is a word from the list', () => {
  assert.equal(failureCode(Object.assign(new Error('C:/x'), { code: 'EPERM' })), 'FORBIDDEN')
  assert.equal(failureCode(new Error('C:/x')), 'INTERNAL')
  assert.equal(failureCode(new Error('Нет места.', { cause: { code: 'ENOSPC' } })), 'STORAGE')
  assert.equal(failureCode(new CommandError('Имя занято.')), 'INVALID_INPUT')
  assert.equal(explain(event({ component: 'desktop', event: 'style_save.failed', error: { code: 'INVALID_INPUT' } })), null, 'опечатка в названии — не поломка')
})
