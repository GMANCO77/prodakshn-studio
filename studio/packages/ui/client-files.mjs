import { useEffect, useReducer } from 'react'
import { ownFamily } from '../contracts/looks.mjs'
import { isClientPath } from '../contracts/client-files.mjs'

// Файлы клиента окно получает через программу: общую папку страница сама не видит. На сайте моста нет — там пусто.
const bridge = () => globalThis.studioDesktop?.clients
const loaded = new Map() // ключ → адрес data:, null — не открылся
const loading = new Map()

function load(path, size) {
  const key = path + '|' + size
  if (loaded.has(key)) return null
  if (!loading.has(key)) {
    loading.set(key, bridge().file(path, size).catch(() => null).then(url => { loaded.set(key, url); loading.delete(key) }))
  }
  return loading.get(key)
}

// Возвращает функцию «путь → адрес картинки»; пока картинка едет или её нет — null.
export function useClientFiles(paths, size = 720) {
  const [, redraw] = useReducer(count => count + 1, 0)
  useEffect(() => {
    if (!bridge()) return
    let current = true
    for (const path of paths) if (isClientPath(path)) load(path, size)?.then(() => { if (current) redraw() })
    return () => { current = false }
  }, [paths.join('\n'), size])
  return path => loaded.get(path + '|' + size) ?? null
}
// После «Добавить файлы» под тем же именем может лежать новый файл.
export const forgetClientFiles = () => loaded.clear()

const fonts = new Set()
export function useClientFonts(files) {
  useEffect(() => {
    if (!bridge()) return
    for (const file of files) {
      if (!isClientPath(file) || fonts.has(file)) continue
      fonts.add(file)
      bridge().file(file).then(url => new FontFace(ownFamily(file), 'url("' + url + '")', { weight: '100 900' }).load())
        .then(face => document.fonts.add(face)).catch(() => fonts.delete(file))
    }
  }, [files.join('\n')])
}
