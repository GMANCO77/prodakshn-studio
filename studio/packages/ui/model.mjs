import { findGraphic } from '../contracts/graphics.mjs'
import { findPreset } from '../contracts/presets.mjs'
import { findTechnique } from '../contracts/style-techniques.mjs'
import { timelineDurationMs } from '../contracts/revision.mjs'
import { StudioTransportError } from '../observability/request.mjs'

export const stages = { queued: 'В очереди', preparing: 'Подготовка', rendering: 'Рендер', uploading: 'Загрузка',
  running: 'Сборка', succeeded: 'Готово', failed: 'Ошибка сборки' }

// Этап сборки словами и сколько примерно готово: «Рендер, 62%». Проценты есть не всегда: их не шлёт прежний сборщик.
export const jobLabel = job => (stages[job.phase ?? job.state] ?? stages.running) +
  (job.state === 'running' && Number.isFinite(job.percent) ? ', ' + job.percent + '%' : '')

// Шаг экрана загрузки: 1 — окно открылось, 2 — вход подтверждён, 4 — проекты пришли, null — показывать кольцо незачем.
export const openingStep = ({ configuration, resuming, session, sync }) => configuration ? null :
  !session ? resuming === 'checking' ? 1 : null : sync === 'loading' ? 2 : sync === 'ready' ? 4 : null

export const palette = { bg: '#1C1C1E', s1: '#2C2C2E', s2: '#242426', s3: '#3A3A3C', line: '#48484A', line2: '#6E6E73',
  text: '#F5F5F7', text2: '#D1D1D6', muted: '#AEAEB2', acc: '#0071E3', onAcc: '#FFFFFF', link: '#5AABFF', onTone: '#1C1C1E',
  ok: '#5EDB87', bad: '#FF7B72', gold: '#FFC043', coral: '#FF8A65', violet: '#BF9BFF', mint: '#5EDB9A' }

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(hexA, hexB) {
  const [hi, lo] = [luminance(hexA), luminance(hexB)].sort((a, b) => b - a)
  return (hi + 0.05) / (lo + 0.05)
}

export function plural(n, one, few, many) {
  const m100 = Math.abs(n) % 100
  const m10 = m100 % 10
  if (m100 > 10 && m100 < 20) return many
  if (m10 === 1) return one
  if (m10 >= 2 && m10 <= 4) return few
  return many
}

export function versionStatus(revisionId, jobs = [], artifacts = []) {
  const ownJobs = jobs.filter(job => job.revision_id === revisionId)
  const has = profile => artifacts.some(item => item.revision_id === revisionId && item.profile === profile)
  if (has('final')) return { key: 'final', label: 'Финал готов' }
  const active = ownJobs.find(job => job.state === 'queued' || job.state === 'running')
  if (active) return { key: 'building', label: jobLabel(active) }
  if (has('preview')) return { key: 'preview', label: 'Превью готово' }
  if (ownJobs.some(job => job.profile === 'preview' && job.state === 'failed')) return { key: 'failed', label: 'Ошибка сборки' }
  return { key: 'none', label: 'Не собрано' }
}

// Everything the project screen shows about one version. Jobs come newest first, so `find` picks the latest.
export function versionDetails(data, revisionId) {
  const own = item => item.revision_id === revisionId
  const jobs = revisionId ? data.jobs.filter(own) : []
  return {
    artifact: revisionId ? data.artifacts.find(item => own(item) && item.profile === 'preview') : undefined,
    final: revisionId ? data.artifacts.find(item => own(item) && item.profile === 'final') : undefined,
    jobs,
    preview: jobs.find(item => item.profile === 'preview'),
    finalJob: jobs.find(item => item.profile === 'final'),
    notes: revisionId ? data.comments.filter(own) : [],
    status: versionStatus(revisionId, data.jobs, data.artifacts),
  }
}

const sourcePhrases = { ready: 'исходник готов', checking: 'проверяет исходник и расшифровывает речь', waiting: 'ждёт файл из Google Drive',
  changed: 'файл отличается, проверь его в общей папке', unavailable: 'не смог прочитать файл, проверь Google Drive на этом компьютере' }

// Прежний сервер присылает одну отметку на всех, новый — по каждому сборщику.
const sourceCheck = (source, worker) => Array.isArray(source.checks) ?
  source.checks.find(item => item.workerId === worker.id)?.status : source.status

