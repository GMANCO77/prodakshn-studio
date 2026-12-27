import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { StudioError } from '../packages/contracts/revision.mjs'
import { desktopTarget, evaluate } from './desktop-devtools.mjs'

const projectId = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const userId = '791ef3fa-e37d-4b22-a206-b645c7560c70'
const revisionId = '5d415031-dffc-4a62-9dde-7d3c849c9113'
const projects = []
const revisions = new Map()
const sources = new Map()
let revisionBody
const operations = []
let failNextState = false
let observedStateFailure = false
let accessToken = 'synthetic-access'
let refreshToken = 'synthetic-refresh'
let sessionExpired = false
let refreshes = 0
let logouts = 0
let dropArchiveResponse
const archiveRequests = []

const store = {
  async login(email, password) {
    if (email !== 'desktop@example.com' || password !== 'synthetic-password') {
      throw new StudioError(401, 'Проверь почту и пароль.')
    }
    return { accessToken, refreshToken }
  },
  async refresh(token) {
    assert.equal(token, refreshToken)
    refreshes++
    sessionExpired = false
    accessToken = 'synthetic-renewed-access'
    refreshToken = 'synthetic-renewed-refresh'
    return { accessToken, refreshToken }
  },
  async logout(token) {
    assert.equal(token, refreshToken)
    logouts++
  },
  async user(token) {
    if (sessionExpired || token !== accessToken) throw new StudioError(401, 'Войди в студию.')
    return { id: userId }
  },
  async rpc(name, params) {
    assert.equal(params.actor, userId)
    switch (name) {
      case 'studio_state':
        if (failNextState) {
          failNextState = false
          observedStateFailure = true
          throw new StudioError(503, 'Служебный сбой связи.')
        }
        return { displayName: 'Тестовый монтажёр', projects: projects.filter(project => !project.archived_at),
          trash: projects.filter(project => project.archived_at), revisions: projects.some(project => !project.archived_at) ? [...revisions.values()] : [],
          jobs: [], artifacts: [], comments: [],
          sources: [...sources.values()].filter(item => projects.some(project => project.id === item.project_id && !project.archived_at)),
          workers: [{ name: 'Mac', lastSeen: new Date().toISOString(), engineReleaseId: 'c'.repeat(40) }] }
      case 'studio_create_project':
        projects.push({ id: projectId, title: params.title })
        return { id: projectId }
      case 'studio_register_source': {
        assert.equal(params.proj, projectId)
        const existing = sources.get(params.source_id)
        if (existing) return existing
        const source = { project_id: projectId, asset: params.source_asset, status: 'waiting' }
        sources.set(params.source_id, source)
        return source
      }
      case 'studio_change_project': {
        const project = projects.find(project => project.id === params.proj)
        assert.ok(project)
        if (params.action === 'rename') project.title = params.new_title
        else if (params.action === 'trash') project.archived_at = new Date().toISOString()
        else if (params.action === 'restore') project.archived_at = null
        else assert.fail('Unknown project action: ' + params.action)
        return project
      }
      case 'studio_save_revision':
        assert.equal(params.body.cut.segments[0].end, 1.25)
        assert.equal(params.body.engineReleaseId, 'c'.repeat(40), 'The engine must come from the Mac worker')
        assert.equal(params.enqueue_preview, true)
        operations.push(params.op)
        revisionBody = params.body
        if (operations.length === 1) failNextState = true
        revisions.set(params.op, { id: revisionId, project_id: projectId, author_name: 'Тестовый монтажёр',
          created_at: new Date().toISOString() })
        return { revisionId }
      case 'studio_revision_body':
        assert.equal(params.rev, revisionId)
        return revisionBody
      default:
        throw new Error('Unexpected RPC: ' + name)
    }
  }
}

let step
async function until(description, check) {
  step = description
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error('Packaged app exited: ' + (child.exitCode ?? child.signalCode))
    }
    const value = await check()
    if (value) return value
    await delay(200)
  }
  throw new Error('Timed out: ' + description)
}

