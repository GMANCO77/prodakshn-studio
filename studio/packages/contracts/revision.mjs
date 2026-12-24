import { findPreset } from './presets.mjs'
import { findTechnique, styles } from './style-techniques.mjs'
import { StudioError } from './errors.mjs'
import { formats, lookValue } from './looks.mjs'
import { findGraphic, graphicParameters } from './graphics.mjs'
import { sketchPreset, sketchValue, sounds } from './sketch.mjs'

export { StudioError }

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

// Место быстрой вставки: «Авто» — по лицу в кадре (ищет сборщик), остальное — ручной выбор.
export const placements = ['auto', 'top', 'bottom', 'left', 'right']

export const isImagePath = path => typeof path === 'string' && /\.(png|jpe?g|webp)$/i.test(path)

function numeric(value, field, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) invalid(field)
  return value
}

export function techniqueParameters(technique, value, assets) {
  const input = object(value, 'параметры приёма')
  if (Object.keys(input).some(key => !technique.fields.some(field => field.key === key))) invalid('параметры приёма')
  const output = {}
  for (const { key, type, required, label: name } of technique.fields) {
    const item = input[key]
    if (item == null || item === '') {
      if (required) invalid(name)
      continue
    }
    if (type === 'image') {
      const id = uuid(item, name)
      if (!isImagePath(assets.get(id)?.path)) invalid(name)
      output[key] = id
    } else if (type === 'point' || type === 'anchor') {
      const [lon, lat] = array(item, name, 2, 2)
      output[key] = type === 'anchor' ? [numeric(lon, name, 0, 1), numeric(lat, name, 0, 1)] :
        [numeric(lon, name, -180, 180), numeric(lat, name, -80, 80)]
    } else if (type === 'number' || type === 'zoom') {
      output[key] = type === 'zoom' ? numeric(item, name, 5, 80) : numeric(item, name, -1e9, 1e9)
    } else if (type === 'series') {
      const values = array(item, name, 8, 2).map(v => numeric(v, name, 0, 1e9))
      if (!values.some(v => v > 0)) invalid(name)
      output[key] = values
    } else {
      output[key] = label(item, name, key === 'text' ? 200 : 80)
      if (type === 'region' && !/^[A-Z]{3}$/.test(output[key])) invalid(name)
    }
  }
  return output
}

// Музыка под речью: сама становится тише, когда говорят (tools/studio_render.py).
const isMusicPath = path => typeof path === 'string' && /\.(mp3|wav|m4a)$/i.test(path)
function mixValue(value, assets) {
  const mix = object(value, 'звук ролика')
  if (Object.keys(mix).some(key => !['voice', 'music'].includes(key))) invalid('звук ролика: есть только voice и music')
  const result = { voice: mix.voice ?? true }
  if (typeof result.voice !== 'boolean') invalid('звук ролика, voice: true или false')
  if (mix.music != null) {
    const music = object(mix.music, 'музыка')
    if (Object.keys(music).some(key => !['assetId', 'volume', 'fromMs'].includes(key))) invalid('музыка: есть только assetId, volume, fromMs')
    const id = uuid(music.assetId, 'музыка, assetId')
    if (!isMusicPath(assets.get(id)?.path)) invalid('музыка: нужен файл mp3, wav или m4a из assets')
    result.music = { assetId: id, volume: numeric(music.volume ?? 0.35, 'музыка, volume', 0, 1),
      fromMs: integer(music.fromMs ?? 0, 'музыка, fromMs', 0, 3600000) }
  }
  return result
}

