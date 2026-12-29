// Финал через папку Google Диска, без ключей: Google Диск на компьютере сам отправляет файл и сообщает его номер.
// Номер лежит рядом с файлом: на Windows в потоке user.drive.id, на Mac в расширенном атрибуте.
// Пока файл не отправлен, номер начинается с «local-».
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

export const finalsFolder = 'Финалы'
const sent = id => /^(?!local)[a-zA-Z0-9_-]{10,150}$/.test(id ?? '')
const megabyte = 1024 ** 2

const xattr = path => promisify(execFile)('/usr/bin/xattr', ['-p', 'com.google.drivefs.item-id#S', path], { timeout: 5000 })

export async function readDriveId(path, platform = process.platform, readAttribute = xattr) {
  if (platform === 'darwin') return readAttribute(path).then(({ stdout }) => stdout.trim() || null, () => null)
  if (platform !== 'win32') return null
  return readFile(path + ':user.drive.id', 'utf8').then(text => text.trim() || null, () => null)
}

// Общая папка лежит на запущенном Google Диске — сборщик может отдать финал.
export const folderReady = async (media, driveId = readDriveId) => sent(await driveId(media))

// «Рилс: осень?» → «Рилс осень». Дата — по часам этого компьютера.
export function finalName(title, now = new Date()) {
  const two = value => String(value).padStart(2, '0')
  const clean = String(title ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '')
  return (clean || 'Ролик') + ' — ' + now.getFullYear() + '-' + two(now.getMonth() + 1) + '-' + two(now.getDate()) + ' ' + two(now.getHours()) + '-' + two(now.getMinutes())
}

async function copyNew(file, folder, name, signal) {
  for (let number = 1; number < 100; number++) {
    const path = join(folder, name + (number > 1 ? ' (' + number + ')' : '') + '.mp4')
    let created = false
    try {
      const output = createWriteStream(path, { flags: 'wx' })
      output.once('open', () => { created = true })
      await pipeline(createReadStream(file), output, { signal })
      return path
    } catch (error) {
      if (error.code === 'EEXIST' && !created) continue // чужой файл не трогаем
      if (created) await rm(path, { force: true }).catch(() => {})
      throw error
    }
  }
  throw new Error('В папке «' + finalsFolder + '» слишком много файлов с одним именем.')
}

async function digest(path, signal) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash, { signal })
  return hash.digest('hex')
}

export async function saveToDriveFolder({ media, title, file, size, signal, wait, driveId = readDriveId, limitMs = 30 * 60_000, now, clock = () => performance.now() }) {
  const folder = join(media, finalsFolder)
  const { bavail, bsize } = await statfs(media)
  if (bavail * bsize < size + 20 * megabyte) throw new Error('На Google Диске не хватает места для финала: нужно ' + Math.ceil(size / megabyte) + ' МБ.')
  await mkdir(folder, { recursive: true })
  const path = await copyNew(file, folder, finalName(title, now), signal)
  if (await digest(path, signal) !== await digest(file, signal)) {
    await rm(path, { force: true }).catch(() => {})
    throw new Error('Финал записался на Google Диск с ошибкой. Запусти сборку ещё раз.')
  }
  // Считаем настоящее время: номер тоже может читаться по несколько секунд.
  const deadline = clock() + limitMs
  for (;;) {
    const id = await driveId(path)
    if (sent(id)) return id
    // Файл остаётся: он целый и уже лежит у человека в папке.
    if (clock() >= deadline) throw new Error('Финал лежит в папке «' + finalsFolder + '», но Google Диск его ещё не отправил. Проверь интернет и Google Диск.')
    await wait(2000, undefined, { signal })
  }
}
