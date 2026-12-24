import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { roleOf, roles } from '../packages/ui/sounds.mjs'
import { builderSummary, commentMarkers, contrast, filterProjects, freshArtifacts, taskTitle, hotkey, latestCheck, nextStep, originalSources, palette, plural, projectSteps, queueHint, sourceSummary, speechNamesOf, projectStatus, projectSummary,
  stages, timecode, timelineLanes, versionDetails, versionStatus } from '../packages/ui/model.mjs'

test('palette text pairs meet 4.5:1', () => {
  for (const [fg, bg] of [['text','bg'],['text2','s2'],['text2','s3'],['muted','bg'],['muted','s1'],['muted','s2'],['acc','bg'],['acc','s1'],['onAcc','acc'],['onAcc','text'],['ok','s1'],['bad','bg'],['bad','s1'],['onAcc','bad'],['text2','s1'],['muted','s3'],
    ['onAcc','gold'],['onAcc','coral'],['onAcc','violet'],['onAcc','mint'],['gold','bg'],['coral','bg'],['violet','bg']])
    assert.ok(contrast(palette[fg], palette[bg]) >= 4.5, fg + ' on ' + bg)
  assert.equal(contrast('#FFFFFF', '#000000').toFixed(1), '21.0')
})

test('a source sent again with names stays the same source with a fresher check', () => {
  const asset = { id: 'one', path: 'a.mp4', sha256: 'a' }
  const first = { asset, status: 'ready' }
  const named = { asset: { ...asset, id: 'two', names: 'Патонг' }, status: 'checking' }
  const cleared = { asset: { ...asset, id: 'three', names: '' }, status: 'waiting' }
  assert.deepEqual(originalSources([named, first]), [first])
  assert.equal(latestCheck(first, [named, first]), named)
  assert.equal(latestCheck(first, [first]), first)
  assert.equal(speechNamesOf([named, first]), 'Патонг')
  assert.equal(speechNamesOf([cleared, named, first]), '')
  assert.equal(speechNamesOf([first]), '')
})

test('the studio tells builders apart', () => {
  const engineReleaseId = 'a'.repeat(40)
  const mac = { id: 'm', name: 'Mac редактора', engineReleaseId, canExport: true }
  const windows = { id: 'w', name: 'Windows автора', engineReleaseId, canExport: false }
  const source = { status: 'ready', checks: [{ workerId: 'm', status: 'ready' }, { workerId: 'w', status: 'waiting' }] }
  const hint = (online, profile = 'preview', own = source) => queueHint({ profile, engineReleaseId, source: own, online })
  assert.equal(builderSummary([]), 'Сборщики не в сети')
  assert.equal(builderSummary([windows]), 'Windows автора в сети')
  assert.equal(builderSummary([mac, windows]), 'В сети: Mac редактора, Windows автора')
  assert.equal(sourceSummary(source, [mac, windows]), 'Mac редактора: исходник готов · Windows автора: ждёт файл из Google Drive')
  assert.equal(sourceSummary({ status: 'ready', checks: [] }, [windows]), 'Windows автора: ещё не проверял исходник')
  assert.equal(sourceSummary({ status: 'checking' }, [mac]), 'Mac редактора: проверяет исходник и расшифровывает речь') // прежний сервер
  assert.equal(hint([mac, windows]), 'Задание в очереди.')
  assert.equal(hint([windows]), 'Сборка начнётся, когда сборщик проверит исходник.')
  assert.equal(hint([windows], 'final'), 'Финал ждёт Google Диск: запусти его на компьютере со сборщиком, и сборка начнётся сама.')
  assert.equal(hint([mac, windows], 'final'), 'Задание в очереди.')
  assert.match(hint([{ ...mac, engineReleaseId: 'b'.repeat(40) }]), /Пересобрать/)
  assert.match(hint([]), /не в сети/)
  assert.equal(hint([windows], 'preview', null), 'Задание в очереди.')
})

test('stages map is exported verbatim', () => {
  assert.deepEqual(stages, { queued: 'В очереди', preparing: 'Подготовка', rendering: 'Рендер', uploading: 'Загрузка',
    running: 'Сборка', succeeded: 'Готово', failed: 'Ошибка сборки' })
})

