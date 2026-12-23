import { hex, integer, mediaPath, StudioError, uuid } from './revision.mjs'

export const sourceExtensions = ['mp4', 'mov', 'm4v', 'webm', 'mkv']
export const maxSourceSize = 100 * 1024 ** 3
export const sourceResults = ['checking', 'waiting', 'changed', 'unavailable', 'ready']

// Имена и названия, которые сборщик подсказывает расшифровке. Больше 400 символов модель всё равно не учтёт.
export const maxSpeechNames = 400
export function speechNames(value) {
  if (typeof value !== 'string') throw new StudioError(400, 'Имена и названия нужно передать текстом.')
  const names = value.split(/[,;\n]/).map(name => name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean)
  const text = [...new Set(names)].join(', ')
  if (text.length > maxSpeechNames) throw new StudioError(400, 'Имена и названия: до ' + maxSpeechNames + ' символов. Оставь самые важные.')
  return text
}

// Тот же файл, зарегистрированный с полем names, — просьба расшифровать речь заново с этой подсказкой.
export function sourceAsset(value) {
  const path = mediaPath(value?.path)
  if (!sourceExtensions.includes(path.split('.').at(-1)?.toLowerCase()) || !/\.[^/]+$/.test(path)) {
    throw new StudioError(400, 'Выбери видео MP4, MOV, M4V, WebM или MKV.')
  }
  return {
    id: uuid(value.id),
    path,
    sha256: hex(value.sha256, 64, 'SHA-256 исходника'),
    size: integer(value.size, 'размер исходника', 1, maxSourceSize),
    ...(value.names === undefined ? {} : { names: speechNames(value.names) })
  }
}

export function sourceOf(draft) {
  return draft?.assets?.find(asset => asset.id === draft.sourceAssetId)
}
