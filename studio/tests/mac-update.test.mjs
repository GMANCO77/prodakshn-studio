import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

// Перезапуск службы из «Обновить сборщик.command» на подставных launchctl и plutil: настоящая служба не нужна и не трогается.
const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash'
const options = { skip: existsSync(bash) ? false : 'нужен bash' }
const source = await readFile(new URL('../../tools/Обновить сборщик.command', import.meta.url), 'utf8')
const cut = (from, to) => source.slice(source.indexOf(from), source.indexOf(to))
const script = cut('LABEL=', 'step "Папка') + `
sleep() { :; }
id() { echo 501; }
launchctl() {
  echo "$1" >> "$HOME/calls"
  case "$1" in
    print) [ -f "$HOME/loaded" ] || return 113; printf '\tstate = running\n' ;;
    bootout) [ "$BREAK" = bootout ] || rm -f "$HOME/loaded" ;;
    bootstrap)
      if [ -f "$HOME/loaded" ] || [ "$BREAK" = all ] || { [ "$BREAK" = new ] && grep -q Materialize "$3"; }; then
        echo "Bootstrap failed: 5: Input/output error" >&2; return 5
      fi
      cp "$3" "$HOME/loaded" ;;
  esac
}
plutil() {
  local file; for file; do :; done
  case "$1" in
    -p) grep -q '<key>MaterializeDatalessFiles</key><true/>' "$file" && echo '  "MaterializeDatalessFiles" => true'; return 0 ;;
    -remove) sed 's#<key>MaterializeDatalessFiles</key><[a-z]*/>##' "$file" > "$HOME/edit" && cat "$HOME/edit" > "$file" ;;
    -insert) [ "$BREAK" != edit ] && sed 's#</dict>#<key>MaterializeDatalessFiles</key><true/></dict>#' "$file" > "$HOME/edit" && cat "$HOME/edit" > "$file" ;;
  esac
}
` + cut('step "Перезапускаю', '# Версия движка') + '\necho КОНЕЦ\n'

const before = '<dict><key>KeepAlive</key><true/></dict>\n'
const after = '<dict><key>KeepAlive</key><true/><key>MaterializeDatalessFiles</key><true/></dict>\n'

async function update(t, { plist = before, loaded = plist, fault = '' } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'studio-mac-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const folder = join(home, 'Library', 'LaunchAgents')
  await mkdir(folder, { recursive: true })
  await writeFile(join(home, 'update.sh'), script)
  if (plist) await writeFile(join(folder, 'studio.prodakshn.worker.plist'), plist)
  if (loaded) await writeFile(join(home, 'loaded'), loaded)
  const { status, stdout } = spawnSync(bash, ['update.sh'], {
    cwd: home, input: '', encoding: 'utf8', env: { ...process.env, HOME: home.replaceAll('\\', '/'), BREAK: fault, STUDIO_LOAD_TRIES: '2' }
  })
  const read = path => readFile(path, 'utf8').catch(() => null)
  return { status, stdout, left: await readdir(folder), plist: await read(join(folder, 'studio.prodakshn.worker.plist')),
    loaded: await read(join(home, 'loaded')), calls: (await read(join(home, 'calls')) ?? '').trim().split('\n') }
}

test('the Mac service may download cloud files from the first install', async () => {
  const agent = await readFile(new URL('../apps/worker/launch-agent.mjs', import.meta.url), 'utf8')
  assert.match(agent, /<key>MaterializeDatalessFiles<\/key><true\/>/)
})

test('an installed service gets the permission once', options, async t => {
  for (const plist of [before, before.replace('</dict>', '<key>MaterializeDatalessFiles</key><false/></dict>')]) {
    const first = await update(t, { plist })
    assert.equal(first.status, 0, first.stdout)
    assert.deepEqual([first.plist, first.loaded, first.left], [after, after, ['studio.prodakshn.worker.plist']])
    assert.equal(first.calls.at(-1), 'kickstart')
  }
  const again = await update(t, { plist: after })
  assert.deepEqual(again.calls, ['print', 'kickstart'])
})

test('when the new settings do not load, the previous service runs again', options, async t => {
  for (const fault of ['new', 'bootout']) {
    const result = await update(t, { fault })
    assert.equal(result.status, 1)
    assert.deepEqual([result.plist, result.loaded, result.left], [before, before, ['studio.prodakshn.worker.plist']])
    assert.match(result.stdout, /Input\/output error/)
    assert.match(result.stdout, /снова работает с прежними настройками/)
  }
})

test('settings that could not be edited leave the running service alone', options, async t => {
  const result = await update(t, { fault: 'edit' })
  assert.equal(result.status, 1)
  assert.deepEqual([result.plist, result.loaded, result.left], [before, before, ['studio.prodakshn.worker.plist']])
  assert.ok(!result.calls.includes('bootout'))
})

test('a service that is off is reported honestly and starts on the next press', options, async t => {
  const broken = await update(t, { fault: 'all' })
  assert.equal(broken.status, 1)
  assert.deepEqual([broken.plist, broken.loaded], [before, null])
  assert.match(broken.stdout, /Сборщик выключен/)
  for (const plist of [before, after]) {
    const next = await update(t, { plist, loaded: null })
    assert.equal(next.status, 0, next.stdout)
    assert.equal(next.loaded, after)
  }
  const absent = await update(t, { plist: null, loaded: null })
  assert.equal(absent.status, 0)
  assert.match(absent.stdout, /не установлен/)
})