test('plural picks the Russian form', () => {
  const f = n => plural(n, 'правка', 'правки', 'правок')
  assert.deepEqual([1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 111].map(f),
    ['правка', 'правки', 'правки', 'правок', 'правок', 'правок', 'правок', 'правка', 'правки', 'правок', 'правок'])
})

test('version status order', () => {
  const job = (profile, state, extra) => ({ revision_id: 'r', profile, state, ...extra })
  const art = profile => ({ revision_id: 'r', profile })
  assert.deepEqual(versionStatus('r', [], []), { key: 'none', label: 'Не собрано' })
  assert.deepEqual(versionStatus('r', [job('preview', 'failed')], []), { key: 'failed', label: 'Ошибка сборки' })
  assert.deepEqual(versionStatus('r', [], [art('preview')]), { key: 'preview', label: 'Превью готово' })
  assert.deepEqual(versionStatus('r', [], [art('preview'), art('final')]), { key: 'final', label: 'Финал готов' })
  assert.deepEqual(versionStatus('r', [job('final', 'running', { phase: 'rendering' })], [art('preview')]), { key: 'building', label: 'Рендер' })
  assert.deepEqual(versionStatus('r', [job('preview', 'queued')], []), { key: 'building', label: 'В очереди' })
  assert.deepEqual(versionStatus('r', [job('preview', 'running')], []), { key: 'building', label: 'Сборка' })
  // финал важнее идущей сборки
  assert.equal(versionStatus('r', [job('preview', 'running')], [art('final')]).key, 'final')
  // чужая версия не мешает
  assert.equal(versionStatus('r', [{ revision_id: 'x', profile: 'preview', state: 'running' }], []).key, 'none')
})

const project = (id, title, brief = '') => ({ id, title, brief })
const rev = (id, project_id) => ({ id, project_id, author_name: 'Аня', created_at: '2026-01-01' })
const world = () => ({
  projects: [project('empty', 'Пусто'), project('build', 'Сборка'), project('fail', 'Сбой'), project('fin', 'Финал'),
    project('rv2', 'Кофейня «Зерно»'), project('rv5', 'Пять'), project('prev', 'Превью'), project('draft', 'Черновик')],
  revisions: [rev('b1', 'build'), rev('f1', 'fail'), rev('fi1', 'fin'), rev('r2', 'rv2'), rev('r5', 'rv5'), rev('p1', 'prev'),
    rev('d1', 'draft'), rev('d0', 'draft')],
  jobs: [
    { revision_id: 'b1', profile: 'preview', state: 'running' },
    { revision_id: 'f1', profile: 'preview', state: 'failed' },
  ],
  artifacts: [
    { revision_id: 'b1', profile: 'final' }, // финал есть, но идёт новая сборка — финал важнее по versionStatus
    { revision_id: 'fi1', profile: 'final' },
    { revision_id: 'r2', profile: 'preview' },
    { revision_id: 'r5', profile: 'preview' },
    { revision_id: 'p1', profile: 'preview' },
  ],
  comments: [
    ...[1, 2].map(i => ({ id: 'c2' + i, revision_id: 'r2', time_ms: 0, author_name: 'К', text: 't' })),
    ...[1, 2, 3, 4, 5].map(i => ({ id: 'c5' + i, revision_id: 'r5', time_ms: 0, author_name: 'К', text: 't' })),
    { id: 'cf', revision_id: 'fi1', time_ms: 0, author_name: 'К', text: 't' },
  ],
})

