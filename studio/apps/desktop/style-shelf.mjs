// Стили клиентов в общей папке: «Библиотека Studio/Стили/<название>.json». Папка общая, поэтому стиль виден на всех
// компьютерах студии. В файле — стиль (look), правила клиента словами, его собственная графика (sketch)
// и устройство последних роликов (reels): по ним собирается следующий.
import { mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { lookValue, looks, sketchValue } from './contracts.mjs'
import { CommandError, inside, writeAtomically } from './draft-state.mjs'

export const shelfFolder = 'Библиотека Studio/Стили'
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
const list = value => Array.isArray(value) ? value : []

// Устройство ролика: что говорили и что при этом показали. Файл общий, поэтому берём только ожидаемое и коротко.
const reelOf = reel => ({ projectId: String(reel?.projectId ?? ''), title: String(reel?.title ?? '').slice(0, 200), seconds: Number(reel?.seconds) || 0,
  scenes: list(reel?.scenes).slice(0, 40).filter(scene => typeof scene?.say === 'string' && scene.show && typeof scene.show === 'object')
    .map(({ say, show }) => ({ say: say.slice(0, 160), show })) })

function shelfStyle(value) {
  if (value?.schemaVersion !== 1) throw new Error('схема')
  return {
    look: lookValue(value.look),
    notes: list(value.notes).filter(note => typeof note === 'string' && note.trim()).map(note => note.trim().slice(0, 300)).slice(-60),
    graphics: list(value.graphics).slice(-60).map(sketch => sketchValue(sketch)).filter(sketch => sketch.name),
    reels: list(value.reels).slice(-3).map(reelOf).filter(reel => reel.scenes.length && JSON.stringify(reel).length < 20_000)
  }
}

export async function readShelf(mediaRoot) {
  if (!mediaRoot) return []
  const folder = join(mediaRoot, ...shelfFolder.split('/'))
  const names = await readdir(folder).catch(() => [])
  const styles = await Promise.all(names.filter(name => /\.json$/i.test(name) && !name.startsWith('.')).sort((a, b) => a.localeCompare(b, 'ru')).slice(0, 200).map(async name => {
    try {
      const [root, file] = await Promise.all([realpath(folder), realpath(join(folder, name))])
      if (!inside(root, file) || (await stat(file)).size > 1_000_000) return null
      return shelfStyle(JSON.parse(await readFile(file, 'utf8')))
    } catch { return null } // чужой или недописанный файл не мешает остальным
  }))
  return styles.filter(Boolean)
}

export const findOnShelf = (styles, name) => styles.find(style => same(style.look.name, name))

// Добавляет к тому, что уже сохранено: правила и графика накапливаются от ролика к ролику.
export async function saveToShelf(mediaRoot, { name, look, notes = [], graphics = [], reel = null }) {
  if (!mediaRoot) throw new CommandError('Общая папка медиа не выбрана: стиль клиента хранится в ней.')
  let clean
  try {
    clean = lookValue({ ...look, name })
  } catch (error) {
    throw new CommandError(error.message)
  }
  if (looks.some(item => same(item.title, clean.name)) || same(clean.name, 'vox') || same(clean.name, 'demo')) {
    throw new CommandError('«' + clean.name + '» — готовый стиль студии. Назови стиль по клиенту, например «Кофейня Зерно».')
  }
  const old = findOnShelf(await readShelf(mediaRoot), clean.name)
  // С картинками графика привязана к файлам одного ролика, поэтому на полку не идёт.
  const portable = graphics.filter(sketch => sketch.name && !sketch.elements.some(item => item.kind === 'image'))
  const value = { schemaVersion: 1, look: { ...clean, name: old?.look.name ?? clean.name },
    notes: [...new Set([...(old?.notes ?? []), ...notes])],
    graphics: [...(old?.graphics ?? []).filter(sketch => !portable.some(item => same(item.name, sketch.name))), ...portable],
    // Новая версия того же ролика заменяет прежнюю.
    reels: [...(old?.reels ?? []).filter(item => item.projectId !== reel?.projectId), ...(reel ? [reelOf(reel)] : [])].slice(-3) }
  shelfStyle(value)
  const folder = join(mediaRoot, ...shelfFolder.split('/'))
  await mkdir(folder, { recursive: true })
  await writeAtomically(join(folder, value.look.name + '.json'), JSON.stringify(value, null, 2) + '\n')
  return { style: value, isNew: !old, skipped: graphics.length - portable.length }
}