// Записи с полем names — тот же файл, отправленный на новую расшифровку с подсказкой. Свежие идут первыми.
export const originalSources = sources => sources.filter(item => item.asset.names === undefined)
export const speechNamesOf = sources => sources.find(item => item.asset.names !== undefined)?.asset.names ?? ''
export const latestCheck = (source, sources) => source && (sources.find(item =>
  item.asset.path === source.asset.path && item.asset.sha256 === source.asset.sha256) ?? source)

// Что с исходником у каждого сборщика, который сейчас в сети.
export function sourceSummary(source, online) {
  if (!online.length) return source.status === 'ready' ? 'исходник готов, но сборщики не в сети' :
    'сборщики не в сети, проверка продолжится после подключения'
  return online.map(worker => worker.name + ': ' +
    (sourcePhrases[sourceCheck(source, worker)] ?? 'ещё не проверял исходник')).join(' · ')
}

// Почему задание стоит в очереди. Собрать его может только сборщик с той же версией движка, проверивший файл;
// финалу нужен ещё доступ к Google Drive.
export function queueHint({ profile, engineReleaseId, source, online }) {
  if (!online.length) return 'Сборщики не в сети. Сборка начнётся, когда один из них подключится.'
  const matching = online.filter(worker => worker.engineReleaseId === engineReleaseId)
  if (engineReleaseId && !matching.length) return 'Версия собрана для другого движка. Нажми „Пересобрать на текущем движке“.'
  const able = matching.filter(worker => profile !== 'final' || worker.canExport !== false)
  if (engineReleaseId && !able.length) return 'Финал ждёт Google Диск: запусти его на компьютере со сборщиком, и сборка начнётся сама.'
  if (source && !able.some(worker => sourceCheck(source, worker) === 'ready')) {
    return 'Сборка начнётся, когда сборщик проверит исходник.'
  }
  return 'Задание в очереди.'
}

// The button of the builder on this computer. `release` is the version in its folder, `expected` is what the studio waits for.
export function localBuilderView({ found, running, updating, stopping = false, release, pressed, expected, background = false }) {
  const outdated = Boolean(release && expected && release !== expected)
  if (stopping) return { button: 'Останавливаем сборщик…', waiting: true, main: false,
    text: 'Он закончит текущую сборку и выключится.' }
  if (updating) return { button: 'Обновляем сборщик…', waiting: true, main: false,
    text: 'Он закончит текущую сборку, обновится и включится сам.' }
  if (running) return outdated ?
    { button: 'Обновить сборщик', waiting: false, main: true, text: 'Вышла новая версия. Без обновления сборщик не возьмёт задания.' } :
    { button: 'Обновить сборщик', waiting: false, main: false, text: release && expected ? 'Работает в фоне, версия свежая.' : 'Работает в фоне на этом компьютере.' }
  if (pressed) return { button: 'Запускаем сборщик…', waiting: true, main: false, text: background ? 'Смотри окно Терминала. Когда там будет «Готово», его можно закрыть.' : 'Подожди немного. Окно запуска закроется само.' }
  return { button: 'Запустить сборщик', waiting: false, main: false,
    text: found ? 'На этом компьютере он выключен. При запуске обновится сам.' : 'Понадобится указать папку сборщика.' }
}

// 12080 → '00:12.08' (minutes, seconds, hundredths).
export function timecode(ms) {
  const hundredths = Number.isFinite(ms) && ms > 0 ? Math.round(ms / 10) : 0
  const seconds = Math.floor(hundredths / 100)
  return [Math.floor(seconds / 60), seconds % 60].map(v => String(v).padStart(2, '0')).join(':')
    + '.' + String(hundredths % 100).padStart(2, '0')
}

export function projectStatus(projectId, data) {
  const latest = data.revisions.find(item => item.project_id === projectId)
  if (!latest) return { key: 'empty', label: 'Нет версий', count: 0 }
  const version = versionStatus(latest.id, data.jobs, data.artifacts)
  if (version.key === 'building') return { key: 'building', label: version.label, count: 0 }
  if (version.key === 'failed') return { key: 'failed', label: version.label, count: 0 }
  if (version.key === 'final') return { key: 'final', label: version.label, count: 0 }
  const count = data.comments.filter(item => item.revision_id === latest.id).length
  if (count > 0) return { key: 'review', label: count + ' ' + plural(count, 'правка', 'правки', 'правок'), count }
  if (version.key === 'preview') return { key: 'preview', label: version.label, count: 0 }
  return { key: 'draft', label: 'Черновик', count: 0 }
}