test('project status priority and plural', () => {
  const data = world()
  assert.deepEqual(projectStatus('empty', data), { key: 'empty', label: 'Нет версий', count: 0 })
  assert.equal(projectStatus('fail', data).key, 'failed')
  assert.equal(projectStatus('fail', data).label, 'Ошибка сборки')
  assert.equal(projectStatus('fin', data).key, 'final') // финал важнее правок
  assert.equal(projectStatus('fin', data).label, 'Финал готов')
  assert.deepEqual(projectStatus('rv2', data), { key: 'review', label: '2 правки', count: 2 })
  assert.deepEqual(projectStatus('rv5', data), { key: 'review', label: '5 правок', count: 5 })
  assert.equal(projectStatus('prev', data).key, 'preview')
  assert.equal(projectStatus('prev', data).label, 'Превью готово')
  assert.deepEqual(projectStatus('draft', data), { key: 'draft', label: 'Черновик', count: 0 })
  // building важнее всего: сборка идёт, даже если финал уже когда-то был → здесь финал есть, поэтому final
  data.artifacts = data.artifacts.filter(a => a.revision_id !== 'b1')
  assert.equal(projectStatus('build', data).key, 'building')
  data.jobs.push({ revision_id: 'r2', profile: 'preview', state: 'queued' })
  assert.equal(projectStatus('rv2', data).key, 'building') // building важнее правок
  // смотрится только последняя версия (первая в списке)
  assert.equal(projectStatus('draft', { ...data, revisions: [rev('d1', 'draft')],
    comments: [{ id: 'z', revision_id: 'd1', time_ms: 0, author_name: 'К', text: 't' }] }).label, '1 правка')
})

test('summary and filter by status and query', () => {
  const data = world()
  assert.deepEqual(projectSummary(data), { all: 8, waiting: 6, review: 2, building: 0, final: 2 })
  // failed не входит в building
  assert.equal(projectSummary(data).building, 0)
  assert.deepEqual(filterProjects(data.projects, data, 'review', '').map(p => p.id), ['rv2', 'rv5'])
  assert.deepEqual(filterProjects(data.projects, data, 'final', '').map(p => p.id), ['build', 'fin'])
  assert.equal(filterProjects(data.projects, data, 'all', '').length, 8)
  assert.deepEqual(filterProjects(data.projects, data, 'all', 'зерно').map(p => p.id), ['rv2'])
  assert.deepEqual(filterProjects(data.projects, data, 'review', 'ЗЕРНО').map(p => p.id), ['rv2'])
  assert.deepEqual(filterProjects(data.projects, data, 'building', ''), [])
  assert.equal(filterProjects(data.projects, data, 'waiting', '').length, 6)
})

test('steps: first unfinished is current, review counts notes', () => {
  const states = args => projectSteps(args).map(s => s.state)
  const base = { project: { brief: '' }, selected: null, preview: null, final: null, finalJob: null, notes: [] }
  const steps = projectSteps(base)
  assert.deepEqual(steps.map(s => s.key), ['brief', 'edit', 'preview', 'review', 'final'])
  assert.deepEqual(steps.map(s => s.label), ['Задание', 'Монтаж', 'Превью', 'Правки', 'Финал'])
  assert.deepEqual(states(base), ['current', 'todo', 'todo', 'todo', 'todo'])
  assert.deepEqual(states({ ...base, project: { brief: '  ' } }), ['current', 'todo', 'todo', 'todo', 'todo'])
  assert.deepEqual(states({ ...base, project: { brief: 'x' } }), ['done', 'current', 'todo', 'todo', 'todo'])
  assert.deepEqual(states({ ...base, project: { brief: 'x' }, selected: {}, preview: {} }), ['done', 'done', 'done', 'current', 'todo'])
  // без текста задания ролик с версией всё равно ушёл дальше: этап должен совпадать со «следующим шагом»
  assert.deepEqual(states({ ...base, selected: {}, preview: {} }), ['done', 'done', 'done', 'current', 'todo'])
  const notes = [{}, {}, {}]
  const withFinal = projectSteps({ project: { brief: 'x' }, selected: {}, preview: {}, final: {}, finalJob: null, notes })
  assert.deepEqual(withFinal.map(s => s.state), ['done', 'done', 'done', 'done', 'current'])
  assert.equal(withFinal[3].count, 3)
  // «сделан» считается по каждому шагу отдельно: текущий — первый несделанный, остальные сделанные остаются done
  assert.deepEqual(states({ ...base, finalJob: {} }), ['current', 'todo', 'todo', 'done', 'todo'])
  assert.deepEqual(states({ project: { brief: 'x' }, selected: {}, preview: {}, final: null, finalJob: {}, notes: [] }),
    ['done', 'done', 'done', 'done', 'current'])
})

