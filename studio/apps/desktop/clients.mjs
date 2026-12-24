// Клиенты: папка «Библиотека Studio/Клиенты/<имя>» в общей папке медиа. Внутри — «Правила.md» и файлы по подпапкам:
// логотип, шрифты, картинки, звуки, музыка, готовые ролики. Папка общая, поэтому клиента видно на всех компьютерах студии.
// Стиль клиента лежит отдельно, на полке стилей (style-shelf.mjs), и помнит, чей он.
import { constants } from 'node:fs'
import { access, copyFile, mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, join, parse, relative, sep } from 'node:path'
import { clientsFolder, isClientPath } from './contracts.mjs'
import { CommandError, inside, writeAtomically } from './draft-state.mjs'

const rulesFile = 'Правила.md'
const maxRules = 200_000
const maxFiles = 2000
const badName = /[\u0000-\u001f\\/:*?"<>|]/
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
const folderOf = mediaRoot => join(mediaRoot, ...clientsFolder.split('/'))

const kinds = { image: ['png', 'jpg', 'jpeg', 'webp'], font: ['ttf', 'otf', 'woff2'], sound: ['mp3', 'wav', 'm4a'], video: ['mp4', 'mov', 'm4v', 'webm'] }
export const fileKind = path => Object.keys(kinds).find(kind => kinds[kind].includes(extname(path).slice(1).toLowerCase())) ?? 'other'
// Куда программа кладёт добавленный файл, если подпапку не выбрали.
const home = { image: 'Картинки', font: 'Шрифты', sound: 'Звуки', video: 'Готовые ролики' }
const order = ['Логотип', 'Шрифты', 'Картинки', 'Готовые ролики', 'Музыка', 'Звуки']
const rank = title => order.includes(title) ? order.indexOf(title) : order.length

function cleanName(name) {
  const value = String(name ?? '').trim()
  if (!value || value.length > 60 || badName.test(value) || value.startsWith('.') || value.endsWith('.')) {
    throw new CommandError('Имя клиента: до 60 символов, без знаков \\ / : * ? " < > |.')
  }
  return value
}
async function clientFolder(mediaRoot, name) {
  if (!mediaRoot) throw new CommandError('Общая папка медиа не выбрана: клиенты хранятся в ней.')
  const value = cleanName(name)
  const found = (await readdir(folderOf(mediaRoot), { withFileTypes: true }).catch(() => [])).find(entry => entry.isDirectory() && same(entry.name, value))
  return { name: found?.name ?? value, path: join(folderOf(mediaRoot), found?.name ?? value), exists: Boolean(found) }
}

async function filesIn(mediaRoot, folder) {
  const groups = new Map()
  let count = 0
  async function walk(directory, title, depth) {
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
    // Сначала файлы самой папки, потом вложенные: главный логотип лежит сверху.
    for (const entry of entries.sort((a, b) => a.isDirectory() - b.isDirectory() || a.name.localeCompare(b.name, 'ru'))) {
      if (entry.name.startsWith('.') || entry.name === 'desktop.ini' || count >= maxFiles) continue
      const full = join(directory, entry.name)
      if (entry.isDirectory()) { if (depth < 4) await walk(full, title ?? entry.name, depth + 1); continue }
      if (!entry.isFile() || (depth === 0 && same(entry.name, rulesFile))) continue
      const info = await stat(full).catch(() => null)
      if (!info) continue
      count++
      const group = title ?? 'Без папки'
      if (!groups.has(group)) groups.set(group, [])
      const inner = relative(title ? join(folder, title) : folder, directory).split(sep).filter(Boolean).join('/')
      groups.get(group).push({ path: relative(mediaRoot, full).split(sep).join('/'), name: parse(entry.name).name, folder: inner, kind: fileKind(entry.name), size: info.size })
    }
  }
  await walk(folder, null, 0)
  return [...groups].map(([title, files]) => ({ title, files })).sort((a, b) => rank(a.title) - rank(b.title) || a.title.localeCompare(b.title, 'ru'))
}

async function rulesOf(folder) {
  const file = join(folder, rulesFile)
  const info = await stat(file).catch(() => null)
  return info?.isFile() && info.size <= maxRules ? readFile(file, 'utf8').catch(() => '') : ''
}

export async function readClient(mediaRoot, name) {
  const { name: title, path, exists } = await clientFolder(mediaRoot, name)
  return exists ? { name: title, rules: await rulesOf(path), groups: await filesIn(mediaRoot, path) } : null
}
export async function readClients(mediaRoot) {
  if (!mediaRoot) return []
  const names = (await readdir(folderOf(mediaRoot), { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
  return Promise.all(names.slice(0, 200).map(entry => entry.name).sort((a, b) => a.localeCompare(b, 'ru')).map(name => readClient(mediaRoot, name)))
}

export async function createClient(mediaRoot, name) {
  const { name: title, path, exists } = await clientFolder(mediaRoot, name)
  if (exists) throw new CommandError('Клиент «' + title + '» уже есть.')
  for (const part of order) await mkdir(join(path, part), { recursive: true })
  return { name: title }
}

// Правила правят и в программе, и в Obsidian. Файл изменился, пока окно открыто, — чужое не затираем.
export async function saveRules(mediaRoot, name, { before = '', text = '' }) {
  const { path } = await clientFolder(mediaRoot, name)
  if (Buffer.byteLength(text) > maxRules) throw new CommandError('Правила длиннее 200 КБ. Раздели их или сократи.')
  const now = await rulesOf(path)
  if (now.replaceAll('\r\n', '\n') !== before.replaceAll('\r\n', '\n')) throw new CommandError('Правила уже поменяли в другом месте. Скопируй свой текст, закрой правку и открой клиента заново.')
  await mkdir(path, { recursive: true })
  await writeAtomically(join(path, rulesFile), text)
}

// Копирует файлы к клиенту. Такое имя занято другим файлом — новый получает номер, прежний не трогаем.
export async function addClientFiles(mediaRoot, name, sources, group) {
  const { path } = await clientFolder(mediaRoot, name)
  if (group !== undefined && (badName.test(group) || group.startsWith('.'))) throw new CommandError('Такой папки у клиента нет.')
  let added = 0
  for (const source of sources) {
    if (same(extname(source), '.md') && !await rulesOf(path)) {
      const text = await readFile(source, 'utf8')
      await saveRules(mediaRoot, name, { text })
      added++
      continue
    }
    const info = await stat(source)
    const folder = join(path, group ?? home[fileKind(source)] ?? 'Другое')
    await mkdir(folder, { recursive: true })
    const { name: title, ext } = parse(basename(source))
    for (let copy = 1; ; copy++) {
      const target = join(folder, title + (copy > 1 ? ' ' + copy : '') + ext)
      const taken = await stat(target).catch(() => null)
      if (taken?.size === info.size) break // уже лежит
      if (taken) continue
      await copyFile(source, target, constants.COPYFILE_EXCL)
      added++
      break
    }
  }
  return { added }
}

export async function openableFolder(mediaRoot, name) {
  const { path, exists } = await clientFolder(mediaRoot, name)
  if (!exists) await mkdir(path, { recursive: true })
  return path
}

// Файл клиента для показа в окне: только из папки «Клиенты», ссылкой наружу не выйти.
export async function clientFile(mediaRoot, path) {
  if (!mediaRoot || !isClientPath(path)) throw new CommandError('Файл не из папки клиента.')
  const [root, file] = await Promise.all([realpath(folderOf(mediaRoot)), realpath(join(mediaRoot, ...path.split('/')))]).catch(() => { throw new CommandError('Файла больше нет: ' + path + '.') })
  if (!inside(root, file)) throw new CommandError('Файл не из папки клиента.')
  await access(file)
  return file
}