// «Ждут тебя»: следующий шаг за человеком. Остальное собирается само или уже готово.
const waitsForPerson = key => !['building', 'final'].includes(key)
export function projectSummary(data) {
  const summary = { all: data.projects.length, waiting: 0, review: 0, building: 0, final: 0 }
  for (const project of data.projects) {
    const key = projectStatus(project.id, data).key
    if (key in summary) summary[key] += 1
    if (waitsForPerson(key)) summary.waiting += 1
  }
  return summary
}

export function filterProjects(projects, data, filter, query) {
  const needle = (query ?? '').trim().toLocaleLowerCase('ru-RU')
  const fits = key => filter === 'waiting' ? waitsForPerson(key) : key === filter
  return projects.filter(project =>
    (filter === 'all' || fits(projectStatus(project.id, data).key))
    && (!needle || project.title.toLocaleLowerCase('ru-RU').includes(needle)))
}

// Название проекта из задачи одной строкой: первые слова, целиком. Переименовать можно в настройках.
export function taskTitle(text, limit = 60) {
  const line = text.trim().split('\n')[0].replace(/\s+/g, ' ')
  const short = line.length <= limit ? line : line.slice(0, limit + 1).replace(/\s+\S*$/, '').slice(0, limit)
  return short.replace(/[\s,.…;:–—-]+$/, '') || 'Новый ролик'
}

const comma = (value, digits) => value.toLocaleString('ru', { minimumFractionDigits: digits, maximumFractionDigits: digits })
export const dollars = value => value > 0 && value < 0.01 ? 'меньше 0,01 $' : comma(value, 2) + '\u00a0$'
export function bytes(value) {
  const mega = value / 1024 ** 2
  return mega >= 1000 ? comma(mega / 1024, Math.round(mega / 102.4) % 10 ? 1 : 0) + '\u00a0ГБ' : comma(mega, mega < 10 && mega % 1 ? 1 : 0) + '\u00a0МБ'
}

// Плитки «Расходы и место». Цвет у каждой свой и не меняется; когда пора что-то делать, об этом говорит warning.
export function usageTiles({ money, databaseBytes, fileBytes, files, connections, maxConnections, limits }) {
  const share = (part, whole) => whole > 0 ? Math.min(1, Math.max(0, part / whole)) : 0
  const fits = files > 0 && fileBytes > 0 ? Math.floor((limits.fileBytes - fileBytes) / (fileBytes / files)) : 0
  const database = share(databaseBytes, limits.databaseBytes)
  const storage = share(fileBytes, limits.fileBytes)
  const links = share(connections, maxConnections)
  return [
    money ? { key: 'money', name: 'Деньги', value: dollars(money.left), share: share(money.left, money.left + money.spent),
      about: 'осталось на нейросеть, потрачено за всё время ' + dollars(money.spent),
      warning: money.left < 3 ? 'Скоро закончатся. Пополни баланс в Vercel, раздел AI Gateway.' : null } :
      { key: 'money', name: 'Деньги', value: '—', share: 0, about: 'Vercel сейчас не отвечает, попробуй обновить позже', warning: null },
    { key: 'database', name: 'База', value: bytes(databaseBytes), share: database, about: 'занято из ' + bytes(limits.databaseBytes),
      warning: database >= 0.8 ? 'Место кончается. Покажи этот экран нейросети: она предложит, что убрать.' : null },
    { key: 'files', name: 'Файлы', value: bytes(fileBytes), share: storage,
      about: 'занято из ' + bytes(limits.fileBytes) + (fits > 0 ? ', влезет ещё около ' + fits + ' превью' : ''),
      warning: storage >= 0.8 ? 'Место кончается. Сотри превью удалённых проектов.' : null },
    { key: 'links', name: 'Подключения', value: connections + ' из ' + maxConnections, share: links, about: 'к базе прямо сейчас',
      warning: links >= 0.8 ? 'Почти предел: студия может отвечать с задержкой.' : null }
  ]
}