test('timeline lanes are proportional and labelled', () => {
  const lanes = timelineLanes({ cut: { segments: [{ start: 0, end: 3 }, { start: 10, end: 11 }] },
    inserts: [{ startMs: 1000, endMs: 2000, presetId: 'vox-v08' }, { startMs: 0, endMs: 500 }], captions: [{ startMs: 0, endMs: 1000 }] })
  assert.equal(lanes.durationMs, 4000)
  assert.deepEqual(lanes.cuts.map(c => [c.left, c.width]), [[0, 75], [75, 25]])
  assert.deepEqual(lanes.inserts.map(i => i.label), ['V08', 'Вставка'])
  assert.deepEqual(lanes.inserts.map(i => [i.left, i.width]), [[25, 25], [0, 12.5]])
  assert.deepEqual(lanes.captions, [{ left: 0, width: 25 }])
  assert.deepEqual(timelineLanes(null), { durationMs: 0, cuts: [], inserts: [], captions: [], sound: null })
  assert.deepEqual(timelineLanes({ cut: { segments: [] } }), { durationMs: 0, cuts: [], inserts: [], captions: [], sound: null })
})

test('comment markers clamp and survive unknown duration', () => {
  const m = commentMarkers([{ id: 'a', time_ms: 50000, author_name: 'анна' }, { id: 'b', time_ms: 1000, author_name: '' }], 40000)
  assert.deepEqual(m.map(x => [x.left, x.initial]), [[100, 'А'], [2.5, '?']])
  assert.deepEqual(m[0], { id: 'a', left: 100, initial: 'А', timeMs: 50000, author: 'анна' })
  assert.equal(commentMarkers([{ id: 'a', time_ms: 5, author_name: 'Г' }], 0)[0].left, 0)
})

test('hotkeys never fire while typing or in a dialog', () => {
  assert.deepEqual(hotkey({ key: ' ', targetTag: 'DIV' }), { type: 'toggle' })
  assert.deepEqual(hotkey({ key: 'ArrowRight', shiftKey: true, targetTag: 'DIV' }), { type: 'seek', deltaMs: 1000 })
  assert.deepEqual(hotkey({ key: 'ArrowLeft', targetTag: 'DIV' }), { type: 'seek', deltaMs: -33 })
  assert.deepEqual(hotkey({ key: 'с', targetTag: 'DIV' }), { type: 'comment' })
  assert.deepEqual(hotkey({ key: 'C', targetTag: 'DIV' }), { type: 'comment' })
  for (const e of [{ key: ' ', targetTag: 'TEXTAREA' }, { key: 'c', targetTag: 'INPUT' }, { key: ' ', targetTag: 'BUTTON' },
    { key: 'c', targetTag: 'DIV', editable: true }, { key: ' ', targetTag: 'DIV', dialogOpen: true }, { key: 'c', targetTag: 'DIV', ctrlKey: true },
    { key: ' ', targetTag: 'DIV', metaKey: true }, { key: 'ArrowLeft', targetTag: 'DIV', altKey: true }, { key: 'x', targetTag: 'DIV' }])
    assert.equal(hotkey(e), null)
})

test('F toggles fullscreen and M toggles sound, on Latin and Cyrillic layouts, with the same guards', () => {
  for (const key of ['f', 'F', 'а', 'А']) assert.deepEqual(hotkey({ key, targetTag: 'DIV' }), { type: 'fullscreen' })
  for (const key of ['m', 'M', 'ь', 'Ь']) assert.deepEqual(hotkey({ key, targetTag: 'DIV' }), { type: 'mute' })
  for (const key of ['f', 'а', 'm', 'ь']) {
    for (const e of [{ targetTag: 'TEXTAREA' }, { targetTag: 'INPUT' }, { targetTag: 'SELECT' }, { targetTag: 'DIV', editable: true },
      { targetTag: 'DIV', dialogOpen: true }, { targetTag: 'DIV', ctrlKey: true }, { targetTag: 'DIV', metaKey: true },
      { targetTag: 'DIV', altKey: true }])
      assert.equal(hotkey({ key, ...e }), null, key + ' ' + JSON.stringify(e))
  }
})

