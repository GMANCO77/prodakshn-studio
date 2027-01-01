import { app, BrowserWindow, dialog, ipcMain, nativeImage, safeStorage, shell } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { CommandError, createCommands, inside, NotSignedIn, withDraftLock, writeAtomically } from './commands.mjs'
import { macClaudeProbe, refreshDraftSessions, writeClaudeFiles } from './draft-files.mjs'
import { createSignIn, createVault } from './session.mjs'
import { startLoopback } from './loopback.mjs'
import { importSource } from './import-source.mjs'
import { looks, lookValue, nearestFormat, sketchValue, sourceAsset, sourceExtensions } from './contracts.mjs'
import { clientOf, editOnShelf, readShelf, removeFromShelf, returnToShelf } from './style-shelf.mjs'
import { addClientFiles, clientFile, createClient, fileKind, openableFolder, readClients, saveRules } from './clients.mjs'
import { createDesktopDiagnostics, failureCode } from './diagnostics.mjs'
import { initialSourceTiming, editBaseline } from './duration.mjs'
import { authorizeBuild, draftSnapshot, replaceDraft, rememberBuild } from './draft-state.mjs'
import { rememberAssets } from './draft-assets.mjs'
import { draftWithTranscript } from './transcript.mjs'
import { syncSharedDraft } from './draft-sync.mjs'
import { probeDesktopSource } from './media-probe.mjs'
import { desktopBuild } from './build-info.mjs'
import { createLocalBuilder } from './builder.mjs'
import { workshopOperation } from './workshop-operation.mjs'
import { maxReferences, workshopSet, analysisInput, WorkshopError, exportWorkshopPrompt, exportWorkshopReport, prepareWorkshopTerminal, publicWorkshopPackage,
  readWorkshopAnswer, readWorkshopPackage, requestWorkshopAnalysis } from './workshop.mjs'
import { analyzeWorkshopVideo } from './workshop-video.mjs'
import { buildHeader, diagnosticBuildId, networkFailure, requestFields, StudioTransportError, traceHeader } from './observability/request.mjs'

app.setName('Продакшн Студио')
app.setPath('userData', join(app.getPath('appData'), 'prodakshn-studio'))
const run = promisify(execFile)
const bundled = dirname(fileURLToPath(import.meta.url))
const build = await readFile(join(bundled, 'ui', 'build-info.json'), 'utf8').then(JSON.parse).then(desktopBuild).catch(() => ({}))
const page = pathToFileURL(join(bundled, 'ui', 'index.html')).href
const stateFile = () => join(app.getPath('userData'), 'studio-settings.json')
let window
let settings = {}
let diagnostics

function record(level, event, fields = {}) {
  void diagnostics?.then(log => log.record(level, event, {
    ...fields, attributes: { ...fields.attributes, platform: process.platform, app_version: app.getVersion() }
  })).catch(() => {})
}

// Для «Диагностики»: какая программа и какой сборщик стоят на этом компьютере. Имени компьютера и папок в записи нет.
async function reportComputer() {
  const local = await builder.status().catch(() => null)
  record('INFO', 'computer.seen', local?.release ? { engine_release: local.release } : {})
}

async function studioFetch(path, init) {
  const started = performance.now()
  const traceId = randomUUID()
  const fields = requestFields(path, init.method)
  const collect = !path.startsWith('diagnostics/')
  const duration = () => Math.round(performance.now() - started)
  try {
    const response = await fetch(settings.server + '/api/v1/' + path, {
      ...init, headers: { ...init.headers, [traceHeader]: traceId }
    })
    const data = await response.json().catch(error => {
      if (error.name === 'SyntaxError') return {}
      throw error
    })
    const apiBuild = diagnosticBuildId(response.headers.get(buildHeader))
    if (collect && (init.method === 'POST' || (!response.ok && response.status !== 401))) {
      record(response.ok ? 'INFO' : 'WARN', 'request.completed', {
        ...fields, trace_id: traceId, duration_ms: duration(),
        attributes: { ...fields.attributes, http_status: response.status, build_id: apiBuild }
      })
    }
    return { response, data, traceId, apiBuild }
  } catch (error) {
    const failure = networkFailure(error)
    if (collect) record('WARN', 'request.failed', {
      ...fields, trace_id: traceId, duration_ms: duration(),
      error: { code: failure.code, operation: 'request', retryable: init.method === 'GET' },
      attributes: { ...fields.attributes, network_reason: failure.reason }
    })
    throw new StudioTransportError(traceId)
  }
}