// Расход по дням из чисел «всего потрачено»: рост относится к дню, когда его увидели. null — до начала наблюдений.
export function spendingDays(points, days, now = new Date()) {
  const start = value => { const date = new Date(value); date.setHours(0, 0, 0, 0); return date }
  const spent = new Map()
  points.forEach((point, index) => {
    const key = start(point.at).getTime()
    spent.set(key, (spent.get(key) ?? 0) + (index ? Math.max(0, point.total - points[index - 1].total) : 0))
  })
  return Array.from({ length: days }, (_, index) => {
    const date = start(now)
    date.setDate(date.getDate() - (days - 1 - index))
    const known = points.length > 0 && date >= start(points[0].at)
    return { date, spent: known ? spent.get(date.getTime()) ?? 0 : null }
  })
}

// Что собралось с прошлого обновления. known — id готовых файлов, null — первая загрузка: о старом не сообщаем.
export function freshArtifacts(known, data) {
  if (!known) return []
  return data.artifacts.filter(item => !known.has(item.id)).map(item => {
    const project = data.projects.find(entry => entry.id === data.revisions.find(version => version.id === item.revision_id)?.project_id)
    return project && { profile: item.profile, title: project.title }
  }).filter(Boolean)
}

export function projectSteps({ project, selected, preview, final, finalJob, notes }) {
  const steps = [
    { key: 'brief', label: 'Задание', done: Boolean(selected || project.brief?.trim()) },
    { key: 'edit', label: 'Монтаж', done: Boolean(selected) },
    { key: 'preview', label: 'Превью', done: Boolean(preview) },
    { key: 'review', label: 'Правки', done: Boolean(finalJob || final), count: notes.length },
    { key: 'final', label: 'Финал', done: Boolean(final) },
  ]
  const first = steps.findIndex(step => !step.done)
  const current = first === -1 ? steps.length - 1 : first
  return steps.map(({ key, label, done, count }, index) => ({
    key, label, count: count ?? 0,
    state: index === current && (first !== -1 || index === steps.length - 1) ? 'current' : done ? 'done' : 'todo',
  }))
}

// The one thing to do next, shown under the project's title. `action` is the main button, null while there is nothing to press.
// `desktop` is false on the site: sources and Claude Code live only in the program.
export function nextStep({ desktop, hasSource, selected, details, wrongEngine, previewHint, finalHint }) {
  if (!selected) {
    if (!desktop) return { tone: 'todo', title: 'Версий пока нет',
      text: 'Сохрани первую версию в программе на компьютере или загрузи готовую монтажную карту.', action: 'importMap', label: 'Импортировать карту' }
    if (!hasSource) return { tone: 'todo', title: 'Добавь исходник',
      text: 'Видео скопируется в общую папку, и сборщик сможет его прочитать.', action: 'addSource', label: 'Добавить исходник' }
    return { tone: 'todo', title: 'Смонтируй первую версию',
      text: 'Открой проект в Claude Code, а когда монтаж готов, сохрани версию.', action: 'openClaude', label: 'Открыть в Claude Code' }
  }
  const { artifact, preview, final, finalJob, notes } = details
  const active = job => job?.state === 'queued' || job?.state === 'running'
  const rebuild = { action: 'rebuild', label: 'Пересобрать на текущем движке' }
  const waiting = (name, job, hint) => ({ tone: 'wait', title: name + ': ' + jobLabel(job).toLocaleLowerCase('ru-RU'),
    ...(job.state === 'running' && Number.isFinite(job.percent) ? { percent: job.percent } : {}),
    text: job.state === 'queued' ? hint : job.worker_name ? 'Собирает ' + job.worker_name + '.' : '',
    ...(job.state === 'queued' && wrongEngine ? rebuild : { action: null }) })
  const failed = (name, job) => ({ tone: 'bad', title: name + ' не удалось собрать',
    text: (job.worker_name ? job.worker_name + ': ' : '') + (job.error ?? 'Причина в разделе «Диагностика».') })

  if (final) return { tone: 'done', title: 'Финал готов', text: 'Файл лежит на Google Диске. Если собирал Windows, он есть и в общей папке — «Финалы».', action: 'openFinal', label: 'Открыть финал' }
  if (active(finalJob)) return waiting('Финал', finalJob, finalHint)
  if (!artifact) {
    if (active(preview)) return waiting('Превью', preview, previewHint)
    if (preview?.state === 'failed') return { ...failed('Превью', preview),
      ...(wrongEngine ? rebuild : { action: 'buildPreview', label: 'Повторить сборку' }) }
    return { tone: 'todo', title: 'Версия ещё не собрана', text: 'Собери превью, чтобы посмотреть ролик и оставить правки.',
      action: 'buildPreview', label: 'Собрать превью' }
  }
  if (finalJob?.state === 'failed') return { ...failed('Финал', finalJob), action: 'buildFinal', label: 'Повторить сборку финала' }
  if (notes.length) {
    const count = notes.length + ' ' + plural(notes.length, 'правка', 'правки', 'правок')
    return desktop ? { tone: 'todo', title: count + ' к этой версии', text: 'Открой Claude Code и напиши «внеси правки»: он увидит их сам.',
      action: 'openClaude', label: 'Открыть в Claude Code' } :
      { tone: 'todo', title: count + ' к этой версии', text: 'Внести их можно в программе на компьютере.', action: null }
  }
  return { tone: 'todo', title: 'Превью готово', text: 'Посмотри ролик и оставь правки. Если всё хорошо, собирай финал.',
    action: 'buildFinal', label: 'Собрать финал' }
}

