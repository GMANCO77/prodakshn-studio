import { execFile } from 'node:child_process'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

// Сборщик на этом компьютере: кнопка «Запустить / Обновить сборщик» в программе для Windows и Мака.
// Программа сама ничего не собирает и не меняет в папке сборщика: она открывает тот же файл, что и двойной щелчок
// («tools/Сборщик Windows.cmd»), а он забирает утверждённый main. Работающий сборщик не обрывается: программа кладёт
// файл-просьбу, сборщик видит его между заданиями, выходит и обновляется сам (tools/windows-worker.ps1). В Windows он работает
// в фоне без окна, поэтому и остановить его можно только отсюда: та же просьба со словом stop.
// На Маке сборщик — фоновая служба macOS. Файл «tools/Обновить сборщик.command» сам просит его освободиться и ждёт.
const run = promisify(execFile)
const script = join('tools', 'windows-worker.ps1')
const systems = {
  win32: { button: join('tools', 'Сборщик Windows.cmd'), needs: [script], held: mutexHeld, node: 'node.exe' },
  darwin: { button: join('tools', 'Обновить сборщик.command'), needs: [], held: serviceRunning, node: 'node' }
}
export const restartRequest = (home = homedir()) => join(home, '.prodakshn-studio', 'restart-requested')

const exists = path => stat(path).then(() => true, () => false)
export async function isBuilderFolder(folder, platform = 'win32') {
  const { button, needs } = systems[platform]
  return typeof folder === 'string' && folder !== '' &&
    (await Promise.all([button, ...needs, '.git'].map(name => exists(join(folder, name))))).every(Boolean)
}

// Пока сборщик работает, он держит этот замок; спрашивает о нём сама Windows, поэтому ответ точный.
async function mutexHeld() {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$m = $null; [Threading.Mutex]::TryOpenExisting('Local\\ProdakshnStudioWorker', [ref]$m)"], { windowsHide: true, timeout: 15000 })
  return stdout.trim() === 'True'
}
// Служба на Маке установлена один раз командой launch-agent.mjs и живёт без окна.
async function serviceRunning() {
  const { stdout } = await run('/bin/launchctl', ['print', 'gui/' + process.getuid() + '/studio.prodakshn.worker'], { timeout: 15000 })
  return /^\s*state = running$/m.test(stdout)
}
async function folderRelease(folder, node) {
  // Программа, открытая из Finder, не знает о папках Homebrew.
  const env = node === 'node' ? { ...process.env, PATH: '/opt/homebrew/bin:/usr/local/bin:' + (process.env.PATH ?? '') } : process.env
  const { stdout } = await run(node, [join('studio', 'apps', 'worker', 'engine-release.mjs')], { cwd: folder, env, windowsHide: true, timeout: 15000 })
  return /^[0-9a-f]{40}$/.test(stdout.trim()) ? stdout.trim() : null
}

export function createLocalBuilder({ platform = process.platform, home = homedir(), savedFolder = () => undefined,
  pickFolder, rememberFolder, open, held = systems[platform]?.held, release = folderRelease }) {
  const system = systems[platform]
  const mac = platform === 'darwin'
  const request = restartRequest(home)
  async function folder() {
    for (const candidate of [savedFolder(), join(home, 'prodakshn-studio')]) if (await isBuilderFolder(candidate, platform)) return candidate
    return null
  }
  async function status() {
    if (!system) return { supported: false }
    const [place, running, wish] = await Promise.all([folder(), held().catch(() => false), readFile(request, 'utf8').catch(() => null)])
    const asked = wish !== null
    const stopping = !mac && running && wish?.trim() === 'stop'
    // На Маке служба во время обновления то выходит, то поднимается, поэтому смотрим только на просьбу.
    return { supported: true, background: mac, found: Boolean(place), running, stopping, updating: (mac || running) && asked && !stopping,
      release: place ? await release(place, system.node).catch(() => null) : null }
  }
  // false — человек передумал выбирать папку.
  async function start() {
    if (!system) throw new Error('Эта кнопка работает только в Windows и на Маке.')
    let place = await folder()
    if (!place) {
      place = await pickFolder()
      if (!place) return false
      if (!await isBuilderFolder(place, platform)) {
        throw new Error('Это не папка сборщика. Нужна папка prodakshn-studio, в которой есть «' + system.button.replace(/\.[^.]+$/, '').replaceAll('\\', '/') + '».')
      }
      await rememberFolder(place)
    }
    if (mac) return opened(place)
    if (await held()) {
      // Сборщик, запущенный до этого обновления, просьбу не прочитает: честнее сказать, что делать.
      if (!(await readFile(join(place, script), 'utf8')).includes('restart-requested')) {
        throw new Error('Этот сборщик ещё не умеет обновляться сам. Дождись конца сборки, закрой его окно и нажми «Запустить сборщик».')
      }
      await writeFile(request, new Date().toISOString())
      return true
    }
    await rm(request, { force: true })
    return opened(place)
  }
  // Сборку на середине не обрывает: сборщик закончит задание и выйдет.
  async function stop() {
    if (!system || mac) throw new Error('Остановить сборщик отсюда можно только в Windows.')
    if (!await held()) return
    const place = await folder()
    if (place && !(await readFile(join(place, script), 'utf8')).includes("-eq 'stop'")) throw new Error('Сначала обнови сборщик: этот ещё не умеет останавливаться по кнопке.')
    await writeFile(request, 'stop')
  }
  async function opened(place) {
    const failure = await open(join(place, system.button))
    if (failure) throw new Error((mac ? 'Мак не открыл сборщик: ' : 'Windows не открыла сборщик: ') + failure)
    return true
  }
  return { status, start, stop }
}
