// «Диагностика» для человека: из записей журнала и состояния студии собирает «всё в порядке» или «что сломалось и что делать».
const day = 24 * 60 * 60 * 1000
export const offlineAfterMs = 35_000
const lostAfterMs = 2 * 60 * 1000 // обновление сборщика короче: за него не ругаем
const at = event => Date.parse(event.timestamp)
const isOnline = (worker, now) => now - Date.parse(worker.lastSeen) < offlineAfterMs

// Где именно оборвалась сборка: по первой неудачной записи этого задания.
const buildSteps = [[/^artifact\./, 'готовый файл не загрузился'], [/^render\.(?:asset|media|source)/, 'не прочитался исходник или картинка'],
  [/^render\.(?:cut|timeline)/, 'не вышла нарезка'], [/^render\.captions/, 'не вышли субтитры'], [/^render\.(?:inserts|vision|props|remotion)/, 'не вышла графика'],
  [/^render\.audio/, 'не вышел звук'], [/^render\.(?:output|result|validation)/, 'готовый файл не прошёл проверку'], [/^render\./, 'сборка оборвалась'],
  [/^job\.lease/, 'сборщик потерял связь со студией']]

// [текст, что делать, тема]. Тема связывает беду с записью, которая её закрывает.
const failures = {
  'job.failed': ['Ролик не собрался', 'Открой ролик и нажми «Повторить сборку».', 'build'],
  'source.speech.failed': ['Речь не расшифровалась', 'Ролик собрать можно, но субтитров не будет. Добавь видео ещё раз.', 'speech'],
  'source.check.failed': ['Видео не удалось проверить', 'Проверь, что файл лежит в общей папке и Google Диск включён.', 'check'],
  'source_import.failed': ['Видео не добавилось', 'Проверь файл и место на диске и добавь ещё раз.', 'source_import'],
  'source_use.failed': ['Видео не подключилось к ролику', 'Проверь, что Google Диск включён и файл лежит в общей папке.', 'source_use'],
  'claude.failed': ['Нейросеть не запустилась', 'Попробуй ещё раз. Не выйдет — проверь, что Claude Code открывается сам.', 'claude'],
  'style_save.failed': ['Стиль не сохранился', 'Проверь, что Google Диск включён, и сохрани ещё раз.', 'style_save'],
  'client_files.failed': ['Файлы клиента не добавились', 'Проверь, что Google Диск включён и на нём есть место, и добавь ещё раз.', 'client_files'],
  'client_rules.failed': ['Правила клиента не сохранились', 'Проверь, что Google Диск включён, и сохрани ещё раз.', 'client_rules'],
  'builder_start.failed': ['Сборщик не запустился', 'Нажми «Запустить сборщик» ещё раз и посмотри, что написано в его окне.', 'builder_start'],
  'worker.unhandled_error': ['Сборщик остановился из-за ошибки', 'Запусти его ещё раз. Повторится — пришли журнал.', 'worker'],
  'worker.configuration.checked': ['Сборщик не прошёл проверку при запуске', 'Обнови сборщик. Не поможет — пришли журнал.', 'worker'],
  'app.start_failed': ['Программа не открылась', '', 'app'],
  'command_channel.failed': ['Нейросеть не сможет управлять программой', 'Закрой программу и открой снова.', 'app']
}
const closing = { 'job.completed': 'build', 'source.speech.completed': 'speech', 'source.check.completed': 'check', 'worker.ready': 'worker',
  'source_import.finished': 'source_import', 'source_use.finished': 'source_use', 'claude.finished': 'claude', 'style_save.finished': 'style_save',
  'client_files.finished': 'client_files', 'client_rules.finished': 'client_rules',
  'builder_start.finished': 'builder_start', 'command_channel.ready': 'app' }
const calm = {
  'worker.started': 'Сборщик включился', 'worker.shutdown.completed': 'Сборщик выключился', 'job.completed': 'Ролик собран',
  'source.speech.completed': 'Речь расшифрована', 'source_import.finished': 'Видео добавлено', 'style_save.finished': 'Стиль сохранён', 'client_files.finished': 'Файлы клиента добавлены'
}
const reasons = { NOT_FOUND: 'файл не найден', FORBIDDEN: 'нет доступа к файлу или папке', CONFLICT: 'файл занят другой программой', STORAGE: 'мало места или диск не отвечает',
  TIMEOUT: 'не дождались ответа', NETWORK: 'не было связи', MEDIA_UNAVAILABLE: 'нет исходника', ENOENT: 'файл не найден', EACCES: 'нет доступа к файлу или папке',
  EPERM: 'нет доступа к файлу или папке', ETIMEDOUT: 'не дождались ответа' }

const scope = event => event.component === 'worker' ? event.project_id ?? event.worker_name ?? 'worker' : event.device_id
const isFailure = event => Object.hasOwn(failures, event.event) && (event.level === 'WARN' || event.level === 'ERROR') && event.error?.code !== 'INVALID_INPUT'

