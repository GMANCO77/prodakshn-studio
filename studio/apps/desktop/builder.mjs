import { execFile } from 'node:child_process'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

// Сборщик на этом компьютере: кнопка «Запустить / Обновить сборщик» в программе для Windows.
// Программа сама ничего не собирает и не меняет в папке сборщика: она открывает тот же файл, что и двойной щелчок
// («tools/Сборщик Windows.cmd»), а он забирает утверждённый main. Работающий сборщик не обрывается: программа кладёт
// файл-просьбу, сборщик видит его между заданиями, выходит, и его окно обновляется само (tools/windows-worker.ps1).
const run = promisify(execFile)
const button = join('tools', 'Сборщик Windows.cmd')
const script = join('tools', 'windows-worker.ps1')
export const restartRequest = (home = homedir()) => join(home, '.prodakshn-studio', 'restart-requested')

const exists = path => stat(path).then(() => true, () => false)
export async function isBuilderFolder(folder) {
  return typeof folder === 'string' && folder !== '' &&
    (await Promise.all([button, script, '.git'].map(name => exists(join(folder, name))))).every(Boolean)
}

// Пока окно сборщика работает, оно держит этот замок; спрашивает о нём сама Windows, поэтому ответ точный.
async function mutexHeld() {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$m = $null; [Threading.Mutex]::TryOpenExisting('Local\\ProdakshnStudioWorker', [ref]$m)"], { windowsHide: true, timeout: 15000 })
  return stdout.trim() === 'True'
}
async function folderRelease(folder) {
  const { stdout } = await run('node.exe', [join('studio', 'apps', 'worker', 'engine-release.mjs')], { cwd: folder, windowsHide: true, timeout: 15000 })
  return /^[0-9a-f]{40}$/.test(stdout.trim()) ? stdout.trim() : null
}

export function createLocalBuilder({ platform = process.platform, home = homedir(), savedFolder = () => undefined,
  pickFolder, rememberFolder, open, held = mutexHeld, release = folderRelease }) {
  const request = restartRequest(home)
  async function folder() {
    for (const candidate of [savedFolder(), join(home, 'prodakshn-studio')]) if (await isBuilderFolder(candidate)) return candidate
    return null
  }
  async function status() {
    if (platform !== 'win32') return { supported: false }
    const [place, running, asked] = await Promise.all([folder(), held().catch(() => false), exists(request)])
    return { supported: true, found: Boolean(place), running, updating: running && asked,
      release: place ? await release(place).catch(() => null) : null }
  }
  // false — человек передумал выбирать папку.
  async function start() {
    if (platform !== 'win32') throw new Error('Эта кнопка работает только в Windows. На Маке нажми «Обновить сборщик».')
    let place = await folder()
    if (!place) {
      place = await pickFolder()
      if (!place) return false
      if (!await isBuilderFolder(place)) throw new Error('Это не папка сборщика. Нужна папка prodakshn-studio, в которой есть «tools/Сборщик Windows».')
      await rememberFolder(place)
    }
    if (await held()) {
      // Сборщик, запущенный до этого обновления, просьбу не прочитает: честнее сказать, что делать.
      if (!(await readFile(join(place, script), 'utf8')).includes('restart-requested')) {
        throw new Error('Этот сборщик ещё не умеет обновляться сам. Дождись конца сборки, закрой его окно и нажми «Запустить сборщик».')
      }
      await writeFile(request, new Date().toISOString())
      return true
    }
    await rm(request, { force: true })
    const failure = await open(join(place, button))
    if (failure) throw new Error('Windows не открыла сборщик: ' + failure)
    return true
  }
  return { status, start }
}
