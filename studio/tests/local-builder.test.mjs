import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createLocalBuilder, isBuilderFolder, restartRequest } from '../apps/desktop/builder.mjs'
import { localBuilderView } from '../packages/ui/model.mjs'

const release = 'a'.repeat(40)
async function computer(t, { folder = 'prodakshn-studio', script = "$request = 'restart-requested'" } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'studio-builder-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  await mkdir(join(home, '.prodakshn-studio'))
  const place = join(home, folder)
  await mkdir(join(place, 'tools'), { recursive: true })
  await mkdir(join(place, '.git'))
  await writeFile(join(place, 'tools', 'Сборщик Windows.cmd'), '')
  await writeFile(join(place, 'tools', 'windows-worker.ps1'), script)
  const seen = { opened: [], remembered: [] }
  const state = { running: false, picked: null, saved: undefined, failure: '' }
  const builder = createLocalBuilder({ platform: 'win32', home, savedFolder: () => state.saved, held: async () => state.running,
    release: async () => release, pickFolder: async () => state.picked,
    rememberFolder: async value => { seen.remembered.push(value); state.saved = value },
    open: async path => { seen.opened.push(path); return state.failure } })
  return { home, place, builder, seen, state }
}
const asked = home => readFile(restartRequest(home), 'utf8').then(() => true, () => false)

test('a stopped builder starts by the same file as a double click', async t => {
  const { home, place, builder, seen, state } = await computer(t)
  assert.deepEqual(await builder.status(), { supported: true, background: false, found: true, running: false, stopping: false, updating: false, release })
  await writeFile(restartRequest(home), 'old') // осталась от прошлого раза
  assert.equal(await builder.start(), true)
  assert.deepEqual(seen.opened, [join(place, 'tools', 'Сборщик Windows.cmd')])
  assert.equal(await asked(home), false)
  state.failure = 'нет доступа'
  await assert.rejects(builder.start(), /Windows не открыла сборщик: нет доступа/)
})

test('a running builder is asked to update and is never started twice', async t => {
  const { home, builder, seen, state } = await computer(t)
  state.running = true
  assert.equal(await builder.start(), true)
  assert.deepEqual(seen.opened, [])
  assert.equal(await asked(home), true)
  assert.equal((await builder.status()).updating, true)
})

test('a running builder is asked to stop, and an old one says to update first', async t => {
  const { home, builder, state } = await computer(t, { script: "restart-requested -eq 'stop'" })
  await builder.stop() // выключенный трогать нечего
  assert.equal(await asked(home), false)
  state.running = true
  await builder.stop()
  assert.equal(await readFile(restartRequest(home), 'utf8'), 'stop')
  const { stopping, updating } = await builder.status()
  assert.deepEqual([stopping, updating], [true, false])
  const old = await computer(t)
  old.state.running = true
  await assert.rejects(old.builder.stop(), /Сначала обнови сборщик/)
  assert.equal(await asked(old.home), false)
})

test('a builder from before this change says what to do instead of waiting forever', async t => {
  const { home, builder, state } = await computer(t, { script: 'старый' })
  state.running = true
  await assert.rejects(builder.start(), /закрой его окно/)
  assert.equal(await asked(home), false)
})

test('the folder is asked for once and only a real builder folder is accepted', async t => {
  const { home, place, builder, seen, state } = await computer(t, { folder: 'Другая папка' })
  assert.equal((await builder.status()).found, false)
  assert.equal(await builder.start(), false) // человек закрыл окно выбора
  state.picked = home
  await assert.rejects(builder.start(), /Это не папка сборщика/)
  assert.deepEqual(seen.remembered, [])
  state.picked = place
  assert.equal(await builder.start(), true)
  assert.deepEqual(seen.remembered, [place])
  assert.equal(seen.opened.length, 1)
  assert.equal(await isBuilderFolder(undefined), false)
})

test('on Mac the button opens the update file, which waits for the running build itself', async t => {
  const home = await mkdtemp(join(tmpdir(), 'studio-builder-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const place = join(home, 'prodakshn-studio')
  await mkdir(join(place, 'tools'), { recursive: true })
  await mkdir(join(place, '.git'))
  await mkdir(join(home, '.prodakshn-studio'))
  const file = join(place, 'tools', 'Обновить сборщик.command')
  await writeFile(file, '')
  const opened = []
  const builder = createLocalBuilder({ platform: 'darwin', home, held: async () => true, release: async () => release,
    open: async path => { opened.push(path); return '' } })
  assert.deepEqual(await builder.status(), { supported: true, background: true, found: true, running: true, stopping: false, updating: false, release })
  assert.equal(await builder.start(), true)
  assert.deepEqual(opened, [file])
  assert.equal(await asked(home), false)
  await writeFile(restartRequest(home), '')
  assert.equal((await builder.status()).updating, true)
  assert.equal(await isBuilderFolder(place), false) // для Windows это не папка сборщика
})

test('other systems do not get the button', async () => {
  const builder = createLocalBuilder({ platform: 'linux' })
  assert.deepEqual(await builder.status(), { supported: false })
  await assert.rejects(builder.start(), /только в Windows и на Маке/)
})

test('the button says what will happen', () => {
  const base = { found: true, running: false, updating: false, release, pressed: false, expected: release }
  const label = change => { const { button, main, waiting } = localBuilderView({ ...base, ...change }); return [button, main, waiting] }
  assert.deepEqual(label({}), ['Запустить сборщик', false, false])
  assert.deepEqual(label({ pressed: true }), ['Запускаем сборщик…', false, true])
  assert.deepEqual(label({ running: true }), ['Обновить сборщик', false, false])
  assert.deepEqual(label({ running: true, expected: 'b'.repeat(40) }), ['Обновить сборщик', true, false])
  assert.deepEqual(label({ running: true, updating: true, pressed: true }), ['Обновляем сборщик…', false, true])
  assert.deepEqual(label({ running: true, stopping: true }), ['Останавливаем сборщик…', false, true])
  assert.match(localBuilderView({ ...base, found: false }).text, /указать папку/)
})