const percent = value => Math.round(Math.min(100, Math.max(0, value)) * 100) / 100

export function timelineLanes(revision) {
  const segments = revision?.cut?.segments ?? []
  const durationMs = segments.length ? timelineDurationMs(segments) : 0
  if (!durationMs) return { durationMs: 0, cuts: [], inserts: [], captions: [], sound: null }
  let offset = 0
  const cuts = segments.map(({ start, end }) => {
    const left = percent(offset / durationMs * 100)
    offset += (end - start) * 1000
    return { left, width: percent((end - start) * 1000 / durationMs * 100) }
  })
  // Events anchored to the source video have no fixed place on the edited timeline, so they are not drawn.
  const onTimeline = item => item.anchor !== 'source'
  const lane = item => ({ left: percent(item.startMs / durationMs * 100), width: percent((item.endMs - item.startMs) / durationMs * 100) })
  return {
    durationMs, cuts,
    inserts: (revision.inserts ?? []).filter(onTimeline).map(item => ({ ...lane(item),
      label: item.sketch?.name ?? findGraphic(item.presetId)?.title ?? findTechnique(item.presetId)?.code ?? findPreset(item.presetId)?.title ?? 'Вставка' })),
    // Титров в карте нет, а расшифровка есть — их пишет сборщик по речи на весь ролик.
    captions: !revision.captions?.length && revision.transcriptAssetId ? [{ left: 0, width: 100, automatic: true }] :
      (revision.captions ?? []).filter(onTimeline).map(lane),
    sound: { music: Boolean(revision.mix?.music) },
  }
}

export function commentMarkers(notes, durationMs) {
  return notes.map(note => ({
    id: note.id,
    left: durationMs > 0 ? percent(note.time_ms / durationMs * 100) : 0,
    initial: note.author_name?.trim() ? note.author_name.trim()[0].toLocaleUpperCase('ru-RU') : '?',
    timeMs: note.time_ms,
    author: note.author_name,
  }))
}

export function hotkey({ key, shiftKey, ctrlKey, metaKey, altKey, targetTag, editable, dialogOpen }) {
  if (editable || dialogOpen || ctrlKey || metaKey || altKey) return null
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(targetTag)) return null
  if (key === ' ') return targetTag === 'BUTTON' ? null : { type: 'toggle' }
  if (key === 'ArrowLeft' || key === 'ArrowRight')
    return { type: 'seek', deltaMs: (key === 'ArrowLeft' ? -1 : 1) * (shiftKey ? 1000 : 33) }
  if (['c', 'C', 'с', 'С'].includes(key)) return { type: 'comment' }
  if (['f', 'F', 'а', 'А'].includes(key)) return { type: 'fullscreen' }
  if (['m', 'M', 'ь', 'Ь'].includes(key)) return { type: 'mute' }
  return null
}
export async function archiveWithReadback(archive, readState, projectId) {
  try {
    const item = await archive()
    if (item?.id === projectId && item.archived_at) return item
    throw new StudioTransportError(undefined, 'Studio не получила подтверждение переноса.')
  } catch (error) {
    if (!(error instanceof StudioTransportError)) throw error
    const state = await readState().catch(() => null)
    const archived = state?.trash?.find(item => item.id === projectId)
    if (archived) return archived
    if (state?.projects?.some(item => item.id === projectId)) {
      throw new StudioTransportError(error.traceId, 'Проект по-прежнему активен. Можно повторить перенос.')
    }
    throw new StudioTransportError(error.traceId, 'Не удалось проверить результат переноса. После восстановления связи проверь корзину.')
  }
}

