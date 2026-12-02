import { findPreset } from './presets.mjs'

export class StudioError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function invalid(field) {
  throw new StudioError(400, 'Проверь поле ' + field + '.')
}

export function uuid(value, field = 'идентификатор') {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) invalid(field)
  return value.toLowerCase()
}

export function hex(value, length, field) {
  if (typeof value !== 'string' || value.length !== length || !/^[0-9a-f]+$/i.test(value)) invalid(field)
  return value.toLowerCase()
}

export function label(value, field, max = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value)) invalid(field)
  return value.trim()
}

function object(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(field)
  return value
}

function array(value, field, max, min = 0) {
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid(field)
  return value
}

export function integer(value, field, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid(field)
  return value
}

export function mediaPath(value) {
  const path = label(value, 'путь медиа', 480)
  for (const part of path.split('/')) {
    if (!part || part === '.' || part === '..' || /[\\:<>|"?*\u0000-\u001f]/.test(part) ||
        /[ .]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)) invalid('путь медиа')
  }
  return path
}

function timed(value, field) {
  const event = object(value, field)
  const startMs = integer(event.startMs, field, 0, 1200000)
  const endMs = integer(event.endMs, field, startMs + 1, 1200000)
  const anchor = event.anchor ?? 'timeline'
  if (!['source', 'timeline'].includes(anchor)) invalid(field + ' anchor')
  return { startMs, endMs, anchor, text: label(event.text, field, 200) }
}

export function timelineDurationMs(segments) {
  return Math.round(segments.reduce((sum, { start, end }) => sum + end - start, 0) * 1000)
}

export function revision(value) {
  const data = object(value, 'монтажная карта')
  const fields = ['schemaVersion', 'projectId', 'parentRevisionId', 'engineReleaseId', 'compositionId',
    'sourceAssetId', 'transcriptAssetId', 'assets', 'cut', 'captions', 'inserts', 'audioCues']
  if (data.schemaVersion !== 1 || Object.keys(data).some(key => !fields.includes(key))) invalid('схема версии')
  if (!['studio-demo', 'studio-vox'].includes(data.compositionId)) invalid('композиция')
  const assets = array(data.assets, 'медиа', 100, 1).map(item => {
    const asset = object(item, 'медиа')
    return {
      id: uuid(asset.id), path: mediaPath(asset.path), sha256: hex(asset.sha256, 64, 'SHA-256'),
      size: integer(asset.size, 'размер медиа', 1, 100 * 1024 ** 3)
    }
  })
  const assetIds = new Set(assets.map(asset => asset.id))
  if (assetIds.size !== assets.length) invalid('повтор медиа')
  const resolveAsset = id => {
    const parsed = uuid(id)
    if (!assetIds.has(parsed)) invalid('ссылка на медиа')
    return parsed
  }
  const cut = object(data.cut, 'нарезка')
  const segments = array(cut.segments, 'отрезки', 150, 1).map(value => {
    const { start, end, note } = object(value, 'отрезок')
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > 86400) invalid('границы отрезка')
    return { start, end, ...(note ? { note: label(note, 'заметка к склейке', 160) } : {}) }
  })
  if (segments.reduce((sum, { start, end }) => sum + end - start, 0) > 1200) invalid('длительность монтажа')
  const replacements = Object.entries(object(cut.replacements ?? {}, 'словарь'))
  if (replacements.length > 150) invalid('словарь')
  const durationMs = timelineDurationMs(segments)
  const checkTimeline = (item, field) => {
    if (item.anchor === 'timeline' && item.endMs > durationMs + 100) invalid(field + ' за пределами монтажа')
    return item
  }
  return {
    schemaVersion: 1,
    projectId: uuid(data.projectId), parentRevisionId: data.parentRevisionId == null ? null : uuid(data.parentRevisionId),
    engineReleaseId: hex(data.engineReleaseId, 40, 'версия движка'), compositionId: data.compositionId,
    sourceAssetId: resolveAsset(data.sourceAssetId),
    transcriptAssetId: data.transcriptAssetId == null ? null : resolveAsset(data.transcriptAssetId),
    assets,
    cut: {
      segments, words_per_caption: integer(cut.words_per_caption ?? 3, 'слов в титре', 1, 12),
      replacements: Object.fromEntries(replacements.map(([from, to]) =>
        [label(from, 'словарь', 64), label(to, 'словарь', 64)]))
    },
    captions: array(data.captions ?? [], 'субтитры', 250).map(event => checkTimeline(timed(event, 'субтитр'), 'субтитр')),
    inserts: array(data.inserts ?? [], 'вставки', 80).map(value => {
      const event = checkTimeline(timed(value, 'вставка'), 'вставка')
      const assetId = value.assetId == null ? null : resolveAsset(value.assetId)
      if (value.presetId === undefined) return { ...event, assetId }
      if (!findPreset(value.presetId) || event.anchor !== 'timeline' || event.endMs > durationMs || assetId !== null) {
        invalid('вставка с пресетом')
      }
      return { ...event, assetId, presetId: value.presetId }
    }),
    audioCues: array(data.audioCues ?? [], 'звук', 80).map(value => {
      const event = object(value, 'звук')
      const volume = event.volume ?? 0.8
      if (!Number.isFinite(volume) || volume < 0 || volume > 1) invalid('громкость')
      const startMs = integer(event.startMs, 'начало звука', 0, 1200000)
      if (startMs >= durationMs + 100) invalid('звук за пределами монтажа')
      return { assetId: resolveAsset(event.assetId), startMs, volume }
    })
  }
}
