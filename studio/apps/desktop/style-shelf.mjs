// Стили клиентов в общей папке: «Библиотека Studio/Стили/<название>.json». Папка общая, поэтому стиль виден на всех
// компьютерах студии. В файле — стиль (look), правила клиента словами, его собственная графика (sketch)
// и устройство последних роликов (reels): по ним собирается следующий.
import { randomUUID } from 'node:crypto'
import { access, mkdir, readdir, readFile, realpath, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isClientPath, lookValue, looks, sketchValue } from './contracts.mjs'
import { CommandError, inside, writeAtomically } from './draft-state.mjs'
import { fileKind } from './clients.mjs'

export const shelfFolder = 'Библиотека Studio/Стили'
// Убранный стиль не стирается, а переезжает сюда: его можно вернуть.
export const removedFolder = 'Убранные'
const folderOf = mediaRoot => join(mediaRoot, ...shelfFolder.split('/'))
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
const list = value => Array.isArray(value) ? value : []

// Устройство ролика: что говорили и что при этом показали. Файл общий, поэтому берём только ожидаемое и коротко.
const reelOf = reel => ({ projectId: String(reel?.projectId ?? ''), title: String(reel?.title ?? '').slice(0, 200), seconds: Number(reel?.seconds) || 0,
  scenes: list(reel?.scenes).slice(0, 40).filter(scene => typeof scene?.say === 'string' && scene.show && typeof scene.show === 'object')
    .map(({ say, show }) => ({ say: say.slice(0, 160), show })) })

// Картинка в сохранённом рисунке — путь к файлу клиента: у каждого ролика свои id, а путь общий.
const clientImage = path => {
  if (!isClientPath(path) || fileKind(path) !== 'image') throw new CommandError('Картинка рисунка должна лежать в папке клиента.')
  return path
}
// Чей стиль. У прежних стилей клиента звали так же, как стиль.
export const clientOf = style => style.client ?? style.look.name

function shelfStyle(value) {
  if (value?.schemaVersion !== 1) throw new Error('схема')
  return {
    look: lookValue(value.look),
    ...(typeof value.client === 'string' && value.client.trim() ? { client: value.client.trim().slice(0, 60) } : {}),
    // Прежние названия: ролики, собранные до переименования, помнят стиль под старым именем.
    was: list(value.was).filter(name => typeof name === 'string' && name.trim()).slice(-20),
    notes: list(value.notes).filter(note => typeof note === 'string' && note.trim()).map(note => note.trim().slice(0, 300)).slice(-60),
    graphics: list(value.graphics).slice(-60).map(sketch => sketchValue(sketch, clientImage)).filter(sketch => sketch.name),
    reels: list(value.reels).slice(-3).map(reelOf).filter(reel => reel.scenes.length && JSON.stringify(reel).length < 20_000)
  }
}

async function shelfFiles(mediaRoot) {
  if (!mediaRoot) return []
  const folder = folderOf(mediaRoot)
  const names = await readdir(folder).catch(() => [])
  const styles = await Promise.all(names.filter(name => /\.json$/i.test(name) && !name.startsWith('.')).sort((a, b) => a.localeCompare(b, 'ru')).slice(0, 200).map(async name => {
    try {
      const [root, file] = await Promise.all([realpath(folder), realpath(join(folder, name))])
      if (!inside(root, file) || (await stat(file)).size > 1_000_000) return null
      return { file: name, style: shelfStyle(JSON.parse(await readFile(file, 'utf8'))) }
    } catch { return null } // чужой или недописанный файл не мешает остальным
  }))
  return styles.filter(Boolean)
}
export const readShelf = async mediaRoot => (await shelfFiles(mediaRoot)).map(({ style }) => style)

export const findOnShelf = (styles, name) => styles.find(style => same(style.look.name, name)) ?? styles.find(style => style.was.some(old => same(old, name)))
const fileOf = async (mediaRoot, name) => {
  const files = await shelfFiles(mediaRoot)
  const style = findOnShelf(files.map(item => item.style), name)
  return files.find(item => item.style === style)
}

function cleanLook(look, name) {
  let clean
  try {
    clean = lookValue({ ...look, name })
  } catch (error) {
    throw new CommandError(error.message)
  }
  if (looks.some(item => same(item.title, clean.name)) || same(clean.name, 'vox') || same(clean.name, 'demo')) {
    throw new CommandError('«' + clean.name + '» — готовый стиль студии. Назови стиль по клиенту, например «Кофейня Зерно».')
  }
  return clean
}
// С картинками не из папки клиента графика привязана к файлам одного ролика, поэтому на полку не идёт.
const portableOf = graphics => graphics.filter(sketch => sketch.name && sketch.elements.every(item => item.kind !== 'image' || isClientPath(item.asset)))
const withGraphics = (old, added) => [...old.filter(sketch => !added.some(item => same(item.name, sketch.name))), ...added]

