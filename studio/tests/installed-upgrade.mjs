import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { desktopTarget, evaluate } from './desktop-devtools.mjs'

const [phase, executable, profile] = process.argv.slice(2)
assert.ok(['seed', 'verify'].includes(phase) && executable && profile && isAbsolute(executable) && isAbsolute(profile),
  'Use seed or verify with an absolute executable path and an isolated user data directory')

const settingsPath = join(profile, 'studio-settings.json')
const fixturePath = join(profile, 'upgrade-fixture.json')
const media = join(profile, 'media')
const repo = join(profile, 'repository')
const mediaFile = 'upgrade-test.mp4'
const server = 'http://127.0.0.1:1'
const engine = 'c'.repeat(40)
const legacyCut = { segments: [{ start: 0, end: 1 }] }

if (phase === 'seed') {
  await mkdir(join(repo, 'tools'), { recursive: true })
  await writeFile(join(repo, 'tools', 'render_cut.py'), '')
  await mkdir(media)
  await writeFile(settingsPath, JSON.stringify({ repo, media }), { flag: 'wx' })
  const output = join(media, mediaFile)
  const generated = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x90:rate=30',
    '-t', '4.2', '-c:v', 'mpeg4', output], { windowsHide: true })
  assert.equal(generated.status, 0, generated.error?.message ?? generated.stderr?.toString())
  const bytes = await readFile(output)
  await writeFile(fixturePath, JSON.stringify({
    project: randomUUID(), asset: { id: randomUUID(), path: mediaFile, size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') }
  }), { flag: 'wx' })
}
const fixture = JSON.parse(await readFile(fixturePath, 'utf8'))

const child = spawn(executable, ['--user-data-dir=' + profile, '--remote-debugging-port=0', '--enable-logging=stderr'],
  { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
let log = ''
let spawnError
child.stderr.setEncoding('utf8').on('data', chunk => { log = (log + chunk).slice(-12_000) })
child.once('error', error => { spawnError = error })
try {
  let endpoint
  const deadline = Date.now() + 30_000
  while (!endpoint && Date.now() < deadline) {
    if (spawnError) throw spawnError
    if (child.exitCode !== null) throw new Error('Desktop exited: ' + child.exitCode)
    endpoint = await desktopTarget(log)
    if (!endpoint) await delay(200)
  }
  assert.ok(endpoint, 'Isolated Desktop window did not start')
  const action = (fn, arg) => evaluate(endpoint, '(' + fn.toString() + ')(' + JSON.stringify(arg) + ')')
  const useSource = project => action(({ project, engine, asset }) => studioDesktop.useProjectSource(project, engine, asset),
    { project, engine, asset: fixture.asset })
  if (phase === 'seed') {
    await action(address => studioDesktop.setServer(address), server)
    assert.deepEqual((await useSource(fixture.project)).cut, legacyCut)
    console.log('Installed 0.1.9 wrote the isolated settings and its original draft.')
  } else {
    const { version } = JSON.parse(await readFile(new URL('../apps/desktop/package.json', import.meta.url)))
    assert.equal((await action(() => studioDesktop.getAppInfo())).version, version)
    assert.equal(await action(() => studioDesktop.getServer()), server)
    assert.equal(await action(() => studioDesktop.getMediaFolder()), media)
    const legacy = await action(project => studioDesktop.loadDraft(project), fixture.project)
    assert.deepEqual(legacy.cut, legacyCut)
    assert.deepEqual(legacy.assets, [fixture.asset])
    assert.deepEqual((await useSource(randomUUID())).cut.segments, [{ start: 0, end: 4.2 }])
    console.log('Installed ' + version + ' preserved 0.1.9 settings and its draft, and imported a new 4.2-second source.')
  }
} catch (error) {
  console.error(log)
  throw error
} finally {
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(5000) }).catch(() => {})
    child.kill()
    await exited
  }
}
