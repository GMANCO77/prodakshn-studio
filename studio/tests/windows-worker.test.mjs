// Настоящий tools/windows-worker.ps1 в отдельной папке: без сети, с опоздавшей сетью и с разошедшейся историей.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('../../tools/windows-worker.ps1', import.meta.url))
const options = { skip: process.platform !== 'win32' && 'только Windows', timeout: 60_000 }

async function builder(t, port, worker) {
  const base = await mkdtemp(join(tmpdir(), 'studio start '))
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
  const [remote, author, place, home] = ['remote.git', 'author', 'place', 'home'].map(name => join(base, name))
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false',
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
  async function put(root, path, text) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  await mkdir(home)
  git(base, 'init', '-q', '--bare', '-b', 'main', remote)
  git(base, 'init', '-q', '-b', 'main', author)
  // Свой замок вместо общего: настоящий сборщик на этом компьютере проверке не мешает, и она ему тоже.
  const script = await readFile(source, 'utf8')
  assert.equal(script.split('ProdakshnStudioWorker').length, 2)
  const lockName = 'StudioTest' + randomUUID()
  await put(author, 'tools/windows-worker.ps1', script.replace('ProdakshnStudioWorker', lockName))
  await put(author, 'editor/package-lock.json', '{}')
  await put(author, '.gitignore', 'node_modules\n')
  await put(author, 'version.txt', 'старая')
  // Вместо сборщика: записывает, какая версия запустилась, и просит окно закончить.
  await put(author, 'studio/apps/worker/run.mjs', worker?.(home) ?? `import { copyFileSync, writeFileSync } from 'node:fs'
copyFileSync('version.txt', ${JSON.stringify(join(home, 'started.txt'))})
writeFileSync(process.env.STUDIO_RESTART_REQUEST, '')`)
  const commit = (root, text) => { git(root, 'add', '.'); git(root, 'commit', '-qm', text) }
  commit(author, 'one')
  git(author, 'push', '-q', remote, 'main')
  git(base, 'clone', '-q', remote, place)
  await put(author, 'version.txt', 'новая')
  commit(author, 'two')
  git(author, 'push', '-q', remote, 'main')
  // Адрес как у GitHub, а файлы git берёт из соседней папки, когда «сеть» есть.
  git(place, 'config', 'remote.origin.url', 'https://127.0.0.1:' + port + '/repo.git')
  await put(place, 'editor/node_modules/@remotion/cli/remotion-cli.js', '')
  await writeFile(join(home, 'worker.env'), 'STUDIO_TRANSCRIBE=0\n')
  const lock = execFileSync(process.execPath, ['-e', "process.stdout.write(require('crypto').createHash('sha256').update('{}').digest('hex'))"], { encoding: 'utf8' })
  await writeFile(join(home, 'editor-lock.txt'), lock + ' ' + place)
  const start = (args, resolve) => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(place, 'tools', 'windows-worker.ps1'),
    '-Config', join(home, 'worker.env'), ...args], { env: { ...process.env, STUDIO_URL: 'https://studio.example.invalid' }, encoding: 'utf8', timeout: 50_000 }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, text: stdout + stderr }))
  return {
    place, home, git, put, commit,
    held: () => execFileSync('powershell.exe', ['-NoProfile', '-Command', "$m = $null; [Threading.Mutex]::TryOpenExisting('Local\\" + lockName + "', [ref]$m)"], { encoding: 'utf8' }).trim() === 'True',
    ask: text => writeFile(join(home, 'restart-requested'), text),
    launch: () => new Promise(resolve => start(['-NetworkWait', '1'], resolve)),
    online: () => git(place, 'config', 'url.' + remote.replaceAll('\\', '/') + '.insteadOf', 'https://127.0.0.1:' + port + '/repo.git'),
    started: () => readFile(join(home, 'started.txt'), 'utf8').catch(() => null),
    run: seconds => new Promise(resolve => start(['-NetworkWait', String(seconds), '-Inside'], resolve))
  }
}

async function freePort() {
  const server = createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))
  return port
}

test('the builder waits for a late network and then takes the new version', options, async t => {
  const port = await freePort()
  const place = await builder(t, port)
  place.online()
  const server = createServer(socket => socket.destroy())
  t.after(() => server.close())
  const later = setTimeout(() => server.listen(port, '127.0.0.1'), 5000)
  t.after(() => clearTimeout(later))
  const { code, text } = await place.run(40)
  assert.equal(code, 75, text)
  assert.match(text, /Жду, пока он появится/)
  assert.equal(await place.started(), 'новая', text)
})

test('without a network the builder starts on the version it already has', options, async t => {
  const place = await builder(t, await freePort())
  const { code, text } = await place.run(4)
  assert.equal(code, 75, text)
  assert.match(text, /работает на прежней версии/)
  assert.equal(await place.started(), 'старая', text)
})

test('a folder whose history went apart still stops with an explanation', options, async t => {
  const place = await builder(t, await freePort())
  place.online()
  await place.put(place.place, 'own.txt', 'своё')
  place.commit(place.place, 'own')
  const { code, text } = await place.run(0)
  assert.equal(code, 1, text)
  assert.match(text, /история разошлась/)
  assert.equal(await place.started(), null)
})

const until = async (check, text) => {
  for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 200)) }
  assert.fail(text)
}

test('the window closes by itself, the builder stays, updates and stops when asked', options, async t => {
  // Сборщик-заглушка: отмечает запуск и работает, пока не попросят, как настоящий между заданиями.
  let place // уборка — раньше удаления папки: упавшая проверка не оставит сборщик работать
  t.after(async () => { if (place?.held()) { await place.ask('stop'); await until(() => !place.held(), 'не остановился') } })
  place = await builder(t, await freePort(), home => `import { appendFileSync, existsSync } from 'node:fs'
appendFileSync(${JSON.stringify(join(home, 'started.txt'))}, 'раз ')
setInterval(() => { if (existsSync(process.env.STUDIO_RESTART_REQUEST)) process.exit(0) }, 100)`)
  const { code, text } = await place.launch()
  assert.equal(code, 0, text)
  assert.match(text, /Окно закроется само[\s\S]*Сборщик работает в фоне/)
  await until(async () => await place.started() === 'раз ', 'не запустился')
  assert.equal(place.held(), true)
  const second = await place.launch()
  assert.equal(second.code, 1)
  assert.match(second.text, /уже работает/)
  await place.ask(new Date().toISOString())
  await until(async () => await place.started() === 'раз раз ', 'не обновился')
  await place.ask('stop')
  await until(() => !place.held(), 'не остановился')
  assert.match(await readFile(join(place.home, 'builder.log'), 'utf8'), /Обновляю сборщик[\s\S]*остановлен по просьбе/)
  assert.equal(await place.started(), 'раз раз ')
})

test('when the start fails, the window keeps the reason', options, async t => {
  const place = await builder(t, await freePort())
  place.online()
  await place.put(place.place, 'own.txt', 'своё')
  place.commit(place.place, 'own')
  const { code, text } = await place.launch()
  assert.equal(code, 1, text)
  assert.match(text, /история разошлась/)
  assert.equal(place.held(), false)
})
