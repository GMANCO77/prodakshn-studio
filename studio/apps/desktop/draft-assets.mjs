import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readObject, writeObject } from './draft-state.mjs'

// Нейросеть иногда переписывает карту целиком и ошибается в символе контрольной суммы или id. Сборщик такую версию
// не соберёт, поэтому программа помнит файлы, которые добавила сама, и возвращает их данные на место.
const file = 'assets.json'
const folder = directory => join(directory, '.studio')
const same = (a, b) => ['id', 'path', 'sha256', 'size'].every(key => a?.[key] === b?.[key])
const known = directory => readObject(folder(directory), file, true).catch(() => null)

export async function rememberAssets(directory, assets) {
  const saved = await known(directory)
  const list = Array.isArray(saved) ? saved : []
  const fresh = (Array.isArray(assets) ? assets : []).filter(asset => asset?.id && !list.some(item => item.id === asset.id))
  if (saved && !fresh.length) return
  await mkdir(folder(directory), { recursive: true })
  await writeObject(folder(directory), file, [...list, ...fresh])
}

// Карта с исправленными файлами или та же самая карта, если чинить нечего.
export async function restoreAssets(directory, card) {
  if (!Array.isArray(card?.assets)) return card
  const saved = await known(directory)
  if (!Array.isArray(saved)) {
    await rememberAssets(directory, card.assets)
    return card
  }
  let changed = false
  const assets = card.assets.map(asset => {
    const original = saved.find(item => item.id === asset?.id) ??
      saved.find(item => item.path === asset?.path && !card.assets.some(other => other?.id === item.id))
    if (!original || same(original, asset)) return asset
    changed = true
    return original
  })
  return changed ? { ...card, assets } : card
}