test('timeline lanes skip inserts and captions anchored to the source', () => {
  const lanes = timelineLanes({ cut: { segments: [{ start: 0, end: 4 }] },
    inserts: [{ startMs: 0, endMs: 1000, anchor: 'source' }, { startMs: 1000, endMs: 2000, anchor: 'timeline' }],
    captions: [{ startMs: 0, endMs: 1000, anchor: 'source' }, { startMs: 2000, endMs: 3000 }] })
  assert.deepEqual(lanes.inserts.map(i => [i.left, i.width]), [[25, 25]])
  assert.deepEqual(lanes.captions, [{ left: 50, width: 25 }])
})

test('timecode shows minutes, seconds and hundredths', () => {
  assert.equal(timecode(12080), '00:12.08')
  assert.equal(timecode(47000), '00:47.00')
  assert.equal(timecode(569.9999999), '00:00.57')
  assert.equal(timecode(61994), '01:01.99')
  assert.equal(timecode(59999), '01:00.00')
  for (const value of [undefined, null, -40, NaN, Infinity]) assert.equal(timecode(value), '00:00.00')
})

test('versionDetails gathers what one version has, newest job first', () => {
  const data = {
    artifacts: [{ id: 'p', revision_id: 'r1', profile: 'preview' }, { id: 'f', revision_id: 'r1', profile: 'final' },
      { id: 'p2', revision_id: 'r2', profile: 'preview' }],
    jobs: [{ id: 'j3', revision_id: 'r1', profile: 'final', state: 'queued' }, { id: 'j2', revision_id: 'r1', profile: 'preview', state: 'succeeded' },
      { id: 'j1', revision_id: 'r1', profile: 'preview', state: 'failed' }, { id: 'j0', revision_id: 'r2', profile: 'preview', state: 'failed' }],
    comments: [{ id: 'c1', revision_id: 'r1' }, { id: 'c2', revision_id: 'r2' }, { id: 'c3', revision_id: 'r1' }],
  }
  const own = versionDetails(data, 'r1')
  assert.equal(own.artifact.id, 'p')
  assert.equal(own.final.id, 'f')
  assert.deepEqual(own.jobs.map(job => job.id), ['j3', 'j2', 'j1'])
  assert.equal(own.preview.id, 'j2')
  assert.equal(own.finalJob.id, 'j3')
  assert.deepEqual(own.notes.map(note => note.id), ['c1', 'c3'])
  assert.deepEqual(own.status, versionStatus('r1', data.jobs, data.artifacts))
  const none = versionDetails(data, undefined)
  assert.deepEqual([none.artifact, none.final, none.preview, none.finalJob, none.jobs, none.notes],
    [undefined, undefined, undefined, undefined, [], []])
  assert.equal(none.status.key, 'none')
})

test('theme.css contains every palette color', () => {
  const css = readFileSync(new URL('../packages/ui/theme.css', import.meta.url), 'utf8').toUpperCase()
  for (const [name, hex] of Object.entries(palette)) assert.ok(css.includes(hex), name + ' ' + hex)
})

test('the next step has one main button for every stage', () => {
  const step = (details = {}, rest = {}) => {
    const { tone, title, text, action, label } = nextStep({ desktop: true, hasSource: true, selected: {}, wrongEngine: false,
      previewHint: 'подсказка превью', finalHint: 'подсказка финала', ...rest,
      details: { artifact: undefined, preview: undefined, final: undefined, finalJob: undefined, notes: [], ...details } })
    return { tone, title, text, action, label }
  }
  const artifact = {}
  assert.equal(step({}, { selected: null, hasSource: false }).action, 'addSource')
  assert.equal(step({}, { selected: null }).action, 'openClaude')
  assert.equal(step({}, { selected: null, desktop: false }).action, 'importMap')
  assert.equal(step().action, 'buildPreview')
  const queued = step({ preview: { state: 'queued' } })
  assert.deepEqual([queued.title, queued.text, queued.action], ['Превью: в очереди', 'подсказка превью', null])
  assert.equal(step({ preview: { state: 'queued' } }, { wrongEngine: true }).action, 'rebuild')
  assert.equal(step({ preview: { state: 'running', phase: 'rendering', worker_name: 'Mac редактора' } }).text, 'Собирает Mac редактора.')
  const failed = step({ preview: { state: 'failed', worker_name: 'Mac редактора', error: 'нет файла' } })
  assert.deepEqual([failed.tone, failed.text, failed.label], ['bad', 'Mac редактора: нет файла', 'Повторить сборку'])
  assert.equal(step({ preview: { state: 'failed' } }, { wrongEngine: true }).label, 'Пересобрать на текущем движке')
  assert.equal(step({ artifact }).action, 'buildFinal')
  assert.deepEqual([step({ artifact, notes: [{}, {}] }).title, step({ artifact, notes: [{}, {}] }).action], ['2 правки к этой версии', 'openClaude'])
  assert.equal(step({ artifact, notes: [{}] }, { desktop: false }).action, null) // на сайте Claude Code нет
  assert.equal(step({ artifact, notes: [{}], finalJob: { state: 'queued' } }).text, 'подсказка финала')
  assert.equal(step({ artifact, finalJob: { state: 'failed', error: 'Drive' } }).label, 'Повторить сборку финала')
  assert.equal(step({ artifact, notes: [{}], final: {}, finalJob: { state: 'succeeded' } }).action, 'openFinal')
})

