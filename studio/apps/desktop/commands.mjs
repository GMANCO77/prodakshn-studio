import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, realpath, rm, stat } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { catalogText, darkOnVideo, clientsFolder, drawingText, explainRevision, fillSketch, findLook, graphicText, layoutPlan, lookValue, lookWarnings, mediaPath, phrasesOf, planText, reelWarnings, sketchOf, sketchPreset, sketchValue, sketchWarnings,
  StudioError, stylesText, techniqueText, timelineDurationMs, transcriptLines, wantsFast, withCurrentEngine, withPaths, wordy } from './contracts.mjs'
import { describeDraftDurations, durationFile, sourceTimingFile, targetFromSeconds, reviewTiming } from './duration.mjs'
import { CommandError, inside, readObject, writeAtomically, writeObject, authorizeBuild, rememberBuild } from './draft-state.mjs'
import { rememberAssets } from './draft-assets.mjs'
import { draftWithTranscript, findTranscript } from './transcript.mjs'
import { describeSheet, frameSheet, frameTimes } from './frames.mjs'
import { clientOf, findOnShelf, readShelf, saveToShelf, shelfFolder } from './style-shelf.mjs'
import { readClient } from './clients.mjs'

// Команды, которыми Claude Code работает с проектом через открытую студию.
export class NotSignedIn extends Error {
  constructor() { super('Открой Продакшн Студио и войди, затем повтори команду.') }
}
export { CommandError, inside, readObject, writeAtomically, writeObject } from './draft-state.mjs'

const kinds = {
  изображение: { extensions: ['png', 'jpg', 'jpeg', 'webp'], max: 50 * 1024 ** 2 },
  видео: { extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv'], max: 100 * 1024 ** 3 },
  звук: { extensions: ['mp3', 'wav', 'm4a'], max: 200 * 1024 ** 2 },
  шрифт: { extensions: ['ttf', 'otf', 'woff2'], max: 20 * 1024 ** 2 }
}
const kindOf = path => Object.keys(kinds).find(kind => kinds[kind].extensions.includes(extname(path).slice(1).toLowerCase())) ?? 'другое'
const megabytes = size => (size / 1024 ** 2).toFixed(1).replace('.', ',')
const names = 'plan, montage, styles, style, style-save, style-note, catalog, graphic, drawing, technique, brief, transcript, frames, notes, files, add-file, duration, check, build'
// Claude Code часто запускает команды параллельно. Команды одного черновика идут по очереди,
// иначе два add-file прочитают карту одновременно и один файл потеряется.
const queues = new Map()
export function withDraftLock(key, task) {
  const previous = queues.get(key) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(task)
  const tail = next.catch(() => {})
  queues.set(key, tail)
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key) })
  return next
}

// Одно слово в разных падежах: «Зерно» и «Зерна», «кофейня» и «кофейни». Короткие слова — только точно.
function sameWord(a, b) {
  if (a === b) return true
  const short = Math.min(a.length, b.length)
  let common = 0
  while (common < short && a[common] === b[common]) common++
  return short >= 4 && common >= short - 1 && Math.abs(a.length - b.length) <= 2
}
const plain = text => text.toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const isVertical = card => card.format ? ['9:16', '4:5'].includes(card.format) : card.compositionId === 'studio-vox'

// Что пройдёт проверку, но будет плохо смотреться: мелко, на месте субтитров, не успеют прочитать.
// own — заготовки клиента: их вид уже одобрил человек, переделывать не просим.
function designAdvice(card, own = []) {
  const lines = card.look ? lookWarnings(card.look).map(text => 'стиль: ' + text) : []
  const captions = Boolean(card.captions.length || card.transcriptAssetId)
  const ready = insert => own.some(({ name, background }) => name === insert.sketch?.name && background === insert.sketch.background)
  const sketches = card.inserts.map(insert => ready(insert) ? null : sketchOf(insert, isVertical(card), card.look))
  if (card.look) lines.push(...reelWarnings({ inserts: card.inserts, sketches, segments: card.cut.segments, durationMs: timelineDurationMs(card.cut.segments) }).map(text => 'ролик: ' + text))
  card.inserts.forEach((insert, index) => {
    const sketch = sketches[index]
    if (!sketch) return
    for (const text of sketchWarnings(sketch, { durationMs: insert.endMs - insert.startMs, vertical: isVertical(card), captions, look: card.look })) {
      lines.push('вставка №' + (index + 1) + ' (' + insert.presetId + '): ' + text)
    }
  })
  return lines
}

