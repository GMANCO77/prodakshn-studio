import { hex, integer, mediaPath, StudioError, uuid } from './revision.mjs'

export const sourceExtensions = ['mp4', 'mov', 'm4v', 'webm', 'mkv']
export const maxSourceSize = 100 * 1024 ** 3
export const sourceResults = ['checking', 'waiting', 'changed', 'unavailable', 'ready']

export function sourceAsset(value) {
  const path = mediaPath(value?.path)
  if (!sourceExtensions.includes(path.split('.').at(-1)?.toLowerCase()) || !/\.[^/]+$/.test(path)) {
    throw new StudioError(400, 'Выбери видео MP4, MOV, M4V, WebM или MKV.')
  }
  return {
    id: uuid(value.id),
    path,
    sha256: hex(value.sha256, 64, 'SHA-256 исходника'),
    size: integer(value.size, 'размер исходника', 1, maxSourceSize)
  }
}

export function sourceOf(draft) {
  return draft?.assets?.find(asset => asset.id === draft.sourceAssetId)
}
