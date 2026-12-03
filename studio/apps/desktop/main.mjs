import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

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
async function writeAtomically(file, text) {
  const temporary = join(dirname(file), '.' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, text, { flag: 'wx', encoding: 'utf8' })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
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
async function repo() {
  const saved = typeof settings.repo === 'string' ? await realpath(settings.repo).catch(() => null) : null
  if (saved && await stat(join(saved, 'tools', 'render_cut.py')).then(file => file.isFile(), () => false)) {
    return saved
  }
  const directory = await pickFolder('Выбери локальную копию prodakshn-studio')
  let root
  try {
    const top = (await run('git', ['rev-parse', '--show-toplevel'], { cwd: directory })).stdout.trim()
    root = await realpath(top)
    if (!(await stat(join(root, 'tools', 'render_cut.py'))).isFile()) throw new Error()
  } catch (error) {
    if (error.code === 'ENOENT' && error.path === 'git') throw new Error('Установи Git и перезапусти студию.')
    throw new Error('Выбери папку репозитория prodakshn-studio, скачанного через Git.')
  }
  await remember({ repo: root })
  return root
}
async function draftFolder(projectId) {
  const id = uuid(projectId)
  const root = await repo()
  const work = join(root, 'studio', '.work')
  await mkdir(work, { recursive: true })
  const actual = await realpath(work)
  if (!inside(root, actual)) throw new Error('Рабочая папка выходит за пределы prodakshn-studio.')
  const directory = join(actual, id)
  await mkdir(directory, { recursive: true })
  const verified = await realpath(directory)
  if (!inside(actual, verified)) throw new Error('Неверная рабочая папка проекта.')
  return verified
}
function inside(root, item) {
  const path = relative(root, item)
  return path.length > 0 && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}
async function readObject(directory, name, optional = false) {
  const path = join(directory, name)
  try {
    const file = await realpath(path)
    if (!inside(directory, file) || (await stat(file)).size > 256000) throw new Error('Монтажная карта недоступна или слишком велика.')
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null
    throw error
  }
}
async function writeObject(directory, name, value) {
  const path = join(directory, name)
  const current = await realpath(path).catch(error => {
    if (error.code === 'ENOENT') return path
    throw error
  })
  if (!inside(directory, current)) throw new Error('Рабочий файл выходит за пределы проекта.')
  const text = JSON.stringify(value, null, 2) + '\n'
  if (Buffer.byteLength(text) > 256000) throw new Error('Монтажная карта слишком велика.')
  await writeAtomically(path, text)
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
  return { status: response.status, ok: response.ok, data: await response.json().catch(() => ({})) }
})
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
  const instructions = join(directory, 'CLAUDE.md')
  await writeFile(instructions, '# Работа с версией ролика\n\nМеняй studio-revision.json в этой папке. Границы cut заданы в секундах исходника, события в startMs и endMs. Сохраняй идентификаторы проекта и медиа. После изменений отправь пользователя к кнопке «Сохранить версию и собрать».\n',
    { flag: 'wx', encoding: 'utf8' }).catch(error => { if (error.code !== 'EEXIST') throw error })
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