// Одна запись журнала простыми словами; null — человеку она ничего не говорит, искать её в подробностях.
export function explain(event) {
  if (isFailure(event)) {
    const [text, hint, topic] = failures[event.event]
    return { tone: 'bad', text, hint, topic, reason: reasons[event.error?.code] ?? '' }
  }
  if (event.event === 'request.failed' && event.component !== 'worker') return { tone: 'warn', text: 'Не было связи со студией' }
  if (event.event === 'request.completed' && event.attributes.http_status >= 500) return { tone: 'warn', text: 'Студия не ответила на запрос' }
  if (event.component === 'worker' && ['job.claim.failed', 'heartbeat.failed', 'api.request.failed'].includes(event.event)) return { tone: 'warn', text: 'Сборщик терял связь со студией' }
  if (event.event === 'app.error' || event.event === 'app.rejection') return { tone: 'warn', text: 'Сбой на экране студии' }
  return Object.hasOwn(calm, event.event) && event.level === 'INFO' ? { tone: 'calm', text: calm[event.event] } : null
}

// Последние события, новые сверху. Записи одной сборки сложены в одну строку, одинаковые подряд — тоже.
export function history(events, { projects = [], limit = 12 } = {}) {
  const titles = new Map(projects.map(project => [project.id, project.title]))
  const sorted = [...events].sort((a, b) => at(b) - at(a))
  const stopped = new Set(sorted.filter(event => event.event === 'worker.shutdown.completed').map(event => event.session_id))
  const starts = sorted.filter(event => event.event === 'worker.started')
  const result = []
  for (const event of sorted) {
    const item = explain(event)
    if (!item) continue
    if (event.event === 'job.failed') {
      const first = sorted.findLast(other => other.job_id === event.job_id && other.attempt_id === event.attempt_id && other.event !== 'job.failed' &&
        ['WARN', 'ERROR'].includes(other.level) && buildSteps.some(([pattern]) => pattern.test(other.event)))
      item.reason = first ? buildSteps.find(([pattern]) => pattern.test(first.event))[1] : item.reason
    }
    if (event.event === 'worker.started') {
      const before = starts.find(other => at(other) < at(event) && other.worker_name === event.worker_name)
      if (before && !stopped.has(before.session_id)) item.reason = 'до этого он пропал без предупреждения: выключили компьютер или он оборвался'
    }
    const entry = { ...item, id: event.event_id, at: event.timestamp, count: 1, who: event.worker_name ?? '', project: titles.get(event.project_id) ?? '', projectId: event.project_id }
    const previous = result.at(-1)
    if (previous && ['text', 'reason', 'who', 'projectId'].every(key => (previous[key] ?? '') === (entry[key] ?? ''))) { previous.count++; continue }
    if (result.length === limit) break
    result.push(entry)
  }
  return result
}

// Беды за сутки, после которых то же самое ещё ни разу не получилось.
function unresolved(events, now) {
  const closed = new Map()
  const found = new Map()
  for (const event of [...events].sort((a, b) => at(b) - at(a))) {
    if (now - at(event) > day) break
    const topic = event.level === 'INFO' || event.level === 'DEBUG' ? closing[event.event] : undefined
    if (topic) closed.set(topic + scope(event), true)
    else if (isFailure(event)) {
      const key = failures[event.event][2] + scope(event)
      if (!closed.has(key) && !found.has(key)) found.set(key, event)
    }
  }
  return [...found.values()]
}

// Сборщики, которых ждём: никого нет в сети дольше двух минут. since — когда последний раз был кто-то живой.
export function lostBuilders(workers, now = Date.now()) {
  if (!workers.length || workers.some(worker => isOnline(worker, now))) return null
  const latest = workers.filter(worker => Number.isFinite(Date.parse(worker.lastSeen))).sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen))[0]
  return latest && now - Date.parse(latest.lastSeen) > lostAfterMs ? { name: latest.name, since: latest.lastSeen } : null
}

export function builderRows(workers, expected, now = Date.now()) {
  return workers.map(worker => {
    const online = isOnline(worker, now)
    const old = online && Boolean(expected && worker.engineReleaseId && worker.engineReleaseId !== expected)
    return { key: worker.id ?? worker.name, name: worker.name, online, old, lastSeen: worker.lastSeen }
  })
}

const systemOf = name => /mac|мак/i.test(name) ? 'darwin' : /win|вин/i.test(name) ? 'win32' : null
const systemNames = { darwin: 'Mac', win32: 'Windows', linux: 'Linux' }
const older = (version, latest) => {
  const [a, b] = [version, latest].map(value => String(value).split('.').map(Number))
  const index = a.findIndex((part, i) => part !== b[i])
  return index !== -1 && a[index] < b[index]
}

