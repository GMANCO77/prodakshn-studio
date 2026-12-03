import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, copyFile, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { CommandError, createCommands, inside, NotSignedIn, readObject, writeAtomically, writeObject } from './commands.mjs'
import { claudeSettings, guideMarkdown, launcherCmd, launcherScript } from './draft-files.mjs'
import { startLoopback } from './loopback.mjs'

const run = promisify(execFile)
const bundled = dirname(fileURLToPath(import.meta.url))
const page = pathToFileURL(join(bundled, 'ui', 'index.html')).href
const stateFile = () => join(app.getPath('userData'), 'studio-settings.json')
let window
let settings = {}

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
async function pickFolder(message) {
  const chosen = await dialog.showOpenDialog(window, { title: message, properties: ['openDirectory'] })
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
  await copyLegacyDraft(id, verified)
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
async function chooseMedia(title, name, extensions, maxSize) {
  let media = typeof settings.media === 'string' ? await realpath(settings.media).catch(() => null) : null
  if (!media || !await stat(media).then(path => path.isDirectory(), () => false)) {
    media = await pickFolder('Выбери общую папку медиа из Google Drive')
    await remember({ media })
  }
  const chosen = await dialog.showOpenDialog(window, { title, defaultPath: media,
    properties: ['openFile'], filters: [{ name, extensions }] })
  if (chosen.canceled) throw new Error('Выбор файла отменён.')
  const path = await realpath(chosen.filePaths[0])
  if (!inside(media, path)) throw new Error('Исходник должен быть внутри общей папки медиа.')
  const info = await stat(path)
  if (!info.isFile() || !extensions.includes(extname(path).slice(1).toLowerCase()) || !info.size || info.size > maxSize) {
    throw new Error('Файл не подходит по формату или размеру.')
  }
  const hash = createHash('sha256')
  for await (const buffer of createReadStream(path)) hash.update(buffer)
  return { id: randomUUID(), path: relative(media, path).split(sep).join('/'), sha256: hash.digest('hex'), size: info.size }
}
async function chooseSource(projectId, engineReleaseId) {
  if (typeof engineReleaseId !== 'string' || !/^[0-9a-f]{40}$/i.test(engineReleaseId)) throw new Error('Проверь поле версия движка.')
  const engine = engineReleaseId.toLowerCase()
  const directory = await draftFolder(projectId)
  const asset = await chooseMedia('Выбери исходник из общей папки', 'Видео', ['mp4', 'mov', 'm4v', 'webm', 'mkv'], 100 * 1024 ** 3)
  const draft = { schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId: engine,
    compositionId: 'studio-demo', sourceAssetId: asset.id, assets: [asset],
    cut: { segments: [{ start: 0, end: 1 }] }, captions: [], inserts: [], audioCues: [] }
  const existing = await readDraft(directory)
  if (existing) {
    const answer = await dialog.showMessageBox(window, { type: 'question', message: 'Заменить исходник локального черновика?',
      buttons: ['Отмена', 'Заменить'], defaultId: 0, cancelId: 0 })
    if (answer.response !== 1) throw new Error('Выбор исходника отменён.')
    await writeObject(directory, 'draft-backup-' + randomUUID() + '.json', existing)
  }
  await writeObject(directory, 'studio-revision.json', draft)
  await writeObject(directory, 'cut.json', draft.cut)
  return draft
}
async function startClaude(directory) {
  if (process.platform === 'win32') {
    await run('where.exe', ['claude'], { cwd: directory, windowsHide: true }).catch(() => {
      throw new Error('Claude Code не найден. Установи его и перезапусти студию.')
    })
    const args = ['/d', '/c', 'start', 'Продакшн Студио', 'powershell.exe', '-NoExit', '-Command', 'claude']
    await run('cmd.exe', args, { cwd: directory, windowsHide: true })
    return
  }
  await run('/bin/zsh', ['-lc', 'command -v claude']).catch(() => {
    throw new Error('Claude Code не найден. Установи его и перезапусти студию.')
  })
  await run('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'tell application "Terminal"',
    '-e', 'activate', '-e', 'do script ("cd " & quoted form of (item 1 of argv) & " && claude")',
    '-e', 'end tell', '-e', 'end run', directory])
}
function bind(name, method) {
  ipcMain.handle('studio:' + name, async (event, ...args) => {
    if (event.senderFrame?.url.split('#')[0] !== page || event.sender !== window?.webContents) throw new Error('Недопустимый запрос.')
    return method(...args)
  })
}
bind('get-server', () => settings.server ?? '')
bind('set-server', async value => {
  const address = server(value)
  await remember({ server: address })
  return address
})
bind('add-source', chooseSource)
bind('pick-style-image', () => chooseMedia('Выбери изображение из общей папки', 'Изображения', ['png', 'jpg', 'jpeg', 'webp'], 50 * 1024 ** 2))
bind('request', async (path, options) => {
  if (!settings.server || typeof path !== 'string' || !/^[a-z0-9/-]{1,180}$/.test(path) || path.startsWith('worker/') ||
      !['GET', 'POST'].includes(options?.method) ||
      (options.body != null && (typeof options.body !== 'string' || Buffer.byteLength(options.body) > 256000))) {
    throw new Error('Недопустимый запрос к студии.')
  }
  const headers = { 'content-type': 'application/json' }
  if (typeof options.authorization === 'string' && /^Bearer [A-Za-z0-9_.-]{1,4096}$/.test(options.authorization)) {
    headers.authorization = options.authorization
  }
  const response = await fetch(settings.server + '/api/v1/' + path, {
    method: options.method, body: options.body, headers, redirect: 'error', signal: AbortSignal.timeout(15_000)
  })
  // Команды Claude Code ходят на сервер от имени того, кто вошёл в окно: UI опрашивает state раз в 5 с.
  if (response.status === 401) signedIn = null
  else if (response.ok && headers.authorization) signedIn = headers.authorization
  return { status: response.status, ok: response.ok, data: await response.json().catch(() => ({})) }
})
let signedIn = null
async function studioApi(path, init = {}) {
  if (!signedIn || !settings.server) throw new NotSignedIn()
  const response = await fetch(settings.server + '/api/v1/' + path, {
    method: init.method ?? 'GET', headers: { 'content-type': 'application/json', authorization: signedIn },
    body: init.body === undefined ? undefined : JSON.stringify(init.body), redirect: 'error', signal: AbortSignal.timeout(30_000)
  })
  if (response.status === 401) {
    signedIn = null
    throw new NotSignedIn()
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new CommandError(typeof data.error === 'string' ? data.error : 'Студия не ответила.')
  return data
}
function anthropicKey() {
  if (typeof settings.anthropicKey !== 'string' || !settings.anthropicKey) return null
  try {
    return safeStorage.decryptString(Buffer.from(settings.anthropicKey, 'base64'))
  } catch {
    return null
  }
}
bind('set-api-key', async key => {
  if (typeof key !== 'string' || !/^sk-ant-[A-Za-z0-9_-]{20,200}$/.test(key.trim())) throw new Error('Это не похоже на ключ Anthropic API.')
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Система не даёт зашифровать ключ.')
  await remember({ anthropicKey: safeStorage.encryptString(key.trim()).toString('base64') })
  return true
})
bind('has-api-key', () => Boolean(settings.anthropicKey))
bind('clear-api-key', async () => {
  await remember({ anthropicKey: undefined })
  return true
})
let loopback = null
function commandChannel() {
  loopback ??= startLoopback(async (projectId, name, args) => {
    if (typeof projectId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId)) {
      throw new CommandError('Неизвестный проект. Открой его в студии заново.')
    }
    const media = typeof settings.media === 'string' ? settings.media : null
    const commands = createCommands({ draftDir: await draftFolder(projectId), mediaRoot: media, projectId: projectId.toLowerCase(),
      api: studioApi, apiKey: anthropicKey })
    return commands(name, args)
  }).catch(error => {
    loopback = null
    throw error
  })
  return loopback
}
// Файлы для Claude Code в папке черновика: памятка, клиент команд, сессия канала, обёртки и ключ через apiKeyHelper.
async function prepareClaude(directory, projectId) {
  const channel = await commandChannel()
  const tools = join(directory, '.studio')
  await mkdir(tools, { recursive: true })
  await mkdir(join(directory, '.claude'), { recursive: true })
  await writeFile(join(directory, 'CLAUDE.md'), guideMarkdown(), 'utf8')
  await writeFile(join(tools, 'cli.cjs'), await readFile(join(bundled, 'cli.cjs'), 'utf8'), 'utf8')
  await writeFile(join(tools, 'session.json'), JSON.stringify({ port: channel.port, token: channel.token, projectId }), 'utf8')
  const launcher = join(tools, 'studio')
  await writeFile(launcher, launcherScript(process.execPath, join(tools, 'cli.cjs')), 'utf8')
  await chmod(launcher, 0o755)
  let helper = launcher
  if (process.platform === 'win32') {
    helper = join(tools, 'studio.cmd')
    await writeFile(helper, launcherCmd(process.execPath), 'utf8')
  }
  const local = join(directory, '.claude', 'settings.local.json')
  const current = await readFile(local, 'utf8').then(text => JSON.parse(text), () => ({}))
  const base = current && typeof current === 'object' && !Array.isArray(current) ? current : {}
  await writeAtomically(local, JSON.stringify({ ...base, ...claudeSettings(helper) }, null, 2) + '\n')
}
async function readDraft(directory) {
  const document = await readObject(directory, 'studio-revision.json', true)
  if (!document) return null
  const cut = await readObject(directory, 'cut.json', true)
  if (cut && JSON.stringify(cut) !== JSON.stringify(document.cut)) {
    const manifestPath = join(directory, 'studio-revision.json')
    const legacyPath = join(directory, 'cut.json')
    const [manifest, legacy] = await Promise.all([stat(manifestPath), stat(legacyPath)])
    if (legacy.mtimeMs > manifest.mtimeMs) document.cut = { ...document.cut, ...cut }
  }
  return document
}
bind('load-draft', async projectId => {
  const draft = await readDraft(await draftFolder(projectId))
  if (!draft) throw new Error('Сначала добавь исходник или открой сохранённую версию.')
  return draft
})
bind('open-claude', async value => {
  const directory = await draftFolder(value.projectId)
  const existing = await readDraft(directory)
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
      await writeObject(directory, 'draft-backup-' + randomUUID() + '.json', existing)
    }
    await writeObject(directory, 'studio-revision.json', { ...value.draft, parentRevisionId })
    await writeObject(directory, 'cut.json', value.draft.cut)
  }
  await prepareClaude(directory, uuid(value.projectId))
  await startClaude(directory)
  return true
})

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    if (url.split('#')[0] !== page) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    try {
      const link = new URL(url)
      const presetSource = link.hostname === 'github.com' &&
        link.pathname.startsWith('/GMANCO77/prodakshn-studio/blob/feat/prodakshn-studio/')
      if (link.protocol === 'https:' && (presetSource || ['drive.google.com', 'library.example.invalid'].includes(link.hostname))) {
        shell.openExternal(link.toString()).catch(() => {})
      }
    } catch {}
    return { action: 'deny' }
  })
})
function show() {
  window = new BrowserWindow({ width: 1320, height: 850, minWidth: 740, minHeight: 600,
    backgroundColor: '#121312', autoHideMenuBar: true,
    webPreferences: { preload: join(bundled, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } })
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
    try {
      const saved = JSON.parse(await readFile(stateFile(), 'utf8'))
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) settings = saved
    } catch {}
    show()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) show() })
  }).catch(error => {
    dialog.showErrorBox('Продакшн Студио', error.message)
    app.exit(1)
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