function uuid(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new Error('Неизвестный проект.')
  return value.toLowerCase()
}
function server(value) {
  const url = new URL(value)
  if (url.username || url.password || (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) throw new Error('Укажи HTTPS-адрес студии.')
  return url.origin
}
async function remember(change) {
  const next = { ...settings, ...change }
  const file = stateFile()
  await mkdir(dirname(file), { recursive: true })
  await writeAtomically(file, JSON.stringify(next, null, 2))
  settings = next
}
async function pickFolder(message, defaultPath) {
  const chosen = await dialog.showOpenDialog(window, { title: message, defaultPath, properties: ['openDirectory'] })
  if (chosen.canceled) throw new Error('Выбор папки отменён.')
  return realpath(chosen.filePaths[0])
}
// Черновики живут в профиле программы, а не в репозитории: Claude Code не подхватит чужой CLAUDE.md,
// а автору не нужна копия prodakshn-studio.
async function draftFolder(projectId) {
  const id = uuid(projectId)
  const drafts = join(app.getPath('userData'), 'drafts')
  await mkdir(drafts, { recursive: true })
  const actual = await realpath(drafts)
  const directory = join(actual, id)
  await mkdir(directory, { recursive: true })
  const verified = await realpath(directory)
  if (!inside(actual, verified)) throw new Error('Неверная рабочая папка проекта.')
  await withDraftLock(verified, () => copyLegacyDraft(id, verified))
  return verified
}
// Старые версии держали черновик в prodakshn-studio/studio/.work/<id>: копируем его один раз, оригинал не трогаем.
async function copyLegacyDraft(id, directory) {
  if (typeof settings.repo !== 'string') return
  if (await stat(join(directory, 'studio-revision.json')).then(() => true, () => false)) return
  const legacy = join(settings.repo, 'studio', '.work', id)
  if (!await stat(join(legacy, 'studio-revision.json')).then(file => file.isFile(), () => false)) return
  for (const name of ['studio-revision.json', 'cut.json']) {
    await copyFile(join(legacy, name), join(directory, name)).catch(error => { if (error.code !== 'ENOENT') throw error })
  }
}
async function mediaFolder() {
  let media = typeof settings.media === 'string' ? await realpath(settings.media).catch(() => null) : null
  if (!media || !await stat(media).then(path => path.isDirectory(), () => false)) {
    media = await selectMediaFolder()
  }
  return media
}
async function selectMediaFolder() {
  const media = await pickFolder('Выбери общую папку медиа из Google Drive', settings.media)
  await remember({ media })
  return media
}
async function chooseMedia(title, name, extensions, maxSize) {
  const media = await mediaFolder()
  const chosen = await dialog.showOpenDialog(window, { title, defaultPath: media,
    properties: ['openFile'], filters: [{ name, extensions }] })
  if (chosen.canceled) throw new Error('Выбор файла отменён.')
  const path = await realpath(chosen.filePaths[0])
  if (!inside(media, path)) throw new Error('Исходник должен быть внутри общей папки медиа.')
  const info = await stat(path)
  if (!info.isFile() || !extensions.includes(extname(path).slice(1).toLowerCase()) || !info.size || info.size > maxSize) {
    throw new Error('Файл не подходит по формату или размеру.')
  }
  return mediaAsset(media, path, info.size)
}
async function mediaAsset(media, path, size) {
  const hash = createHash('sha256')
  for await (const buffer of createReadStream(path)) hash.update(buffer)
  return { id: randomUUID(), path: relative(media, path).split(sep).join('/'), sha256: hash.digest('hex'), size }
}
async function saveSourceDraft(directory, before, projectId, engineReleaseId, asset, probeResult) {
  if (typeof engineReleaseId !== 'string' || !/^[0-9a-f]{40}$/i.test(engineReleaseId)) throw new Error('Проверь поле версия движка.')
  const engine = engineReleaseId.toLowerCase()
  const { cut, sourceTiming } = initialSourceTiming(asset.id, probeResult, before.preference?.targetDurationMs)
  const draft = { schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId: engine,
    compositionId: 'studio-demo', sourceAssetId: asset.id, assets: [asset],
    // Формат — как снято: вертикальное видео остаётся вертикальным. Сменить можно полем format.
    look: looks[0].look, format: nearestFormat(probeResult?.displayWidth ?? probeResult?.width, probeResult?.displayHeight ?? probeResult?.height) ?? '9:16',
    crop: 'auto', camera: 'auto', mix: { voice: true }, cut, captions: [], inserts: [], audioCues: [] }
  return replaceDraft(directory, before, draft, { timing: sourceTiming })
}
// FFmpeg лежит в сборке рядом с FFprobe, при разработке берётся из системы.
const ffmpegPath = () => app.isPackaged ?
  join(process.resourcesPath, 'ffprobe', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg') :
  process.env.STUDIO_WORKSHOP_FFMPEG_PATH ?? 'ffmpeg'
const inspectVideo = file => probeDesktopSource(file, { packaged: app.isPackaged, resources: process.resourcesPath })

async function chooseSource(projectId, engineReleaseId) {
  const directory = await draftFolder(projectId)
  const media = await mediaFolder()
  const chosen = await dialog.showOpenDialog(window, { title: 'Выбери исходник', defaultPath: media,
    properties: ['openFile'], filters: [{ name: 'Видео', extensions: sourceExtensions }] })
  if (chosen.canceled) return null
  const before = await withDraftLock(directory, () => draftSnapshot(directory))
  if (before.card) {
    const answer = await dialog.showMessageBox(window, { type: 'question', message: 'Заменить исходник локального черновика?',
      buttons: ['Отмена', 'Заменить'], defaultId: 0, cancelId: 0 })
    if (answer.response !== 1) return null
  }
  const sender = window.webContents
  const { probeResult, ...asset } = await importSource(media, chosen.filePaths[0], projectId, progress => {
    if (!sender.isDestroyed()) sender.send('studio:source-progress', { projectId, ...progress })
  }, inspectVideo).catch(error => {
    if (error.code === 'ENOSPC') throw new Error('В общей папке не хватает места для исходника.', { cause: error })
    if (['EPERM', 'EACCES', 'EROFS'].includes(error.code)) throw new Error('Проверь доступ Studio на чтение и запись в общую папку медиа.', { cause: error })
    if (error.code === 'ENOENT') throw new Error('Исходник или общая папка недоступны. Проверь Google Drive.', { cause: error })
    throw error
  })
  return withDraftLock(directory, () => saveSourceDraft(directory, before, projectId, engineReleaseId, asset, probeResult))
}
async function startClaude(directory) {
  if (process.platform === 'win32') {
    await run('where.exe', ['claude'], { cwd: directory, windowsHide: true }).catch(() => {
      throw new Error('Claude Code не найден. Установи его и перезапусти студию.')
    })
    const args = ['/d', '/c', 'start', 'Продакшн Студио', 'powershell.exe', '-NoExit', '-Command', 'claude']
    // stdio: ignore — иначе программа ждёт, пока человек закроет окно Claude Code, и все её кнопки не нажимаются.
    await new Promise((resolve, reject) => {
      spawn('cmd.exe', args, { cwd: directory, windowsHide: true, stdio: 'ignore' }).once('error', reject)
        .once('exit', code => code ? reject(new Error('Окно Claude Code не открылось. Повтори.')) : resolve())
    })
    return
  }
  await run(...macClaudeProbe).catch(() => {
    throw new Error('Claude Code не найден. Установи его и перезапусти студию.')
  })
  await run('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'tell application "Terminal"',
    '-e', 'activate', '-e', 'do script ("cd " & quoted form of (item 1 of argv) & " && claude")',
    '-e', 'end tell', '-e', 'end run', directory])
}
function bind(name, method, operation) {
  ipcMain.handle('studio:' + name, async (event, ...args) => {
    if (event.senderFrame?.url.split('#')[0] !== page || event.sender !== window?.webContents) throw new Error('Недопустимый запрос.')
    if (name.startsWith('workshop-')) {
      const session = workshopSession
      return workshopOperation(name, () => method(...args), (...fields) => {
        if (session === workshopSession) record(...fields)
      }, build.buildId)
    }
    if (!operation) return method(...args)
    const project = name === 'open-claude' ? args[0]?.projectId : args[0]
    const projectId = typeof project === 'string' && /^[0-9a-f-]{36}$/i.test(project) ? project : undefined
    const started = performance.now()
    try {
      const result = await method(...args)
      record('INFO', operation + '.finished', { project_id: projectId,
        duration_ms: Math.round(performance.now() - started),
        attributes: { status: result === false || result == null ? 'cancelled' : 'ok' } })
      return result
    } catch (error) {
      const code = failureCode(error)
      record(code === 'INVALID_INPUT' ? 'WARN' : 'ERROR', operation + '.failed', { project_id: projectId,
        duration_ms: Math.round(performance.now() - started),
        error: { code, operation: /^(?:claude|builder)/.test(operation) ? 'boot' : operation.startsWith('style') ? 'write' : 'import' } })
      throw error
    }
  })
}
bind('get-server', () => settings.server ?? '')
bind('get-app-info', () => ({ version: app.getVersion(), platform: process.platform, arch: process.arch, ...build }))
const builder = createLocalBuilder({
  savedFolder: () => settings.builder,
  pickFolder: async () => {
    const chosen = await dialog.showOpenDialog(window, { title: 'Где лежит папка сборщика prodakshn-studio?', properties: ['openDirectory'] })
    return chosen.canceled ? null : realpath(chosen.filePaths[0])
  },
  rememberFolder: folder => remember({ builder: folder }),
  open: path => shell.openPath(path)
})
bind('builder-status', () => builder.status())
bind('builder-start', () => builder.start(), 'builder_start')
bind('builder-stop', async () => { await builder.stop(); return true }, 'builder_stop')
// Окно закрывает вход сразу, а сервер отзывает его следом: без связи ключ всё равно уже стёрт с диска.
async function endSignIn() {
  const last = await vault?.forget()
  if (last && last.server === settings.server) {
    studioFetch('session/end', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: last.token }), redirect: 'error', signal: AbortSignal.timeout(15_000) }).catch(() => {})
  }
}
bind('set-server', async value => {
  const address = server(value)
  await endSignIn()
  await remember({ server: address })
  signIn.clear()
  workshopSession++
  clearWorkshop()
  await diagnostics?.then(log => log.clear()).catch(() => {})
  return address
})
bind('sign-out', async () => {
  signIn.clear()
  await endSignIn()
  workshopSession++
  clearWorkshop()
  await diagnostics?.then(log => log.clear()).catch(() => {})
  return true
})
bind('diagnostic-snapshot', () => diagnostics?.then(log => log.snapshot()).catch(() => []) ?? [])
let workshop
let workshopVideo
let workshopGeneration = 0
let workshopSession = 0
function clearWorkshop() {
  workshopGeneration++
  workshop?.claude?.abort()
  workshopVideo?.abort()
  workshop = undefined
}
function activeWorkshop(id) {
  if (!workshop || workshop.reference.referenceId !== id) throw new WorkshopError('Открой пакет референса заново.')
  return workshop
}
function decodeWorkshopJpeg(bytes, size) {
  const image = nativeImage.createFromBuffer(bytes)
  const decoded = image.getSize()
  if (decoded.width !== size.width || decoded.height !== size.height) return null
  return image.toJPEG(88)
}
function setWorkshop(reference) {
  clearWorkshop()
  workshop = { reference, observations: null }
  return publicWorkshopPackage(reference)
}