export function createCommands({ draftDir, mediaRoot, projectId, api, confirmBuild, ffmpeg = 'ffmpeg', download = fetch, wait = delay, now = Date.now }) {
  async function currentDraft() {
    try {
      const snapshot = await draftWithTranscript(draftDir, mediaRoot)
      if (!snapshot.card) throw new CommandError('Черновика нет: добавь исходник в Studio.')
      return snapshot
    } catch (error) {
      if (error instanceof CommandError) throw error
      throw new CommandError('Карта не читается: ' + error.message.replace(/\.$/, '') + '.')
    }
  }
  async function draft() { return (await currentDraft()).card }
  async function call(path, init) {
    try {
      return await api(path, init)
    } catch (error) {
      if (error instanceof NotSignedIn || error instanceof CommandError) throw error
      throw new CommandError(error?.message || 'Студия не ответила.')
    }
  }
  async function media() {
    if (!mediaRoot) throw new CommandError('Общая папка медиа не выбрана. Добавь исходник в Studio, чтобы выбрать её.')
    return realpath(mediaRoot).catch(() => { throw new CommandError('Общая папка медиа недоступна. Проверь Google Drive.') })
  }
  // Путь относительно общей папки: те же правила, что у путей в монтажной карте, и без выхода наружу.
  async function resolveMedia(input, { folder = false } = {}) {
    const root = await media()
    if (folder && !input) return { root, path: root, relativePath: '' }
    let relativePath
    try {
      relativePath = mediaPath(input.replace(/\/+$/, ''))
    } catch (error) {
      if (error instanceof StudioError) throw new CommandError('Путь должен быть внутри общей папки, например Клиенты/анна/фото.jpg.')
      throw error
    }
    const path = await realpath(join(root, ...relativePath.split('/'))).catch(() => {
      throw new CommandError('Файл не найден в общей папке: ' + relativePath + '.')
    })
    if (!inside(root, path)) throw new CommandError('Путь выходит за пределы общей папки.')
    return { root, path, relativePath }
  }

  async function addFile(args) {
    const { asset } = await fileAsset(args.join(' ').trim())
    return 'Добавлено: ' + asset.id + ' · ' + asset.path
  }
  async function fileAsset(input) {
    const { root, path } = await resolveMedia(input)
    const info = await stat(path)
    const kind = kindOf(path)
    if (!info.isFile() || !kinds[kind]) throw new CommandError('Подходят изображения png/jpg/webp, видео mp4/mov/m4v/webm/mkv, звук mp3/wav/m4a и шрифт ttf/otf/woff2.')
    if (!info.size || info.size > kinds[kind].max) throw new CommandError('Файл пустой или слишком большой: ' + kind + ' — до ' + megabytes(kinds[kind].max) + ' МБ.')
    const hash = createHash('sha256')
    for await (const buffer of createReadStream(path)) hash.update(buffer)
    const asset = { id: randomUUID(), path: relative(root, path).split(sep).join('/'), sha256: hash.digest('hex'), size: info.size }
    const card = await draft()
    const assets = Array.isArray(card.assets) ? card.assets : []
    const existing = assets.find(item => item?.path === asset.path && item?.sha256 === asset.sha256)
    if (existing) return { asset: existing }
    await rememberAssets(draftDir, [asset])
    await writeObject(draftDir, 'studio-revision.json', { ...card, assets: [...assets, asset] })
    return { asset }
  }

  // Стиль клиента, на котором собран черновик: по нему узнаём, чьи файлы и заготовки брать.
  async function ownStyle() {
    const look = (await draft().catch(() => null))?.look
    return look ? findOnShelf(await readShelf(mediaRoot), look.name) : null
  }

  async function files(args) {
    let asked = args.join(' ').trim()
    if (/^клиент(\/|$)/i.test(asked)) {
      const style = await ownStyle()
      if (!style) throw new CommandError('Стиль клиента ещё не поставлен: style <название>. Список его файлов есть и в brief.')
      asked = clientsFolder + '/' + clientOf(style) + asked.slice('клиент'.length)
    }
    const { root, path } = await resolveMedia(asked, { folder: true })
    const found = []
    async function walk(directory) {
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
      entries.sort((a, b) => a.name.localeCompare(b.name, 'ru'))
      for (const entry of entries) {
        if (found.length >= 200) return
        if (entry.name.startsWith('.')) continue
        const full = join(directory, entry.name)
        if (full === join(root, 'Финалы')) continue // готовые ролики — не материал для новых
        if ([clientsFolder, shelfFolder].some(folder => full === join(root, ...folder.split('/')))) continue // файлы клиента — в brief и по «files клиент», чужие не предлагаем
        if (entry.isDirectory()) await walk(full)
        else if (entry.isFile()) {
          const info = await stat(full)
          found.push(relative(root, full).split(sep).join('/') + ' · ' + kindOf(full) + ' · ' + megabytes(info.size) + ' МБ')
        }
      }
    }
    await walk(path)
    if (!found.length) return 'Файлов нет.'
    return found.join('\n') + (found.length >= 200 ? '\nПоказаны первые 200 файлов. Укажи папку, чтобы сузить список.' : '')
  }

  const seconds = value => String(Math.round(value * 100) / 100).replace('.', ',')
  // Необязательные «с» и «по» в секундах, запятая или точка.
  function range(args, example) {
    const [from, to] = [0, 1].map(index => args[index] === undefined ? undefined : Number(args[index].replace(',', '.')))
    if ([from, to].some(value => value !== undefined && !(value >= 0)) || (to !== undefined && to <= from)) {
      throw new CommandError('Укажи секунды числами: ' + example + '.')
    }
    return [from, to]
  }

  async function transcript(args) {
    const card = await draft()
    const found = await findTranscript(card, mediaRoot)
    if (!found) return 'Расшифровки пока нет. Сборщик делает её сам, когда проверяет исходник: повтори команду через минуту-две. ' +
      'Если сборщик выключен, попроси включить его. Если проект старый, попроси добавить исходник заново.'
    if (!found.words.length) return 'В этом исходнике речи нет.'
    const exact = ['слова', 'words'].includes(args.at(-1))
    const [from, to] = range(exact ? args.slice(0, -1) : args, 'transcript 10 20')
    const lines = exact ?
      found.words.filter(word => word.start >= (from ?? 0) && word.start <= (to ?? Infinity)).map(word => ({ ...word, text: word.word })) :
      transcriptLines(found.words, from, to)
    return lines.map(line => (line.number ? line.number + ' ' : '') + '[' + line.start.toFixed(2) + '–' + line.end.toFixed(2) + '] ' + line.text).join('\n') || 'В этом отрезке слов нет.'
  }

  // Версии проекта, новые первыми, с их номерами, превью и правками.
  function projectVersions(state) {
    const versions = (state.revisions ?? []).filter(item => item.project_id === projectId)
    return versions.map((item, index) => ({
      id: item.id, title: 'Версия ' + (versions.length - index),
      preview: state.artifacts?.find(artifact => artifact.revision_id === item.id && artifact.profile === 'preview'),
      job: state.jobs?.find(job => job.revision_id === item.id && job.profile === 'preview'),
      notes: (state.comments ?? []).filter(note => note.revision_id === item.id).sort((a, b) => a.time_ms - b.time_ms)
    }))
  }

  // Правки к последней версии, а если их там нет — к той, на которой основан черновик.
  function currentNotes(versions, card) {
    const [latest] = versions
    if (latest?.notes.length) return latest
    return versions.find(item => item.id === card?.parentRevisionId && item.notes.length) ?? null
  }

  // Секунда готового ролика → секунда исходника, чтобы правка не терялась после новой нарезки.
  function sourceSecond(segments, timeMs) {
    let offset = 0
    for (const { start, end } of segments ?? []) {
      if (timeMs / 1000 < offset + end - start) return start + timeMs / 1000 - offset
      offset += end - start
    }
    return null
  }

  async function notes() {
    const card = await draft().catch(() => null)
    const version = currentNotes(projectVersions(await call('state')), card)
    if (!version) return 'Правок к последней версии нет.'
    const saved = await call('revisions/' + version.id).catch(() => null)
    const lines = version.notes.map(note => {
      const at = sourceSecond(saved?.revision?.cut?.segments, note.time_ms)
      return '- ' + seconds(note.time_ms / 1000) + ' с' + (at === null ? '' : ' (в исходнике ' + seconds(at) + ' с)') +
        ', ' + (note.author_name ?? 'автор неизвестен') + ': ' + note.text
    })
    return version.title + ', правки по секундам готового ролика:\n' + lines.join('\n')
  }

  async function previewFile(version) {
    const { url } = await call('artifacts/' + version.preview.id + '/play')
    const folder = join(draftDir, '.studio', 'frames')
    const file = join(folder, 'preview-' + version.preview.id + '.mp4')
    if (await stat(file).then(() => true, () => false)) return file
    try {
      const response = await download(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) })
      const bytes = response.ok ? Buffer.from(await response.arrayBuffer()) : null
      if (!bytes?.length || bytes.length > 60_000_000) throw new Error('empty')
      await mkdir(folder, { recursive: true })
      await writeAtomically(file, bytes)
    } catch {
      throw new CommandError('Превью не скачалось. Проверь интернет и повтори команду.')
    }
    return file
  }

  // Превью собирается минуту-две. Команда ждёт сама: паузы в терминале Claude Code запрещает.
  // Ждём по часам, а не по числу попыток: cli.cjs держит соединение две минуты, потом отвечает «Студия не ответила».
  async function latestPreview() {
    const started = now()
    for (;;) {
      const [latest] = projectVersions(await call('state'))
      if (!latest) throw new CommandError('Версий пока нет: сначала выполни build.')
      if (latest.preview) return latest
      if (latest.job?.state === 'failed') {
        throw new CommandError(latest.title + ' не собралась: ' + (latest.job.error ?? 'причина в «Диагностике»'))
      }
      if (now() - started >= 90_000) throw new CommandError(latest.title + ' ещё собирается. Повтори команду.')
      await wait(5000)
    }
  }

  async function frames(args) {
    const [kind, ...rest] = args
    if (!['source', 'preview'].includes(kind)) throw new CommandError('Укажи, что смотреть: frames source 0 30 или frames preview.')
    const [from = 0, wanted] = range(rest, 'frames ' + kind + ' 10 20')
    const card = await withDraftLock(draftDir, draft)
    let file
    let duration
    // Имя короткое нарочно: длинные id нейросеть переписывает с ошибкой и потом не находит картинку.
    let name = 'source-' + String(card.sourceAssetId).slice(0, 4)
    let title = 'Исходник'
    if (kind === 'source') {
      const source = card.assets?.find(item => item?.id === card.sourceAssetId)
      file = (await resolveMedia(source?.path ?? '')).path
      const timing = await readObject(draftDir, sourceTimingFile, true).catch(() => null)
      const known = timing?.sourceAssetId === card.sourceAssetId ? timing.sourceDurationMs / 1000 : null
      duration = known || Math.max(...(card.cut?.segments ?? []).map(segment => segment.end))
    } else {
      const latest = await latestPreview()
      file = await previewFile(latest)
      duration = latest.preview.duration_ms / 1000
      name = 'preview-' + latest.title.replace(/\D+/g, '') + '-' + String(latest.preview.id).slice(0, 4)
      title = latest.title
    }
    const to = Math.min(wanted ?? duration, duration)
    if (!(to > from)) throw new CommandError('Видео короче: его длительность ' + seconds(duration) + ' с.')
    const times = frameTimes(from, to)
    const sheet = name + '-' + Math.round(from * 10) + '-' + Math.round(to * 10) + '.jpg'
    await frameSheet(ffmpeg, file, times, join(draftDir, '.studio', 'frames'), sheet).catch(() => {
      throw new CommandError('Кадры не получились: видео не читается на этом компьютере.')
    })
    return title + ': открой картинку .studio/frames/' + sheet + '\nКадры слева направо:\n' + describeSheet(times)
  }

  async function brief() {
    const state = await call('state')
    const project = state.projects?.find(item => item.id === projectId)
    if (!project) throw new CommandError('Проект не найден или лежит в корзине.')
    const lines = ['Проект: ' + project.title, 'Задание:', project.brief?.trim() ? project.brief : 'Задание пока пустое — спроси автора.', '']
    const names = state.sources?.find(item => item.project_id === projectId && item.asset?.names !== undefined)?.asset.names
    if (names) lines.push('Имена и названия пиши так: ' + names + '.')
    let card = null
    try { card = await draft() } catch (error) { lines.push(error.message) }
    if (card) {
      const source = card.assets?.find(item => item?.id === card.sourceAssetId)
      const final = state.artifacts?.find(item => item.profile === 'final' && item.revision_id === card.parentRevisionId)
      lines.push('Черновик: стиль ' + (card.look?.name ?? card.styleId ?? 'не выбран') + ', формат ' + (card.format ?? (isVertical(card) ? '9:16' : '16:9')) +
        ', исходник ' + (source?.path ?? 'не найден') + '.', await durationSummary(card, final), await speechSummary(card))
    }
    const client = card?.look && findOnShelf(await readShelf(mediaRoot), card.look.name)
    if (client) lines.push(...await aboutClient(client))
    else if (card) lines.push(...await clientHint(project))
    const version = currentNotes(projectVersions(state), card)
    if (version) lines.push('Правки: ' + version.notes.length + ', ' + version.title + '. Прочитай их командой notes.')
    if (card) lines.push(...await speechLines(card))
    return lines.join('\n')
  }

  // Что студия уже знает о клиенте: правила словами, своя графика, файлы и как устроены прошлые ролики.
  async function aboutClient(style) {
    const { look, notes, graphics, reels } = style
    const client = await readClient(mediaRoot, clientOf(style)).catch(() => null)
    // Длинный документ с правилами — людям. Коротких правил нет — нейросеть читает его начало.
    const rules = notes.length ? notes.map(note => '- ' + note) : client?.rules.trim() ? [client.rules.trim().slice(0, 6000)] : []
    const files = (client?.groups ?? []).filter(({ title }) => title !== 'Готовые ролики').flatMap(({ title, files }) => {
      const folders = Map.groupBy(files.filter(file => ['image', 'sound'].includes(file.kind)), file => [title, file.folder].filter(Boolean).join('/'))
      return [...folders].map(([folder, list]) => '- клиент/' + folder + ': ' + list.slice(0, 60).map(file => file.path.split('/').at(-1)).join(', '))
    })
    return ['Клиент «' + clientOf(style) + '»: стиль «' + look.name + '» уже есть, новый не придумывай.',
      ...(rules.length ? ['Его правила:', ...rules] : []),
      ...(graphics.length ? ['Его рисунки. На фразе — в show: {"phrase": 3, "drawing": "<название>", "texts": ["…"], "image": "клиент/…"}. Со сплошным фоном и без голоса — в keep: {"screen": "<название>", "texts": ["…"], "image": "клиент/…"}.' +
        ' texts — твои слова вместо надписей по порядку, image — другая картинка:',
        ...graphics.map(sketch => '- ' + sketch.name + (sketch.background === 'none' || sketch.place ? '' : ' (экран)') + ': ' + (sketch.elements.filter(wordy).map(item => '«' + item.text.replaceAll('\n', ' ') + '»').join(', ') || 'без надписей') +
          (sketch.elements.some(item => item.kind === 'image') ? ', с картинкой' : ''))] : []),
      ...(files.length ? ['Его файлы. Путь начинай со слова «клиент»: картинка вылетает на слово — "picture": "клиент/Картинки/…", звук — "sound": "клиент/Звуки/…", фоном — "music": "клиент/Музыка/…". Бери их, а не общие:', ...files] : []),
      ...reels.slice(-2).flatMap(reel => ['Прошлый ролик «' + reel.title + '», ' + seconds(reel.seconds) + ' с. Повтори приёмы и темп, слова и цифры бери из нового:',
        ...reel.scenes.map(({ say, show }) => '- «' + say + '» → ' + JSON.stringify(show))])]
  }
  // О каком клиенте задание. Имя в нём склоняют и сокращают: «для кофейни „Зерно“», «рилс для «Зерна»».
  // Одного общего слова мало («кофейня» есть у многих): либо все слова имени, либо имя в кавычках. Двое подходят — спросит человек.
  function clientIn(shelf, project) {
    const about = project.title + ' \n ' + (project.brief ?? '')
    const words = text => plain(text).split(' ').filter(Boolean)
    const has = (list, word) => list.some(item => sameWord(item, word))
    const quoted = [...about.matchAll(/[«"„“]([^«»"„“”\n]{2,60})[»"“”]/g)].map(match => words(match[1])).filter(list => list.length)
    const called = style => [...new Set([style.look.name, clientOf(style)])]
    const full = shelf.filter(style => called(style).some(name => words(name).every(word => has(words(about), word))))
    const short = shelf.filter(style => called(style).some(name => quoted.some(list => list.every(word => has(words(name), word)))))
    const found = full.length ? full : short
    return found.length === 1 ? found[0] : null
  }
  async function clientHint(project) {
    const shelf = await readShelf(mediaRoot)
    const client = clientIn(shelf, project)
    if (client) return ['Поставь стиль клиента: в плане "style": "' + client.look.name + '".', ...await aboutClient(client)]
    return ['Стиль клиента не поставлен: выбери в styles.' +
      (shelf.length ? ' Клиенты на полке: ' + shelf.slice(0, 40).map(({ look }) => '«' + look.name + '»').join(', ') + '. Если ролик для одного из них — бери его стиль, а не готовый.' : '')]
  }
  // Фразы с номерами сразу в задании: план ролика пишется по ним.
  async function speechLines(card) {
    const phrases = phrasesOf((await findTranscript(card, mediaRoot))?.words)
    if (!phrases.length) return []
    const shown = phrases.slice(0, 120)
    return ['', 'Речь по фразам (номер, секунды исходника):', ...shown.map(({ number, start, end, text }) => number + ' [' + start.toFixed(1) + '–' + end.toFixed(1) + '] ' + text),
      ...(phrases.length > shown.length ? ['Ещё фраз: ' + (phrases.length - shown.length) + ', дальше — transcript ' + Math.floor(shown.at(-1).end) + '.'] : [])]
  }

  async function speechSummary(card) {
    const found = await findTranscript(card, mediaRoot)
    if (!found) return 'Речь: расшифровки пока нет.'
    if (!found.words.length) return 'Речь: в исходнике её нет.'
    return 'Речь: расшифровка есть, слов ' + found.words.length + '. ' + captionsSummary(card)
  }
  function captionsSummary(card) {
    if (card.captions?.length) return 'Субтитры заданы вручную.'
    return card.transcriptAssetId ? 'Субтитры сборщик поставит сам.' : 'Субтитры выключены.'
  }

  async function durationSummary(card, artifact) {
    const [sourceTiming, preference] = await Promise.all([
      readObject(draftDir, sourceTimingFile, true).catch(() => null),
      readObject(draftDir, durationFile, true).catch(() => null)
    ])
    const values = describeDraftDurations(card, { sourceTiming, targetDurationMs: preference?.targetDurationMs, artifact })
    const display = value => value === null ? 'неизвестно' : String(value / 1000).replace('.', ',') + ' с'
    return 'Длительность исходника ' + display(values.sourceDurationMs) + ', цель ' + display(values.targetDurationMs) +
      ', монтажная карта ' + display(values.timelineDurationMs) + ', финал базовой версии ' + display(values.exportedDurationMs) + '.'
  }

  const shown = card => card.look ? '«' + card.look.name + '»' : card.styleId ?? null

  async function styles() {
    const card = await draft().catch(() => null)
    return stylesText(await readShelf(mediaRoot), card && shown(card))
  }

  async function style(args) {
    const name = args.join(' ').trim().replace(/^[«"]|[»"]$/g, '')
    const card = await draft()
    if (!name) return card.look ? 'Стиль ролика:\n' + JSON.stringify(card.look, null, 1) : 'Стиль: ' + (card.styleId ?? 'не выбран') + '. Список — команда styles.'
    const { look: _look, styleId: _styleId, ...rest } = card
    if (['vox', 'demo'].includes(name.toLowerCase())) {
      await writeObject(draftDir, 'studio-revision.json', { ...rest, styleId: name.toLowerCase() })
      return 'Стиль ролика — ' + name.toLowerCase() + '.'
    }
    const client = findOnShelf(await readShelf(mediaRoot), name)
    const look = client?.look ?? findLook(name.toLowerCase())?.look
    if (!look) throw new CommandError('Стиля «' + name + '» нет. Список — команда styles.')
    await writeObject(draftDir, 'studio-revision.json', { ...rest, look })
    if (look.fontFile) await fileAsset(look.fontFile)
    return ['Стиль ролика — «' + look.name + '».', ...(client?.notes.length ? ['Правила клиента:', ...client.notes.map(note => '- ' + note)] : []),
      ...(client?.graphics.length ? ['Его графика (показать: graphic <название>): ' + client.graphics.map(sketch => sketch.name).join(', ')] : [])].join('\n')
  }

  // Стиль ролика вместе с нарисованной в нём графикой — на полку клиента.
  async function styleSave(args) {
    const name = args.join(' ').trim()
    const card = await draft()
    if (!name) throw new CommandError('Назови клиента: style-save Кофейня Зерно.')
    if (!card.look) throw new CommandError('Сначала поставь ролику стиль командой style и поправь его под клиента.')
    let graphics
    try {
      graphics = (card.inserts ?? []).filter(item => item?.sketch?.name).map(item => withPaths(sketchValue(item.sketch, id => id), card.assets))
    } catch (error) {
      throw new CommandError(error.message)
    }
    const { style: saved, isNew, skipped } = await saveToShelf(await media(), { name, look: card.look, graphics })
    const next = { ...card, look: saved.look }
    await writeObject(draftDir, 'studio-revision.json', next)
    // У нового клиента стиль сохраняют уже после сборки: этот ролик и есть первый образец.
    if (await readObject(join(draftDir, '.studio'), 'builds.json', true).catch(() => null)) {
      const project = (await call('state').catch(() => null))?.projects?.find(item => item.id === projectId)
      await rememberReel(next, project?.title ?? 'Ролик').catch(() => {})
    }
    return (isNew ? 'Стиль клиента создан' : 'Стиль клиента обновлён') + ': «' + saved.look.name + '», своей графики ' + saved.graphics.length +
      '. Папка: ' + shelfFolder + '.' + (skipped ? ' Графика с фото не сохранена: ' + skipped + '.' : '')
  }

  async function styleNote(args) {
    const note = args.join(' ').trim()
    const card = await draft()
    if (!note || note.length > 300) throw new CommandError('Напиши правило до 300 символов: style-note без жёлтого цвета.')
    const client = card.look && findOnShelf(await readShelf(mediaRoot), card.look.name)
    if (!client) throw new CommandError('У ролика нет стиля клиента. Сначала style-save <клиент>.')
    await saveToShelf(await media(), { name: client.look.name, look: client.look, notes: [note] })
    return 'Записано для «' + client.look.name + '»: ' + note
  }

  async function graphic(args) {
    const card = await draft().catch(() => ({}))
    const client = card.look && findOnShelf(await readShelf(mediaRoot), card.look.name)
    try {
      return graphicText(args.join(' '), { look: card.look, styleId: card.styleId, vertical: isVertical(card), own: client?.graphics ?? [] })
    } catch (error) {
      throw new CommandError(error.message)
    }
  }

  async function duration(args) {
    const [action, value] = args
    const target = action === 'set' ? targetFromSeconds(value) : null
    if (args.length && !(action === 'set' && args.length === 2 && target !== null) &&
        !(action === 'clear' && args.length === 1)) {
      throw new CommandError('Используй duration, duration set 30 или duration clear. Диапазон цели от 0,001 до 1200 с.')
    }
    const card = await draft()
    if (args.length) await writeObject(draftDir, durationFile, { schemaVersion: 1, targetDurationMs: target })
    return durationSummary(card)
  }

  async function check() {
    const local = await currentDraft()
    const checked = explainRevision(local.card)
    if (!checked.ok) return checked.text
    const { warning } = reviewTiming(checked.revision, local)
    const text = warning ? 'Проверь нарезку: build соберёт её без вопроса. ' + warning :
      checked.text + (checked.revision.transcriptAssetId ? ' ' + captionsSummary(checked.revision) : '')
    const advice = designAdvice(checked.revision, (await ownStyle())?.graphics)
    return text + (advice.length ? '\nПоправь, чтобы хорошо смотрелось:\n' + advice.map(line => '- ' + line).join('\n') : '')
  }

  const planFile = 'studio-plan.json'
  const montageFile = 'montage.json'
  const askedFile = 'montage-asked.json'
  const tornFile = 'montage-torn.json'
  const passed = ['format', 'crop', 'camera'] // уходят в карту как есть
  const planFields = ['keep', 'show', 'style', 'look', 'music', 'replacements', 'pace', ...passed]
  // Что montage поставил в карту. Если человек потом поправил её руками, молча затирать нельзя.
  const laid = card => createHash('sha256').update(JSON.stringify([card.cut?.segments, card.inserts, card.audioCues])).digest('hex')
  const lastMontage = () => readObject(join(draftDir, '.studio'), montageFile, true).catch(() => null)

  // Стиль из плана: готовый или клиента, и поверх — только то, что велено поменять.
  function plannedLook(plan, name, card, shelf) {
    const base = name ? findOnShelf(shelf, name)?.look ?? findLook(name.toLowerCase())?.look : card.look
    if (name && !base) throw new CommandError('Стиля «' + name + '» нет. Список — команда styles.')
    if (!plan.look) return base
    if (!base) throw new CommandError('Сначала выбери стиль: поле style в плане.')
    const look = { ...base }
    for (const [key, value] of Object.entries(plan.look)) {
      look[key] = value && typeof value === 'object' && !Array.isArray(value) ? { ...base[key], ...value } : value
    }
    const value = lookValue(look)
    return darkOnVideo(value) ? { ...value, colors: { ...value.colors, text: '#FFFFFF' } } : value
  }

  // Картинку и музыку в плане называют путём в общей папке: программа сама добавит файл в карту и подставит id.
  async function withFiles(value, client) {
    if (typeof value === 'string') {
      if (!/^[^\n]+\/[^\n]+\.(png|jpe?g|webp|mp3|wav|m4a)$/i.test(value)) return value
      if (value.startsWith('клиент/') && !client) throw new CommandError('Файл «' + value + '» — у клиента, а стиль клиента не поставлен: добавь в план "style".')
      return (await fileAsset(value.replace(/^клиент\//, clientsFolder + '/' + client + '/'))).asset.id
    }
    if (!value || typeof value !== 'object') return value
    const result = Array.isArray(value) ? [] : {}
    for (const [key, item] of Object.entries(value)) result[key] = await withFiles(item, client)
    return result
  }

  async function montage(args) {
    let { card } = await currentDraft()
    const plan = await readObject(draftDir, planFile, true).catch(error => {
      throw new CommandError('План не читается: ' + error.message.replace(/\.$/, '') + '. Запиши ' + planFile + ' заново целиком.')
    })
    if (!plan) throw new CommandError('Плана нет: запиши ' + planFile + '. Как — команда plan.')
    const extra = Object.keys(plan).find(key => !planFields.includes(key))
    if (extra) throw new CommandError('В плане нет поля «' + extra + '». Есть: ' + planFields.join(', ') + '.')
    const before = await lastMontage()
    if (args[0] !== 'заново' && (before ? before.laid !== laid(card) : card.inserts?.length > 0)) {
      throw new CommandError('Карту правили не через план: montage сотрёт эти правки. Правь studio-revision.json напрямую, а если человек просил собрать всё сначала — montage заново.')
    }
    // Темп задаёт задание человека, даже если нейросеть забыла про поле pace.
    if (plan.pace === undefined && wantsFast((await call('state').catch(() => null))?.projects?.find(item => item.id === projectId)?.brief)) plan.pace = 'fast'
    const speech = await findTranscript(card, mediaRoot)
    if (!speech?.words.length) throw new CommandError('Расшифровки нет, а план строится по фразам. Повтори через минуту-две или правь cut и inserts в карте.')
    const timing = await readObject(draftDir, sourceTimingFile, true).catch(() => null)
    let next
    let result
    let files
    try {
      const shelf = await readShelf(mediaRoot)
      let name = typeof plan.style === 'string' ? plan.style.trim().replace(/^[«"]|[»"]$/g, '') : ''
      if (!name && !before && !findOnShelf(shelf, card.look?.name ?? '')) {
        // Стиль не назвали, а клиент в задании известен — ролик его цветов, а не готового стиля.
        const project = shelf.length ? (await call('state').catch(() => null))?.projects?.find(item => item.id === projectId) : null
        name = (project && clientIn(shelf, project)?.look.name) ?? ''
      }
      const older = ['vox', 'demo'].includes(name.toLowerCase()) ? name.toLowerCase() : null
      const look = older ? undefined : plannedLook(plan, name, card, shelf)
      const client = look && findOnShelf(shelf, look.name)
      const own = client?.graphics
      const named = name => own?.find(sketch => plain(sketch.name) === plain(name)) ??
        (() => { throw new CommandError('Рисунка «' + name + '» у клиента нет.' + (own?.length ? ' Есть: ' + own.map(sketch => sketch.name).join(', ') + '.' : '')) })()
      // Заготовку клиента зовут по названию, слова и картинку к ней дают свои.
      const drawn = (item, field) => {
        if (typeof item?.[field] !== 'string') return item
        const { texts, image, ...rest } = item
        return { ...rest, [field]: fillSketch(named(item[field]), { texts, image }) }
      }
      files = await withFiles({ keep: Array.isArray(plan.keep) ? plan.keep.map(item => drawn(item, 'screen')) : plan.keep,
        show: Array.isArray(plan.show) ? plan.show.map(item => drawn(item, 'drawing')) : plan.show, music: plan.music }, client && clientOf(client))
      if (look?.fontFile) await fileAsset(look.fontFile)
      card = await draft() // файлы плана уже в карте
      result = layoutPlan({ ...plan, keep: files.keep, show: files.show }, { phrases: phrasesOf(speech.words), vertical: isVertical({ ...card, ...(plan.format ? { format: plan.format } : {}) }), look,
        sourceSeconds: timing?.sourceAssetId === card.sourceAssetId && timing.sourceDurationMs > 0 ? timing.sourceDurationMs / 1000 : Infinity })
      const { styleId, look: _look, ...rest } = card
      next = { ...rest, ...(look ? { look } : older || styleId ? { styleId: older ?? styleId } : {}),
        // Быстрый темп — это и камера. Вернули спокойный — камера снова медленная.
        ...(plan.pace === 'fast' ? { camera: 'fast' } : rest.camera === 'fast' ? { camera: 'auto' } : {}),
        ...Object.fromEntries(passed.filter(key => plan[key] !== undefined).map(key => [key, plan[key]])),
        ...(files.music ? { mix: { voice: true, ...card.mix, music: { ...card.mix?.music, assetId: files.music } } } : {}),
        cut: { ...card.cut, segments: result.segments, ...(plan.replacements ? { replacements: { ...card.cut?.replacements, ...plan.replacements } } : {}) }, inserts: result.inserts, audioCues: result.audioCues }
    } catch (error) {
      if (error instanceof StudioError) throw new CommandError(error.message)
      throw error
    }
    const checked = explainRevision(next)
    if (!checked.ok) throw new CommandError(checked.text)
    await mkdir(join(draftDir, '.studio'), { recursive: true })
    const advice = designAdvice(checked.revision, next.look && findOnShelf(await readShelf(mediaRoot), next.look.name)?.graphics)
    // Свой рисунок с ошибкой возвращаем один раз: на совет в конце удачного ответа нейросеть не смотрит. Потом решает она — до следующей версии.
    const poor = advice.filter(line => line.includes('(' + sketchPreset + ')'))
    if (poor.length && !await readObject(join(draftDir, '.studio'), askedFile, true).catch(() => null)) {
      await writeObject(join(draftDir, '.studio'), askedFile, { asked: poor.length })
      throw new CommandError('Рисунок пока слабый, поправь его в плане и повтори montage:\n' + poor.map(line => '- ' + line).join('\n'))
    }
    // Так же один раз — об оборванной мысли: на слух это заметнее любой графики.
    if (result.torn.length && !await readObject(join(draftDir, '.studio'), tornFile, true).catch(() => null)) {
      await writeObject(join(draftDir, '.studio'), tornFile, { asked: result.torn.length })
      throw new CommandError('Проверь, не обрывается ли мысль:\n' + result.torn.map(line => '- ' + line).join('\n') +
        '\nПрочитай получившийся текст подряд, как зритель. Обрывается — возьми соседнюю фразу в keep, выбери слова через {"phrase":…,"from":"…","to":"…"} или убери фразу. Звучит цельно — просто повтори montage.')
    }
    await writeObject(draftDir, 'studio-revision.json', next)
    await writeObject(join(draftDir, '.studio'), montageFile, { laid: laid(next), scenes: scenesOf(plan, result) })
    const goal = (await readObject(draftDir, durationFile, true).catch(() => null))?.targetDurationMs
    const at = ms => seconds(Math.round(ms / 100) / 10)
    return ['Смонтировано: ' + at(result.totalMs) + ' с.' + (goal && Math.abs(goal - result.totalMs) > 500 ? ' Цель была ' + at(goal) + ' с.' : ''),
      ...[...result.spoken.map(({ startMs, phrase, text }) => [startMs, at(startMs) + ' с · фраза ' + phrase + ': ' + text]),
        ...result.inserts.map(({ startMs, endMs, presetId, text }) => [startMs + 1, '   ' + at(startMs) + '–' + at(endMs) + ' с → ' + presetId + ' «' + text + '»'])]
        .sort((a, b) => a[0] - b[0]).map(([, line]) => line),
      ...result.notes.map(note => 'Заметь: ' + note + '.'),
      ...(advice.length ? ['Советы (поправь план один раз, если согласен, и снова montage; повторно не перебирай):', ...advice.map(line => '- ' + line)] : []),
      'Дальше — build.'].join('\n')
  }

  // Устройство ролика для полки клиента: что говорили и что показали. Рисунок — по названию, сам он уже на полке.
  function scenesOf(plan, { spoken }) {
    const screens = plan.keep.filter(item => item?.screen !== undefined).map(({ screen, ...rest }) => ({ say: 'экран без голоса', show: { screen: screen.elements ? screen.name ?? 'рисунок' : screen, ...rest } }))
    return [...screens, ...(plan.show ?? []).map(({ phrase, ...show }) => ({ say: spoken.find(item => item.phrase === phrase)?.text ?? '',
      show: show.drawing?.elements ? { ...show, drawing: show.drawing.name ?? 'рисунок' } : show }))]
  }
  // Собранный ролик клиента — образец для следующего. Не вышло записать — сборку это не отменяет.
  async function rememberReel(card, title) {
    const done = await lastMontage()
    if (!done?.scenes?.length || done.laid !== laid(card) || !card.look) return
    const client = findOnShelf(await readShelf(mediaRoot), card.look.name)
    if (!client) return
    // Сам стиль остаётся с полки: человек мог настроить его после этого ролика. Меняет его только style-save или редактор.
    await saveToShelf(await media(), { name: client.look.name, look: client.look,
      reel: { projectId, title, seconds: timelineDurationMs(card.cut.segments) / 1000, scenes: done.scenes } })
  }

  // Нейросеть готова доводить ролик без конца: в пробе 2026-12-23 она собрала четыре версии подряд, хотя человек ждал первую.
  // Поэтому на одно задание — две версии. Новая правка или новое задание в студии начинает счёт заново.
  async function ownBuilds(state, args, snapshot) {
    const project = state.projects?.find(item => item.id === projectId)
    const mine = new Set((state.revisions ?? []).filter(item => item.project_id === projectId).map(item => item.id))
    const asked = (state.comments ?? []).filter(item => mine.has(item.revision_id)).map(item => item.id)
    const task = createHash('sha256').update(JSON.stringify([project?.brief ?? '', asked])).digest('hex')
    const saved = await readObject(join(draftDir, '.studio'), 'builds.json', true).catch(() => null)
    const known = saved?.task === task && Array.isArray(saved.snapshots) && !/просьб/i.test(args.join(' ')) ? saved.snapshots : []
    if (known.length >= 2 && !known.includes(snapshot)) {
      throw new CommandError('Две версии по этому заданию уже есть, дальше решает человек. Сохрани стиль клиента (style-save), если ещё не сохранил, ' +
        'и напиши человеку итог. Если он сам попросил правку в чате — build по просьбе.')
    }
    return { task, snapshots: [...new Set([...known, snapshot])] }
  }

  async function build(args = []) {
    const local = await currentDraft()
    const checked = explainRevision(local.card)
    if (!checked.ok) throw new CommandError(checked.text)
    if (checked.revision.projectId !== projectId) throw new CommandError('Карта относится к другому проекту.')
    const state = await call('state')
    let next
    try {
      next = { ...withCurrentEngine(checked.revision, state.workers, state.expectedEngineRelease), projectId }
    } catch (error) {
      throw new CommandError(error.message)
    }
    const snapshot = createHash('sha256').update(JSON.stringify(next)).digest('hex')
    await mkdir(join(draftDir, '.studio'), { recursive: true })
    const builds = await ownBuilds(state, args, snapshot)
    const saved = await readObject(join(draftDir, '.studio'), 'operation.json', true).catch(() => null)
    const operation = saved?.snapshot === snapshot && typeof saved.id === 'string' ? saved : { snapshot, id: randomUUID() }
    await writeObject(join(draftDir, '.studio'), 'operation.json', operation)
    const approved = await authorizeBuild(draftDir, local, checked.revision, confirmBuild)
    const result = await call('projects/' + projectId + '/revisions', { method: 'POST', body: {
      revision: next, operationId: operation.id, enqueuePreview: true
    } })
    // The POST is already committed. Never report it as failed because a local edit arrived meanwhile.
    await rememberBuild(draftDir, local, approved).catch(() => {})
    await writeObject(join(draftDir, '.studio'), 'builds.json', builds).catch(() => {})
    await rm(join(draftDir, '.studio', tornFile), { force: true }).catch(() => {})
    await rm(join(draftDir, '.studio', askedFile), { force: true }).catch(() => {}) // в следующей версии о рисунке спросим снова
    await rememberReel(local.card, state.projects?.find(item => item.id === projectId)?.title ?? 'Ролик').catch(() => {})
    const fresh = await call('state').catch(() => null)
    const versions = (fresh?.revisions ?? []).filter(item => item.project_id === projectId)
    const index = versions.findIndex(item => item.id === result?.revisionId)
    const text = index < 0 ? 'Версия сохранена. Сборка в очереди.' : 'Сохранено как «Версия ' + (versions.length - index) + '». Сборка в очереди.'
    return builds.snapshots.length < 2 ? text : text + '\nЭто вторая версия по заданию: сохрани стиль клиента (style-save) и напиши человеку итог.'
  }

  const commands = {
    catalog: async () => {
      const card = await draft().catch(() => null)
      return catalogText(card?.styleId, card?.look)
    },
    help: async () => 'Команды: ' + names + '. Порядок работы — в CLAUDE.md.',
    montage,
    plan: async () => planText(),
    styles, style, graphic, 'style-save': styleSave, 'style-note': styleNote,
    drawing: async () => drawingText(isVertical(await draft().catch(() => ({})))),
    technique: async args => {
      try {
        return techniqueText(args.join(' '))
      } catch (error) {
        throw new CommandError(error.message)
      }
    },
    brief, transcript, frames, notes, files, build, duration,
    'add-file': addFile,
    check
  }
  return async function runCommand(name, args = []) {
    const command = Object.hasOwn(commands, name) ? commands[name] : null
    if (!command) throw new CommandError('Неизвестная команда: ' + name + '. Команды: ' + names + '.')
    const run = () => command(Array.isArray(args) ? args.map(String) : [])
    // frames может долго ждать превью, поэтому держит замок только на чтении черновика.
    return command === frames ? run() : withDraftLock(draftDir, run)
  }
}