export function revision(value) {
  const data = object(value, 'монтажная карта')
  const fields = ['schemaVersion', 'projectId', 'parentRevisionId', 'engineReleaseId', 'compositionId',
    'sourceAssetId', 'transcriptAssetId', 'assets', 'cut', 'captions', 'inserts', 'audioCues', 'styleId', 'look', 'format', 'crop', 'mix', 'camera']
  if (data.schemaVersion !== 1 || Object.keys(data).some(key => !fields.includes(key))) invalid('схема версии')
  if (!['studio-demo', 'studio-vox'].includes(data.compositionId)) invalid('композиция')
  if (data.styleId !== undefined && !styles.some(style => style.id === data.styleId)) invalid('стиль')
  if (data.look !== undefined && data.styleId !== undefined) invalid('стиль: оставь что-то одно, look или styleId')
  const look = data.look === undefined ? undefined : lookValue(data.look)
  if (data.format !== undefined && !Object.hasOwn(formats, data.format)) invalid('format: выбери ' + Object.keys(formats).join(', '))
  if (data.crop !== undefined && data.crop !== 'auto') numeric(data.crop, 'crop: "auto" или число 0–100', 0, 100)
  if (data.camera !== undefined && !['auto', 'still', 'fast'].includes(data.camera)) invalid('camera: auto (живая камера на лице), fast (план меняется каждые 1–2 секунды) или still')
  const assets = array(data.assets, 'медиа', 100, 1).map(item => {
    const asset = object(item, 'медиа')
    return {
      id: uuid(asset.id), path: mediaPath(asset.path), sha256: hex(asset.sha256, 64, 'SHA-256'),
      size: integer(asset.size, 'размер медиа', 1, 100 * 1024 ** 3)
    }
  })
  const assetIds = new Map(assets.map(asset => [asset.id, asset]))
  if (assetIds.size !== assets.length) invalid('повтор медиа')
  if (look?.fontFile && !assets.some(asset => asset.path === look.fontFile)) invalid('шрифт стиля: файла ' + look.fontFile + ' нет среди медиа')
  const resolveAsset = id => {
    const parsed = uuid(id)
    if (!assetIds.has(parsed)) invalid('ссылка на медиа')
    return parsed
  }
  const cut = object(data.cut, 'нарезка')
  const segments = array(cut.segments, 'отрезки', 150, 1).map(value => {
    const { start, end, note, mute } = object(value, 'отрезок')
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > 86400) invalid('границы отрезка')
    if (mute !== undefined && typeof mute !== 'boolean') invalid('отрезок, mute: true или false')
    // mute — экран графики без голоса: ни звука, ни субтитров исходника.
    return { start, end, ...(mute ? { mute } : {}), ...(note ? { note: label(note, 'заметка к склейке', 160) } : {}) }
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
    ...(data.styleId === undefined ? {} : { styleId: data.styleId }),
    ...(look ? { look } : {}),
    ...(data.format === undefined ? {} : { format: data.format }),
    ...(data.crop === undefined ? {} : { crop: data.crop }),
    ...(data.camera === undefined ? {} : { camera: data.camera }),
    ...(data.mix === undefined ? {} : { mix: mixValue(data.mix, assetIds) }),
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
      // Место быстрой вставки (верх / низ / слева / справа / авто по лицу) — только у быстрых пресетов.
      if (value.placement !== undefined && (value.presetId === undefined || !findPreset(value.presetId) ||
          !placements.includes(value.placement))) invalid('место вставки')
      if (value.presetId === undefined) return { ...event, assetId }
      const technique = findTechnique(value.presetId)
      const graphic = findGraphic(value.presetId)
      const drawn = value.presetId === sketchPreset
      if (value.sketch !== undefined && !drawn) invalid('sketch: рисунок бывает только у вставки с presetId "sketch"')
      if ((!findPreset(value.presetId) && !technique && !graphic && !drawn) || event.anchor !== 'timeline' || event.endMs > durationMs || assetId !== null) {
        invalid('вставка с пресетом')
      }
      return { ...event, assetId, presetId: value.presetId,
        ...(value.placement === undefined ? {} : { placement: value.placement }),
        ...(drawn ? { sketch: sketchValue(value.sketch, (id, field) => {
          const parsed = uuid(id, field)
          if (!isImagePath(assetIds.get(parsed)?.path)) invalid(field + ': нужен id картинки из assets')
          return parsed
        }) } : {}),
        ...(graphic ? { parameters: graphicParameters(graphic, value.parameters) } : {}),
        ...(technique ? { parameters: techniqueParameters(technique, value.parameters, assetIds) } : {}) }
    }),
    audioCues: array(data.audioCues ?? [], 'звук', 80).map(value => {
      const event = object(value, 'звук')
      const volume = event.volume ?? 0.8
      if (!Number.isFinite(volume) || volume < 0 || volume > 1) invalid('громкость')
      const startMs = integer(event.startMs, 'начало звука', 0, 1200000)
      if (startMs >= durationMs + 100) invalid('звук за пределами монтажа')
      // Звук — файл из assets или готовый эффект программы по имени.
      if (event.sound !== undefined) {
        if (!sounds.includes(event.sound) || event.assetId != null) invalid('звук, sound: выбери ' + sounds.join(', ') + ' и не указывай assetId')
        return { sound: event.sound, startMs, volume }
      }
      return { assetId: resolveAsset(event.assetId), startMs, volume }
    })
  }
}