// Добавляет к тому, что уже сохранено: правила и графика накапливаются от ролика к ролику.
export async function saveToShelf(mediaRoot, { name, look, client, notes = [], graphics = [], reel = null }) {
  if (!mediaRoot) throw new CommandError('Общая папка медиа не выбрана: стиль клиента хранится в ней.')
  const clean = cleanLook(look, name)
  const found = await fileOf(mediaRoot, clean.name)
  const old = found?.style
  const portable = portableOf(graphics)
  const value = { schemaVersion: 1, look: { ...clean, name: old?.look.name ?? clean.name }, was: old?.was ?? [],
    ...(client ?? old?.client ? { client: client ?? old.client } : {}),
    notes: [...new Set([...(old?.notes ?? []), ...notes])],
    graphics: withGraphics(old?.graphics ?? [], portable),
    // Новая версия того же ролика заменяет прежнюю.
    reels: [...(old?.reels ?? []).filter(item => item.projectId !== reel?.projectId), ...(reel ? [reelOf(reel)] : [])].slice(-3) }
  shelfStyle(value)
  const folder = folderOf(mediaRoot)
  await mkdir(folder, { recursive: true })
  await writeAtomically(join(folder, found?.file ?? value.look.name + '.json'), JSON.stringify(value, null, 2) + '\n')
  return { style: value, isNew: !old, skipped: graphics.length - portable.length }
}

// Правка руками с экрана «Стили и приёмы». name — какой стиль правят, без него — новый. Правила приходят парой «было — стало»:
// пока редактор открыт, нейросеть могла дописать своё, и оно не должно пропасть.
export async function editOnShelf(mediaRoot, { name, look, client, notesBefore = [], notes = [], dropGraphics = [], graphics = [] }) {
  if (!mediaRoot) throw new CommandError('Общая папка медиа не выбрана: стиль клиента хранится в ней.')
  const clean = cleanLook(look, look?.name)
  const found = name ? await fileOf(mediaRoot, name) : null
  if (name && !found) throw new CommandError('Стиля «' + name + '» в общей папке уже нет: его убрали или переименовали. Сохрани как новый.')
  const old = found?.style
  const taken = (await shelfFiles(mediaRoot)).some(item => item.file !== found?.file && same(item.style.look.name, clean.name))
  if (taken) throw new CommandError('Стиль «' + clean.name + '» уже есть. Возьми другое название или настрой тот.')
  const written = notes.map(note => String(note).trim()).filter(Boolean)
  if (written.some(note => note.length > 300)) throw new CommandError('Правило длиннее 300 знаков. Раздели его на два.')
  const all = [...new Set([...written, ...(old?.notes ?? []).filter(note => !notesBefore.includes(note))])]
  if (all.length > 60) throw new CommandError('Правил больше 60. Убери лишние.')
  const portable = portableOf(graphics)
  const renamed = old && !same(old.look.name, clean.name)
  // Стиль без пометки принадлежит клиенту со своим именем. Переименовали — хозяин остаётся прежним.
  const owner = client ?? old?.client ?? (renamed ? old.look.name : null)
  const value = { schemaVersion: 1, look: clean, ...(owner && !same(owner, clean.name) ? { client: owner } : {}),
    was: [...(old?.was ?? []), ...(renamed ? [old.look.name] : [])].filter(item => !same(item, clean.name)),
    notes: all, graphics: withGraphics((old?.graphics ?? []).filter(sketch => !dropGraphics.includes(sketch.name)), portable), reels: old?.reels ?? [] }
  shelfStyle(value)
  const folder = folderOf(mediaRoot)
  const [from, to] = [found?.file ?? clean.name + '.json', clean.name + '.json']
  await mkdir(folder, { recursive: true })
  // Под таким именем может лежать файл, который программа не смогла прочитать. Его не затираем.
  if (!same(from, to) || !found) await free(join(folder, to), clean.name)
  await writeAtomically(join(folder, from), JSON.stringify(value, null, 2) + '\n')
  if (from !== to) await rename(join(folder, from), join(folder, to))
  return { style: value, isNew: !old, skipped: graphics.length - portable.length }
}
async function free(file, name) {
  if (await access(file).then(() => true, () => false)) throw new CommandError('Файл «' + name + '.json» в общей папке уже есть. Возьми другое название.')
}

export async function removeFromShelf(mediaRoot, name) {
  const found = await fileOf(mediaRoot, name)
  if (!found) throw new CommandError('Стиля «' + name + '» в общей папке уже нет.')
  const removed = join(folderOf(mediaRoot), removedFolder)
  const ticket = found.style.look.name + ' ' + randomUUID().slice(0, 8) + '.json'
  await mkdir(removed, { recursive: true })
  await rename(join(folderOf(mediaRoot), found.file), join(removed, ticket))
  return { name: found.style.look.name, ticket }
}

export async function returnToShelf(mediaRoot, ticket) {
  if (!mediaRoot || !/^[^\\/:*?"<>|\u0000-\u001f]{1,60} [0-9a-f]{8}\.json$/.test(ticket)) throw new CommandError('Такого убранного стиля нет.')
  const file = join(folderOf(mediaRoot), removedFolder, ticket)
  const style = shelfStyle(JSON.parse(await readFile(file, 'utf8').catch(() => { throw new CommandError('Такого убранного стиля нет.') })))
  const { name } = style.look
  if ((await readShelf(mediaRoot)).some(item => same(item.look.name, name))) throw new CommandError('Стиль «' + name + '» уже есть.')
  await free(join(folderOf(mediaRoot), name + '.json'), name)
  await rename(file, join(folderOf(mediaRoot), name + '.json'))
  return { name }
}