test('a task in plain words gives the project its title', () => {
  assert.equal(taskTitle('  Рилс для «Зерна»  про десерт.\nПодробности ниже'), 'Рилс для «Зерна» про десерт')
  const long = taskTitle('Вертикальный рилс для кофейни «Зерно» про новый десерт, короткое меню и приглашение прийти в субботу утром')
  assert.ok(long.length <= 60 && !/[\s,]$/.test(long), long)
  assert.equal(taskTitle('а'.repeat(90)).length, 60)
  assert.equal(taskTitle(' … '), 'Новый ролик')
})

test('only builds that finished after the first load are announced', () => {
  const data = { projects: [{ id: 'p', title: 'Зерно' }], revisions: [{ id: 'r', project_id: 'p' }],
    artifacts: [{ id: 'a', revision_id: 'r', profile: 'preview' }, { id: 'lost', revision_id: 'none', profile: 'preview' }] }
  assert.deepEqual(freshArtifacts(null, data), [])
  assert.deepEqual(freshArtifacts(new Set(['a']), data), [])
  assert.deepEqual(freshArtifacts(new Set(), data), [{ profile: 'preview', title: 'Зерно' }])
})

test('timeline shows the layers a version really has', () => {
  const cut = { segments: [{ start: 0, end: 2 }] }
  const spoken = timelineLanes({ cut, captions: [], transcriptAssetId: 't', mix: { voice: true, music: { assetId: 'm' } },
    inserts: [{ startMs: 0, endMs: 1000, sketch: { name: 'Чашка' } }] })
  assert.deepEqual([spoken.captions, spoken.sound, spoken.inserts[0].label], [[{ left: 0, width: 100, automatic: true }], { music: true }, 'Чашка'])
  const plain = timelineLanes({ cut })
  assert.deepEqual([plain.captions, plain.sound], [[], { music: false }])
})

test('every button has a sound that fits its weight, and a silent one stays silent', () => {
  const button = (classes = [], dataset = {}, around = false, disabled = false) => {
    const element = { disabled, dataset, getAttribute: () => null, matches: selector => classes.some(name => selector === '.' + name),
      closest: selector => selector.startsWith('nav') ? around ? {} : null : element }
    return element
  }
  assert.equal(roleOf(button()), 'key')
  assert.equal(roleOf(button(['primary-button'])), 'main')
  assert.equal(roleOf(button([], {}, true)), 'nav')
  assert.equal(roleOf(button(['primary-button'], { sound: 'final' })), 'final')
  assert.equal(roleOf(button([], { sound: 'none' })), null)
  assert.equal(roleOf(button([], {}, false, true)), null)
  assert.equal(roleOf({ closest: () => null }), null)
  const used = ['Studio', 'TopBar', 'ProjectsHome', 'ProjectView', 'Player', 'Layers', 'ReviewPanel'].flatMap(name =>
    [...readFileSync(new URL('../packages/ui/' + name + '.jsx', import.meta.url), 'utf8').matchAll(/(?:data-sound="|[^.]play\(')([a-z]+)/g)].map(match => match[1]))
  for (const role of new Set(used)) assert.ok(role === 'none' || roles.includes(role), role)
})