const out = resolve('apps/desktop/out')
const override = process.env.STUDIO_TEST_DESKTOP_EXECUTABLE
const directories = override ? [] : (await readdir(out, { withFileTypes: true }))
  .filter(entry => entry.isDirectory() && entry.name.endsWith('-' + process.platform + '-' + process.arch))
if (!override) assert.equal(directories.length, 1, 'Expected one packaged app for this platform')
const binary = override ?? join(out, directories[0].name, process.platform === 'win32'
  ? 'prodakshn-studio.exe'
  : 'Продакшн Студио.app/Contents/MacOS/prodakshn-studio')
const profile = await mkdtemp(join(tmpdir(), 'studio-startup-'))
const repo = join(profile, 'repository')
const media = join(profile, 'media')
const testProbe = process.env.STUDIO_TEST_PACKAGED_PROBE === '1'
const settingsPath = join(profile, 'studio-settings.json')
await mkdir(join(repo, 'tools'), { recursive: true })
await writeFile(join(repo, 'tools', 'render_cut.py'), '')
await mkdir(media)
await writeFile(settingsPath, JSON.stringify({ repo, media }))

const api = createServer(async (req, res) => {
  try {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const request = new Request('http://127.0.0.1' + req.url, {
      method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined
    })
    const archive = request.method === 'POST' && request.url.endsWith('/trash')
    if (archive) archiveRequests.push(request.headers.get('x-studio-trace-id'))
    if (archive && dropArchiveResponse === 'before') {
      dropArchiveResponse = undefined
      res.destroy()
      return
    }
    const response = await dispatch(request, store)
    if (archive && dropArchiveResponse === 'after') {
      dropArchiveResponse = undefined
      res.destroy()
      return
    }
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(await response.text())
  } catch (error) {
    console.error(error)
    res.writeHead(500).end()
  }
})
api.listen(0, '127.0.0.1')
await once(api, 'listening')
const origin = 'http://127.0.0.1:' + api.address().port
const childEnvironment = { ...process.env }
if (testProbe) {
  for (const name of Object.keys(childEnvironment).filter(name => name.toUpperCase() === 'PATH')) delete childEnvironment[name]
  childEnvironment.PATH = process.platform === 'win32' ? dirname(process.env.ComSpec) : ''
  childEnvironment.STUDIO_FFPROBE_PATH = join(profile, 'missing-ffprobe')
}
let child
let errors = ''
let spawnError
let endpoint
function launch() {
  errors = ''
  child = spawn(binary, [
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--enable-logging=stderr',
    // Without this macOS may ask for the user's password and block the program until someone answers.
    ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : [])
  ], { env: childEnvironment, stdio: ['ignore', 'ignore', 'pipe'] })
  child.stderr.setEncoding('utf8').on('data', text => { errors = (errors + text).slice(-12_000) })
  child.once('error', error => { spawnError = error })
}
// Closes the window as a person does and opens the program again with the same profile.
async function reopen() {
  await action(() => { setTimeout(() => window.close(), 50) })
  if (process.platform === 'darwin') {
    // A Mac program keeps running without windows. SIGTERM makes Electron quit the normal way, as Cmd+Q does.
    await until('window closed', async () => !await desktopTarget(errors))
    child.kill()
  }
  step = 'program exits after its window is closed'
  if (child.exitCode === null && child.signalCode === null) await once(child, 'exit', { signal: AbortSignal.timeout(15_000) })
  launch()
  endpoint = await until('web content ready again', () => desktopTarget(errors))
}
launch()
const action = (fn, arg) => evaluate(endpoint, '(' + fn.toString() + ')(' + JSON.stringify(arg) + ')')
const hasText = text => until(text, () => action(value => document.body?.innerText.includes(value), text))
const submit = fields => until('form ' + Object.keys(fields), () => action(fields => {
  const first = document.querySelector('[name="' + Object.keys(fields)[0] + '"]')
  if (!first) return false
  for (const [key, value] of Object.entries(fields)) first.form.elements.namedItem(key).value = value
  first.form.requestSubmit()
  return true
}, fields))
const click = text => until(text, () => action(value => {
  const button = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === value && !item.disabled)
  if (!button) return false
  button.click()
  return true
}, text))
try {
  endpoint = await until('web content ready', () => desktopTarget(errors))
  await hasText('Адрес студии')
  await until('about is available before sign-in', () => action(() => {
    const summary = document.querySelector('.studio-about summary')
    if (!summary) return false
    summary.parentElement.open = true
    return true
  }))
  const packageVersion = JSON.parse(await readFile(new URL('../apps/desktop/package.json', import.meta.url))).version
  assert.equal((await action(() => studioDesktop.getAppInfo())).version, packageVersion)
  await hasText('Продакшн Студио ' + packageVersion)
  assert.equal(await action(() => Boolean(document.querySelector('[role="alert"]'))), false,
    'Getting the desktop configuration must succeed')
  // The UI ships its own fonts. They must load under file://; a stale UI without them fails here.
  const fonts = await until('document.fonts.ready', () => action(() => document.fonts.status === 'loaded' && {
    check: document.fonts.check('14px "Golos Text"'),
    loaded: [...document.fonts].some(face => face.family.replace(/["']/g, '') === 'Golos Text' && face.status === 'loaded')
  }))
  assert.ok(fonts.check && fonts.loaded,
    'Bundled font "Golos Text" is missing or did not load in the packaged UI: ' + JSON.stringify(fonts))
  await submit({ address: origin })
  await hasText('Войти в студию')
  assert.deepEqual(JSON.parse(await readFile(settingsPath, 'utf8')), { repo, media, server: origin })
  await submit({ email: 'desktop@example.com', password: 'wrong' })
  await hasText('Проверь почту и пароль.')
  await submit({ email: 'desktop@example.com', password: 'synthetic-password' })
  await hasText('Тестовый монтажёр')
  sessionExpired = true
  // Sounds travel inside the program and must decode under file://.
  await action(() => {
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) { globalThis.heardSounds = (globalThis.heardSounds ?? 0) + 1; return start.apply(this, args) }
  })
  await until('a button makes a sound', () => action(() => {
    document.querySelector('.topbar-sections a').click()
    return globalThis.heardSounds > 0
  }))
  await click('Новый проект')
  await submit({ title: 'Служебная сборка' })
  await hasText('Служебная сборка')
  assert.equal(refreshes, 1, 'The expired Desktop session must refresh once and retry the same action')
  await click('Сохранить версию и собрать')
  await hasText('Сначала добавь исходник или открой сохранённую версию.')

  if (testProbe) {
    for (const [id, file, durationMs] of [[projectId, 'Тестовый файл.mp4', 10000], [randomUUID(), 'short.mov', 2400]]) {
      const input = join(media, file)
      const generated = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
        'color=size=160x90:rate=30', '-t', String(durationMs / 1000), '-c:v', 'mpeg4', input])
      assert.equal(generated.status, 0, generated.error?.message ?? generated.stderr?.toString())
      const bytes = await readFile(input)
      const asset = { id: userId, path: file, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
      const draft = await action(({ id, asset }) => globalThis.studioDesktop.useProjectSource(id, 'c'.repeat(40), asset), { id, asset })
      assert.deepEqual(draft.cut.segments, [{ start: 0, end: durationMs / 1000 }])
      const timing = join(profile, 'drafts', id, 'studio-source-timing.json')
      assert.equal(JSON.parse(await readFile(timing, 'utf8')).sourceDurationMs, durationMs)
      const reopened = await action(({ id, asset }) => globalThis.studioDesktop.useProjectSource(id, 'c'.repeat(40), asset), { id, asset })
      assert.deepEqual(reopened.cut, draft.cut)
    }
    console.log('Installed FFprobe created and reopened 10-second MP4 and 2.4-second MOV cuts without FFprobe on PATH.')
  }

  // Черновики теперь лежат в профиле программы, а не в копии prodakshn-studio.
  const folder = join(profile, 'drafts', projectId)
  const manifest = join(folder, 'studio-revision.json')
  await writeFile(manifest, JSON.stringify({
    schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId: 'a'.repeat(40),
    compositionId: 'studio-demo', sourceAssetId: userId,
    assets: [{ id: userId, path: 'Исходники/служебный.mp4', sha256: 'b'.repeat(64), size: 120 }],
    cut: { segments: [{ start: 0, end: 2 }] }, captions: [], inserts: [], audioCues: []
  }))
  const earlier = new Date(Date.now() - 60_000)
  await utimes(manifest, earlier, earlier)
  await writeFile(join(folder, 'cut.json'), JSON.stringify({ segments: [{ start: 0, end: 1.25 }] }))
  await click('Сохранить версию и собрать')
  await until('simulated API interruption after saving', () => observedStateFailure)
  await click('Сохранить версию и собрать')
  await hasText('Версия сохранена. Сборка в очереди.')
  assert.equal(operations.length, 2)
  assert.equal(operations[0], operations[1], 'A retry of the same draft must reuse its operation ID')
  assert.equal(revisions.size, 1)
  assert.equal(sources.size, 1)
  await hasText('ждёт файл из Google Drive')
  sources.get(userId).status = 'ready'
  await hasText('исходник готов')
  await click('Настройки проекта')
  await submit({ title: 'Проект после переименования' })
  await hasText('Название обновлено.')
  await until('renamed project heading', () => action(
    value => document.querySelector('main h1')?.textContent === value, 'Проект после переименования'
  ))
  await click('Настройки проекта')
  await click('Удалить проект…')
  await click('Отмена')
  await until('deletion confirmation dismissed', () => action(() => !document.querySelector('.window')))
  assert.equal(projects[0].archived_at, undefined)
  await click('Настройки проекта')
  await click('Удалить проект…')
  dropArchiveResponse = 'before'
  await click('Переместить в корзину')
  await hasText('Проект по-прежнему активен. Можно повторить перенос.')
  assert.equal(archiveRequests.length, 1)
  assert.equal(projects[0].archived_at, undefined)
  dropArchiveResponse = 'after'
  await click('Переместить в корзину')
  await hasText('Проект перемещён в корзину.')
  const localEvents = (await action(() => studioDesktop.diagnosticSnapshot())).map(JSON.parse)
  assert.equal(archiveRequests.length, 2)
  assert.ok(archiveRequests.every(trace => localEvents.some(event => event.trace_id === trace &&
    event.event === 'request.failed' && event.attributes.route === 'project.trash')))
  await until('archived project is in the trash', () => action(value =>
    document.querySelector('main h1')?.textContent === 'Корзина' && document.querySelector('.trash-view li')?.textContent.includes(value),
  'Проект после переименования'))
  await click('Восстановить')
  await hasText('Проект восстановлен.')
  await hasText('Версия 1')
  await until('restored project heading', () => action(
    value => document.querySelector('main h1')?.textContent === value, 'Проект после переименования'
  ))
  assert.equal(projects[0].archived_at, null)
  assert.equal(revisions.size, 1)

  // The sign-in outlives the program: encrypted on disk, unknown to the page, gone after «Выйти».
  const keyFile = join(profile, 'studio-sign-in.json')
  const kept = await readFile(keyFile, 'utf8')
  assert.ok(!kept.includes(refreshToken) && !kept.includes(Buffer.from(refreshToken).toString('base64')), 'The key must be encrypted')
  assert.equal(await action(value => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes(value), 'synthetic-re'), false)
  const before = refreshes
  await reopen()
  await hasText('Тестовый монтажёр')
  assert.equal(refreshes, before + 1, 'The reopened program must sign in without a password')
  await action(() => document.querySelector('.topbar button[title="Меню"]').click())
  await click('Выйти')
  await hasText('Войти в студию')
  await until('sign-out revokes the key on the server', () => logouts === 1)
  await assert.rejects(readFile(keyFile), { code: 'ENOENT' })
  await reopen()
  await hasText('Войти в студию')
  assert.equal(refreshes, before + 1)
  console.log('Packaged client passed setup, login, remembered sign-in, source readiness, draft retry and project management checks.')
} catch (error) {
  console.error(errors)
  console.error('Stopped at: ' + step)
  throw error
} finally {
  api.close()
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(5000) })
    child.kill()
    await exited.catch(() => child.kill('SIGKILL'))
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
}