bind('workshop-remove', (id, index) => {
  const ref = activeWorkshop(id).reference
  const videos = ref.references ?? [ref]
  if (!Number.isInteger(index) || !videos[index]) throw new WorkshopError('Выбери ролик из подборки.')
  if (videos.length === 1) { clearWorkshop(); return null }
  return setWorkshop(workshopSet(videos.filter((_, i) => i !== index)))
})
bind('workshop-video', async id => {
  const previous = id ? activeWorkshop(id).reference : null
  const videos = previous ? [...(previous.references ?? [previous])] : []
  const generation = workshopGeneration
  const { filePaths } = await dialog.showOpenDialog(window, {
    title: 'Выбрать ролики одного стиля', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Видео MP4', extensions: ['mp4'] }]
  })
  if (!filePaths[0] || workshopVideo || generation !== workshopGeneration) return null
  if (videos.length + filePaths.length > maxReferences) {
    throw new WorkshopError('В подборке может быть до ' + maxReferences + ' роликов. Уже выбрано: ' + videos.length + '.')
  }
  const controller = new AbortController()
  workshopVideo = controller
  try {
    // Extract serially on low-memory Macs. Commit the entire selection only on success.
    for (const [index, file] of filePaths.entries()) {
      try {
        const ref = await analyzeWorkshopVideo(file, {
          packaged: app.isPackaged, resources: process.resourcesPath,
          ffmpegPath: app.isPackaged ? undefined : process.env.STUDIO_WORKSHOP_FFMPEG_PATH,
          decodeJpeg: decodeWorkshopJpeg, signal: controller.signal,
        })
        if (!ref || controller.signal.aborted || generation !== workshopGeneration) return null
        videos.push(ref)
        workshopSet(videos)
      } catch (error) {
        if (controller.signal.aborted || generation !== workshopGeneration) return null
        if (error instanceof WorkshopError) throw new WorkshopError('Выбранный MP4 №' + (index + 1) + '. ' + error.message, error.code)
        throw error
      }
    }
    return setWorkshop(workshopSet(videos))
  } finally {
    if (workshopVideo === controller) workshopVideo = undefined
  }
})
bind('workshop-cancel-video', () => workshopVideo?.abort())
bind('workshop-open', async () => {
  const generation = workshopGeneration
  const { filePaths } = await dialog.showOpenDialog(window, {
    title: 'Открыть report.json', properties: ['openFile'], filters: [{ name: 'Пакет референса', extensions: ['json'] }]
  })
  if (!filePaths[0] || generation !== workshopGeneration) return null
  const reference = await readWorkshopPackage(filePaths[0], decodeWorkshopJpeg)
  if (generation !== workshopGeneration) return null
  return setWorkshop(reference)
})
bind('workshop-ai-package', async id => {
  const { filePaths } = await dialog.showOpenDialog(window, {
    title: 'Куда сохранить пакет для ИИ', properties: ['openDirectory', 'createDirectory']
  })
  if (!filePaths[0]) return false
  const output = await exportWorkshopPrompt(filePaths[0], activeWorkshop(id).reference)
  await shell.openPath(output).catch(() => {})
  return true
})
async function importWorkshopAnswer(current, filename) {
  const observations = await readWorkshopAnswer(filename, current.reference)
  if (workshop !== current) return null
  current.observations = observations
  return observations
}
bind('workshop-answer', async id => {
  const current = activeWorkshop(id)
  const { filePaths } = await dialog.showOpenDialog(window, {
    title: 'Открыть ответ ИИ', properties: ['openFile'], filters: [{ name: 'Ответ ИИ', extensions: ['json'] }]
  })
  if (!filePaths[0] || workshop !== current) return null
  return importWorkshopAnswer(current, filePaths[0])
})
bind('workshop-open-claude', async id => {
  const current = activeWorkshop(id)
  if (current.openingTerminal) return false
  current.openingTerminal = true
  try {
    current.terminalFolder ??= await prepareWorkshopTerminal(join(app.getPath('userData'), 'workshop-claude'), current.reference)
      .catch(() => { throw new WorkshopError('Не удалось подготовить папку Claude Code.', 'STORAGE') })
    if (workshop !== current) return false
    await startClaude(current.terminalFolder).catch(() => {
      throw new WorkshopError('Не удалось открыть Claude Code. Проверь команду claude в терминале и перезапусти Studio.', 'UNAVAILABLE')
    })
    return true
  } finally {
    current.openingTerminal = false
  }
})
bind('workshop-load-claude-answer', async id => {
  const current = activeWorkshop(id)
  if (!current.terminalFolder) throw new WorkshopError('Сначала открой Claude Code из «Мастерской».')
  return importWorkshopAnswer(current, join(current.terminalFolder, 'answer.json'))
})
bind('workshop-claude', async id => {
  const current = activeWorkshop(id)
  if (current.claude) throw new WorkshopError('Разбор уже выполняется.')
  const input = analysisInput(current.reference)
  const videos = input.references ?? [input]
  const { response } = await dialog.showMessageBox(window, {
    type: 'question', buttons: ['Отмена', 'Отправить кадры'], defaultId: 0, cancelId: 0,
    message: input.references ? 'Сравнить ролики через Claude Code?' : 'Отправить кадры референса в Claude Code?',
    detail: 'Anthropic получит кадры (JPEG по порядку роликов: ' + videos.map(ref => ref.frames.length).join(', ') +
      '), таймкоды и чек-лист. Видео и звук остаются на компьютере.'
  })
  if (response !== 1 || activeWorkshop(id) !== current || current.claude) return null
  const controller = new AbortController()
  current.claude = controller
  try {
    const observations = await requestWorkshopAnalysis(input, { signal: controller.signal })
    if (!observations || controller.signal.aborted || workshop !== current) return null
    current.observations = observations
    return observations
  } finally {
    current.claude = undefined
  }
})
bind('workshop-cancel-claude', id => activeWorkshop(id).claude?.abort())
bind('workshop-export', async id => {
  const { filePath } = await dialog.showSaveDialog(window, {
    title: 'Сохранить отчёт', defaultPath: 'reference-analysis.md', filters: [{ name: 'Markdown', extensions: ['md'] }]
  })
  if (!filePath) return false
  const { reference, observations } = activeWorkshop(id)
  if (!observations) throw new WorkshopError('Сначала импортируй ответ ИИ.')
  await exportWorkshopReport(filePath, reference, observations)
  return true
})
bind('add-source', chooseSource, 'source_import')
bind('get-media-folder', () => settings.media ?? '')
bind('pick-media-folder', selectMediaFolder)
bind('use-project-source', async (projectId, release, asset) => {
  const directory = await draftFolder(projectId)
  return withDraftLock(directory, async () => {
    const before = await draftSnapshot(directory)
    if (before.card) return before.card
    const root = await mediaFolder()
    const validated = sourceAsset(asset)
    const source = await realpath(join(root, ...validated.path.split('/')))
    if (!inside(root, source)) throw new Error('Исходник должен быть внутри общей папки медиа.')
    return saveSourceDraft(directory, before, projectId, release, validated, await inspectVideo(source))
  })
}, 'source_use')
// Стили клиентов на экране «Стили и приёмы»: чтение без вопросов, если общая папка ещё не выбрана — пусто.
bind('style-shelf', async () => (await readShelf(settings.media)).map(style => ({ ...style, client: clientOf(style) })))
const some = (value, length) => (Array.isArray(value) ? value : []).slice(0, length)
bind('style-edit', async change => {
  const { style, isNew, skipped } = await editOnShelf(await mediaFolder(), { name: change?.name ? String(change.name) : null, look: lookValue(change?.look),
    client: change?.client ? String(change.client) : undefined,
    notesBefore: some(change.notesBefore, 200).map(String), notes: some(change.notes, 200).map(String), dropGraphics: some(change.dropGraphics, 80).map(String),
    graphics: some(change.graphics, 80).map(sketch => sketchValue(sketch, id => id)) })
  return { name: style.look.name, isNew, skipped }
}, 'style_save')
bind('style-remove', async name => removeFromShelf(await mediaFolder(), String(name ?? '')), 'style_remove')
bind('style-return', async ticket => returnToShelf(await mediaFolder(), String(ticket ?? '')), 'style_return')
// Экран «Клиенты»: правила и файлы из общей папки. Файл в окно отдаём сам, картинку — уменьшенной.
bind('clients', () => readClients(settings.media))
bind('client-create', async name => createClient(await mediaFolder(), name), 'client_create')
bind('client-rules', async (name, change) => {
  await saveRules(await mediaFolder(), name, { before: String(change?.before ?? ''), text: String(change?.text ?? '') })
  return true
}, 'client_rules')
bind('client-add', async (name, group) => {
  const media = await mediaFolder()
  const { filePaths } = await dialog.showOpenDialog(window, { title: 'Добавить файлы клиенту', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Картинки, шрифты, звук, видео, правила', extensions: ['png', 'jpg', 'jpeg', 'webp', 'ttf', 'otf', 'woff2', 'mp3', 'wav', 'm4a', 'mp4', 'mov', 'm4v', 'webm', 'md'] }] })
  return filePaths.length ? addClientFiles(media, name, filePaths, group === undefined ? undefined : String(group)) : null
}, 'client_files')
bind('client-folder', async name => { await shell.openPath(await openableFolder(await mediaFolder(), name)) })
bind('client-file', async (path, size) => {
  const file = await clientFile(settings.media, path)
  const kind = fileKind(file)
  if (!['image', 'font', 'sound'].includes(kind)) throw new Error('Такой файл открой в папке клиента.')
  const { size: weight } = await stat(file)
  if (kind === 'image') {
    const limit = Math.min(1200, Math.max(80, Number(size) || 320))
    // Огромный снимок уменьшает система: сами мы на секунды подвесили бы окно.
    const quick = weight > 8 * 1024 ** 2 ? await nativeImage.createThumbnailFromPath(file, { width: limit, height: limit }).catch(() => null) : null
    if (quick && !quick.isEmpty()) return quick.toDataURL()
    const picture = nativeImage.createFromPath(file)
    const wide = picture.isEmpty() ? null : picture.getSize()
    if (wide) return (Math.max(wide.width, wide.height) > limit ? picture.resize(wide.width >= wide.height ? { width: limit } : { height: limit }) : picture).toDataURL()
  }
  if (weight > 40 * 1024 ** 2) throw new Error('Файл слишком большой для показа.')
  const types = { ttf: 'font/ttf', otf: 'font/otf', woff2: 'font/woff2', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', webp: 'image/webp' }
  return 'data:' + (types[extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream') + ';base64,' + (await readFile(file)).toString('base64')
})
// Файлы клиента для версии ролика: с контрольной суммой, как их ждёт сборщик.
bind('client-assets', async paths => {
  const media = await mediaFolder()
  const result = []
  for (const path of some(paths, 12)) {
    const file = await clientFile(media, path)
    result.push(await mediaAsset(media, file, (await stat(file)).size))
  }
  return result
})
bind('pick-style-image', () => chooseMedia('Выбери изображение из общей папки', 'Изображения', ['png', 'jpg', 'jpeg', 'webp'], 50 * 1024 ** 2))
bind('request', async (path, options) => {
  if (!settings.server || options?.origin !== settings.server || typeof path !== 'string' || !/^[a-z0-9/-]{1,180}$/.test(path) || path.startsWith('worker/') ||
      !['GET', 'POST'].includes(options?.method) ||
      (options.body != null && (typeof options.body !== 'string' || Buffer.byteLength(options.body) > 256000))) {
    throw new Error('Недопустимый запрос к студии.')
  }
  const headers = { 'content-type': 'application/json' }
  if (typeof options.authorization === 'string' && /^Bearer [A-Za-z0-9_.-]{1,4096}$/.test(options.authorization)) {
    headers.authorization = options.authorization
  }
  const version = signIn.version()
  const address = settings.server
  const signing = options.method === 'POST' && (path === 'login' || path === 'session/refresh')
  const held = signing ? vault.version() : undefined
  let body = options.body
  if (signing && path === 'session/refresh') {
    const token = await vault.token(address)
    if (!token) return { status: 401, ok: false, data: { error: 'Войди в студию.' } }
    body = JSON.stringify({ refreshToken: token })
  }
  try {
    const { response, data, traceId, apiBuild } = await studioFetch(path, {
      method: options.method, body, headers, redirect: 'error', signal: AbortSignal.timeout(15_000)
    })
    // Команды Claude Code используют авторизацию окна, которое опрашивает state.
    signIn.observe(response.status, headers.authorization, version)
    if (signing) {
      const { refreshToken, expiresAt: _expiresAt, ...open } = data
      if (response.ok && typeof refreshToken === 'string') await vault.keep(address, refreshToken, held)
      else if (path === 'session/refresh' && [401, 403].includes(response.status)) await vault.forget(held)
      return { status: response.status, ok: response.ok, data: open, traceId, apiBuild }
    }
    return { status: response.status, ok: response.ok, data, traceId, apiBuild }
  } catch (error) {
    if (!(error instanceof StudioTransportError)) throw error
    return { transportFailure: true, traceId: error.traceId }
  }
})
const signIn = createSignIn()
let vault
function apiForSession() {
  const epoch = signIn.epoch()
  return async (path, init = {}) => {
    if (epoch !== signIn.epoch()) throw new NotSignedIn()
    const version = signIn.version()
    const signedIn = signIn.header()
    if (!signedIn || !settings.server) throw new NotSignedIn()
    const { response, data } = await studioFetch(path, {
      method: init.method ?? 'GET', headers: { 'content-type': 'application/json', authorization: signedIn },
      body: init.body === undefined ? undefined : JSON.stringify(init.body), redirect: 'error', signal: AbortSignal.timeout(30_000)
    })
    if (epoch !== signIn.epoch()) throw new NotSignedIn()
    if (response.status === 401) {
      signIn.observe(401, signedIn, version)
      throw new NotSignedIn()
    }
    if (!response.ok) throw new CommandError(typeof data.error === 'string' ? data.error : 'Студия не ответила.')
    return data
  }
}
let loopback = null
function commandChannel() {
  loopback ??= startLoopback(async (projectId, name, args) => {
    if (typeof projectId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId)) {
      throw new CommandError('Неизвестный проект. Открой его в студии заново.')
    }
    const studioApi = apiForSession()
    const media = typeof settings.media === 'string' ? settings.media : null
    const commands = createCommands({ confirmBuild, draftDir: await draftFolder(projectId), mediaRoot: media, projectId: projectId.toLowerCase(),
      api: studioApi, ffmpeg: ffmpegPath() })
    return commands(name, args)
  }).catch(error => {
    loopback = null
    throw error
  })
  return loopback
}
async function claudeFiles(channel) {
  return { port: channel.port, token: channel.token, execPath: process.execPath, platform: process.platform,
    cliText: await readFile(join(bundled, 'cli.cjs'), 'utf8') }
}
async function prepareClaude(directory, projectId) {
  await writeClaudeFiles(directory, { ...await claudeFiles(await commandChannel()), projectId })
}
// Канал команд поднимается при запуске программы, и все черновики сразу получают его новый порт и токен,
// поэтому Claude Code, открытый до перезапуска или обновления Studio, продолжает работать.
async function startCommandChannel() {
  const channel = await commandChannel()
  await refreshDraftSessions(join(app.getPath('userData'), 'drafts'), await claudeFiles(channel))
}
// Решение автора 2026-12-22: собирать сразу, без окна с вопросом. О смене нарезки Claude предупреждает команда check.
async function confirmBuild() {
  return true
}
bind('load-draft', async (projectId, optional) => {
  const directory = await draftFolder(projectId)
  const media = typeof settings.media === 'string' ? settings.media : null
  const { card } = await withDraftLock(directory, () => draftWithTranscript(directory, media))
  if (!card && optional !== true) throw new Error('Сначала добавь исходник или открой сохранённую версию.')
  return card
})
bind('review-draft', async (projectId, expected) => {
  const directory = await draftFolder(projectId)
  return withDraftLock(directory, async () => {
    const local = await draftSnapshot(directory)
    if (!local.card || local.card.projectId !== projectId || JSON.stringify(expected) !== JSON.stringify(local.card)) {
      throw new CommandError('Локальный черновик изменился. Открой его повторно.')
    }
    return authorizeBuild(directory, local, local.card, confirmBuild)
  })
})
bind('draft-saved', async (projectId, expected, approved) => {
  const directory = await draftFolder(projectId)
  return withDraftLock(directory, async () => {
    const local = await draftSnapshot(directory)
    if (!local.card || JSON.stringify(expected) !== JSON.stringify(local.card)) return
    const baseline = editBaseline(local.card, local.preference?.targetDurationMs)
    if (JSON.stringify(approved) === JSON.stringify(baseline)) await rememberBuild(directory, local, baseline)
  })
})
bind('sync-draft', async (value, action) => {
  const studioApi = apiForSession()
  if (!['push', 'pull'].includes(action)) throw new CommandError('Неизвестная операция с черновиком.')
  const projectId = uuid(value)
  const directory = await draftFolder(projectId)
  return withDraftLock(directory, () => syncSharedDraft({
    action, directory, projectId, origin: settings.server, api: studioApi,
    confirm: async () => {
      const choice = await dialog.showMessageBox(window, {
        type: 'question', title: 'Открыть общий черновик?',
        message: 'Открыть общий черновик в рабочей папке этого проекта?',
        detail: 'Текущая локальная карта и цель длительности сохранятся в отдельном файле.',
        buttons: ['Отмена', 'Открыть'], defaultId: 0, cancelId: 0
      })
      return choice.response === 1
    }
  }))
})
bind('open-claude', async value => {
  const directory = await draftFolder(value.projectId)
  const before = await withDraftLock(directory, () => draftSnapshot(directory))
  const existing = before.card
  if (!existing && !value.draft) throw new Error('Сначала добавь исходник.')
  if (value.draft && existing?.parentRevisionId !== value.parentId) {
    const parentRevisionId = uuid(value.parentId)
    if (existing) {
      const choice = await dialog.showMessageBox(window, {
        type: 'question', title: 'Открыть другую версию?', message: 'Загрузить выбранную версию поверх местного черновика?',
        detail: 'Текущая рабочая копия сохранится рядом в отдельном файле.', buttons: ['Отмена', 'Открыть выбранную'],
        defaultId: 0, cancelId: 0
      })
      if (choice.response !== 1) return false
    }
    if (value.draft.projectId !== value.projectId) throw new CommandError('Карта относится к другому проекту.')
    await withDraftLock(directory, () => replaceDraft(directory, before, { ...value.draft, parentRevisionId }))
  } else if (!before.baseline) {
    await withDraftLock(directory, () => rememberBuild(directory, before,
      editBaseline(existing, before.preference?.targetDurationMs)))
  }
  await withDraftLock(directory, async () => rememberAssets(directory, (await draftSnapshot(directory)).card?.assets))
  await prepareClaude(directory, uuid(value.projectId))
  await startClaude(directory)
  return true
}, 'claude')

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    if (url.split('#')[0] !== page) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    try {
      const link = new URL(url)
      // Старые сборки ссылались на ветку разработки, новые — на main.
      const presetSource = link.hostname === 'github.com' &&
        ['/GMANCO77/prodakshn-studio/blob/main/', '/GMANCO77/prodakshn-studio/blob/feat/prodakshn-studio/'].some(prefix => link.pathname.startsWith(prefix))
      if (link.protocol === 'https:' && (presetSource || ['drive.google.com'].includes(link.hostname))) {
        shell.openExternal(link.toString()).catch(() => {})
      }
    } catch {}
    return { action: 'deny' }
  })
})
function show() {
  window = new BrowserWindow({ width: 1320, height: 850, minWidth: 740, minHeight: 600,
    backgroundColor: '#1C1C1E', autoHideMenuBar: true,
    webPreferences: { preload: join(bundled, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } })
  window.on('closed', clearWorkshop)
  window.loadFile(join(bundled, 'ui', 'index.html')).catch(error => dialog.showErrorBox('Продакшн Студио', error.message))
}
function handleWindowsInstaller() {
  if (process.platform !== 'win32') return false
  const event = process.argv[1]
  if (event === '--squirrel-obsolete') {
    app.quit()
    return true
  }
  const commands = {
    '--squirrel-install': '--createShortcut',
    '--squirrel-updated': '--createShortcut',
    '--squirrel-uninstall': '--removeShortcut'
  }
  if (!Object.hasOwn(commands, event)) return false
  const update = join(dirname(process.execPath), '..', 'Update.exe')
  const executable = basename(process.execPath)
  run(update, [commands[event] + '=' + executable], { windowsHide: true })
    .catch(error => console.error('Windows shortcut update failed:', error.message))
    .finally(() => app.quit())
  return true
}

if (!handleWindowsInstaller()) {
  // Electron emits ready only after the entry module finishes loading.
  app.whenReady().then(async () => {
    diagnostics = createDesktopDiagnostics(app.getPath('userData'))
    record('INFO', 'app.started', { attributes: { build_id: build.buildId } })
    const key = join(app.getPath('userData'), 'studio-sign-in.json')
    vault = createVault({
      file: { read: () => readFile(key, 'utf8'), write: text => writeAtomically(key, text), remove: () => rm(key, { force: true }) },
      cipher: { available: () => safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
      encrypt: text => safeStorage.encryptString(text).toString('base64'),
      decrypt: text => safeStorage.decryptString(Buffer.from(text, 'base64')) }
    })
    try {
      const saved = JSON.parse(await readFile(stateFile(), 'utf8'))
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) settings = saved
    } catch {}
    // Ключ Anthropic прежних версий больше не нужен: Claude Code работает со своим входом.
    if ('anthropicKey' in settings) await remember({ anthropicKey: undefined }).catch(() => {})
    show()
    startCommandChannel().then(() => record('INFO', 'command_channel.ready')).catch(() => {
      record('ERROR', 'command_channel.failed', { error: { code: 'INTERNAL', operation: 'boot' } })
      console.error('Studio command channel failed')
    })
    setTimeout(reportComputer, 20_000)
    setInterval(reportComputer, 3 * 60 * 60 * 1000)
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) show() })
  }).catch(error => {
    record('ERROR', 'app.start_failed', { error: { code: 'INTERNAL', operation: 'boot' } })
    dialog.showErrorBox('Продакшн Студио', error.message)
    app.exit(1)
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('will-quit', () => { void diagnostics?.then(log => log.close()).catch(() => {}) })
}