// Что стоит на каждом компьютере. known — ответ сервера computers; прежний сайт его не знает, тогда видны только сборщики.
// Программа и сборщик — один компьютер, если в этой системе и та и другой единственные: общего номера у них нет.
export function computerRows({ workers, known, expected, now = Date.now() }) {
  const live = new Map(workers.map(worker => [worker.id ?? worker.name, worker]))
  const builders = (known?.builders ?? workers.map(worker => ({ ...worker, enabled: true })))
    .map(item => ({ ...item, ...live.get(item.id ?? item.name) }))
  const programs = known?.programs ?? []
  const builderOf = (item, release) => {
    const online = item.enabled && isOnline(item, now)
    const version = online ? item.engineReleaseId : release ?? null
    return { enabled: item.enabled, online, lastSeen: item.lastSeen, fresh: expected && version ? version === expected : null }
  }
  const programOf = item => ({ version: item.version, seenAt: item.seenAt,
    latest: known.latestVersion && older(item.version, known.latestVersion) ? known.latestVersion : null })
  const used = new Set()
  const rows = builders.map(item => {
    const system = systemOf(item.name)
    const same = programs.filter(program => program.platform === system)
    const pair = same.length === 1 && builders.filter(other => systemOf(other.name) === system).length === 1 ? same[0] : null
    if (pair) used.add(pair.id)
    return { key: item.id ?? item.name, name: item.name, builder: builderOf(item, pair?.builderRelease), program: pair && programOf(pair) }
  })
  return [...rows, ...programs.filter(program => !used.has(program.id)).map(program =>
    ({ key: program.id, name: systemNames[program.platform] ?? 'Компьютер', builder: null, program: programOf(program) }))]
}

// journal: 'loading' | 'ready' | 'failed' — без журнала нельзя обещать, что ошибок нет.
export function studioHealth({ data, events, journal, now = Date.now() }) {
  const rows = builderRows(data.workers, data.expectedEngineRelease, now)
  const online = rows.filter(row => row.online)
  const problems = []
  const queued = data.jobs.filter(job => job.state === 'queued').length
  if (!rows.length) problems.push({ key: 'none', tone: 'bad', title: 'Сборщиков пока нет', hint: 'Без сборщика ролики не соберутся. Включить его можно в программе.' })
  else if (!online.length) problems.push({ key: 'offline', tone: 'bad', title: 'Сборщик не в сети', at: lostBuilders(data.workers, now)?.since, builder: true,
    hint: 'Ролики не собираются' + (queued ? ', в очереди: ' + queued : '') + '. Включи сборщик.' })
  else if (online.every(row => row.old)) problems.push({ key: 'old', tone: 'bad', title: 'Сборщик старой версии', builder: true, hint: 'Он в сети, но задания не возьмёт. Обнови его.' })
  else for (const row of online.filter(row => row.old)) problems.push({ key: 'old-' + row.key, tone: 'warn', title: row.name + ': старая версия', hint: 'Пока собирает другой сборщик. Обнови, когда будет удобно.' })

  // Неудачная сборка — по самой студии: там всегда последнее состояние, а журнал мог и отстать.
  for (const project of data.projects) {
    const revision = data.revisions.find(item => item.project_id === project.id)
    const job = revision && now - Date.parse(revision.created_at) < 7 * day &&
      ['final', 'preview'].map(profile => data.jobs.filter(item => item.revision_id === revision.id && item.profile === profile)
        .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0]).find(item => item?.state === 'failed')
    if (job) problems.push({ key: 'job-' + revision.id, tone: 'bad', title: '«' + project.title + '» не собрался', projectId: project.id,
      hint: job.error ?? 'Открой ролик и повтори сборку.' })
  }
  if (journal === 'ready') for (const event of unresolved(events, now)) {
    const item = explain(event)
    if (item.topic === 'build' || (item.topic === 'worker' && !online.length)) continue // уже сказано выше
    const title = data.projects.find(project => project.id === event.project_id)?.title
    problems.push({ key: event.event_id, tone: 'warn', title: item.text + (title ? ' — «' + title + '»' : ''), at: event.timestamp, projectId: title ? event.project_id : undefined,
      hint: (item.reason ? item.reason[0].toUpperCase() + item.reason.slice(1) + '. ' : '') + item.hint })
  }
  const tone = problems.some(item => item.tone === 'bad') ? 'bad' : problems.length ? 'warn' : journal === 'ready' ? 'ok' : 'unknown'
  const title = { bad: 'Есть проблема', warn: 'Студия работает, но есть замечание', ok: 'Всё в порядке', unknown: journal === 'loading' ? 'Проверяем…' : 'Проверили не всё' }[tone]
  const text = { bad: '', warn: '', ok: 'Сборщик работает, за сутки ничего не сломалось.',
    unknown: journal === 'loading' ? '' : 'Сборщик работает, но журнал ошибок не открылся.' }[tone]
  return { tone, title, text, problems, builders: rows }
}
