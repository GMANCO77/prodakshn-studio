import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
import { catalogText, explainRevision, mediaPath, StudioError, techniqueText, withCurrentEngine } from './contracts.mjs'
import { describeDraftDurations, durationFile, sourceTimingFile, targetFromSeconds } from './duration.mjs'

// Команды, которыми Claude Code работает с проектом через открытую студию.
export class NotSignedIn extends Error {
  constructor() { super('Открой Продакшн Студио и войди, затем повтори команду.') }
}
export class CommandError extends Error {}

export function inside(root, item) {
  const path = relative(root, item)
  return path.length > 0 && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}
export async function writeAtomically(file, text) {
  const temporary = join(dirname(file), '.' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, text, { flag: 'wx', encoding: 'utf8' })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}
export async function readObject(directory, name, optional = false) {
  try {
    const root = await realpath(directory)
    const file = await realpath(join(root, name))
    if (!inside(root, file) || (await stat(file)).size > 256000) throw new Error('Монтажная карта недоступна или слишком велика.')
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null
    throw error
  }
}
export async function writeObject(directory, name, value) {
  const root = await realpath(directory)
  const requested = join(root, name)
  const parent = await realpath(dirname(requested))
  const path = join(parent, basename(requested))
  const current = await realpath(path).catch(error => {
    if (error.code === 'ENOENT') return path
    throw error
  })
  if (!inside(root, path) || !inside(root, current)) throw new Error('Рабочий файл выходит за пределы проекта.')
  const text = JSON.stringify(value, null, 2) + '\n'
  if (Buffer.byteLength(text) > 256000) throw new Error('Монтажная карта слишком велика.')
  await writeAtomically(path, text)
}

const kinds = {
  изображение: { extensions: ['png', 'jpg', 'jpeg', 'webp'], max: 50 * 1024 ** 2 },
  видео: { extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv'], max: 100 * 1024 ** 3 },
  звук: { extensions: ['mp3', 'wav', 'm4a'], max: 200 * 1024 ** 2 }
}
const kindOf = path => Object.keys(kinds).find(kind => kinds[kind].extensions.includes(extname(path).slice(1).toLowerCase())) ?? 'другое'
const megabytes = size => (size / 1024 ** 2).toFixed(1).replace('.', ',')
const names = 'catalog, technique, brief, transcript, files, add-file, duration, check, build'
// Claude Code часто запускает команды параллельно. Команды одного черновика идут по очереди,
// иначе два add-file прочитают карту одновременно и один файл потеряется.
const queues = new Map()
export function withDraftLock(key, task) {
  const previous = queues.get(key) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(task)
  const tail = next.catch(() => {})
  queues.set(key, tail)
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key) })
  return next
}

export function createCommands({ draftDir, mediaRoot, projectId, api }) {
  async function draft() {
    try {
      const value = await readObject(draftDir, 'studio-revision.json', true)
      if (!value) throw new CommandError('Черновика нет: добавь исходник в Studio.')
      return value
    } catch (error) {
      if (error instanceof CommandError) throw error
      throw new CommandError('Карта не читается: ' + error.message.replace(/\.$/, '') + '.')
    }
  }
  async function call(path, init) {
    try {
      return await api(path, init)
    } catch (error) {
      if (error instanceof NotSignedIn || error instanceof CommandError) throw error
      throw new CommandError(error?.message || 'Студия не ответила.')
    }
  }
  async function media() {
    if (!mediaRoot) throw new CommandError('Общая папка медиа не выбрана. Добавь исходник в Studio, чтобы выбрать её.')
    return realpath(mediaRoot).catch(() => { throw new CommandError('Общая папка медиа недоступна. Проверь Google Drive.') })
  }
  // Путь относительно общей папки: те же правила, что у путей в монтажной карте, и без выхода наружу.
  async function resolveMedia(input, { folder = false } = {}) {
    const root = await media()
    if (folder && !input) return { root, path: root, relativePath: '' }
    let relativePath
    try {
      relativePath = mediaPath(input.replace(/\/+$/, ''))
    } catch (error) {
      if (error instanceof StudioError) throw new CommandError('Путь должен быть внутри общей папки, например Клиенты/анна/фото.jpg.')
      throw error
    }
    const path = await realpath(join(root, ...relativePath.split('/'))).catch(() => {
      throw new CommandError('Файл не найден в общей папке: ' + relativePath + '.')
    })
    if (!inside(root, path)) throw new CommandError('Путь выходит за пределы общей папки.')
    return { root, path, relativePath }
  }

  async function addFile(args) {
    const input = args.join(' ').trim()
    const { root, path } = await resolveMedia(input)
    const info = await stat(path)
    const kind = kindOf(path)
    if (!info.isFile() || !kinds[kind]) throw new CommandError('Подходят изображения png/jpg/webp, видео mp4/mov/m4v/webm/mkv и звук mp3/wav/m4a.')
    if (!info.size || info.size > kinds[kind].max) throw new CommandError('Файл пустой или слишком большой: ' + kind + ' — до ' + megabytes(kinds[kind].max) + ' МБ.')
    const hash = createHash('sha256')
    for await (const buffer of createReadStream(path)) hash.update(buffer)
    const asset = { id: randomUUID(), path: relative(root, path).split(sep).join('/'), sha256: hash.digest('hex'), size: info.size }
    const card = await draft()
    const assets = Array.isArray(card.assets) ? card.assets : []
    const existing = assets.find(item => item?.path === asset.path && item?.sha256 === asset.sha256)
    if (existing) return 'Добавлено: ' + existing.id + ' · ' + existing.path
    await writeObject(draftDir, 'studio-revision.json', { ...card, assets: [...assets, asset] })
    return 'Добавлено: ' + asset.id + ' · ' + asset.path
  }

  async function files(args) {
    const { root, path } = await resolveMedia(args.join(' ').trim(), { folder: true })
    const found = []
    async function walk(directory) {
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
      entries.sort((a, b) => a.name.localeCompare(b.name, 'ru'))
      for (const entry of entries) {
        if (found.length >= 200) return
        if (entry.name.startsWith('.')) continue
        const full = join(directory, entry.name)
        if (entry.isDirectory()) await walk(full)
        else if (entry.isFile()) {
          const info = await stat(full)
          found.push(relative(root, full).split(sep).join('/') + ' · ' + kindOf(full) + ' · ' + megabytes(info.size) + ' МБ')
        }
      }
    }
    await walk(path)
    if (!found.length) return 'Файлов нет.'
    return found.join('\n') + (found.length >= 200 ? '\nПоказаны первые 200 файлов. Укажи папку, чтобы сузить список.' : '')
  }

  async function transcript(args) {
    const card = await draft()
    const asset = card.transcriptAssetId && card.assets?.find(item => item?.id === card.transcriptAssetId)
    if (!asset) return 'Расшифровки пока нет: она появится автоматически в следующем обновлении. Работай по заданию и меткам.'
    const { path } = await resolveMedia(asset.path)
    if ((await stat(path)).size > 20 * 1024 ** 2) throw new CommandError('Расшифровка слишком большая.')
    let words
    try {
      words = JSON.parse(await readFile(path, 'utf8')).words
    } catch (error) {
      throw new CommandError('Расшифровка не читается: ' + error.message.replace(/\.$/, '') + '.')
    }
    const from = args[0] === undefined ? -Infinity : Number(String(args[0]).replace(',', '.'))
    const to = args[1] === undefined ? Infinity : Number(String(args[1]).replace(',', '.'))
    if (Number.isNaN(from) || Number.isNaN(to)) throw new CommandError('Укажи секунды числами: transcript 10 20.')
    const lines = []
    let line = null
    for (const word of Array.isArray(words) ? words : []) {
      if (!Number.isFinite(word?.start) || typeof word.word !== 'string' || word.start < from || word.start > to) continue
      if (!line || word.start >= line.start + 10) {
        line = { start: word.start, words: [] }
        lines.push(line)
      }
      line.words.push(word.word.trim())
    }
    return lines.map(item => '[' + item.start.toFixed(1) + '] ' + item.words.join(' ')).join('\n') || 'В этом отрезке слов нет.'
  }

  async function brief() {
    const state = await call('state')
    const project = state.projects?.find(item => item.id === projectId)
    if (!project) throw new CommandError('Проект не найден или лежит в корзине.')
    const lines = ['Проект: ' + project.title, 'Задание:', project.brief?.trim() ? project.brief : 'Задание пока пустое — спроси автора.', '']
    let card = null
    try { card = await draft() } catch (error) { lines.push(error.message) }
    if (card) {
      const source = card.assets?.find(item => item?.id === card.sourceAssetId)
      const final = state.artifacts?.find(item => item.profile === 'final' && item.revision_id === card.parentRevisionId)
      lines.push('Черновик: стиль ' + (card.styleId ?? 'не выбран') + ', композиция ' + card.compositionId +
        ', исходник ' + (source?.path ?? 'не найден') + '.', await durationSummary(card, final))
    }
    return lines.join('\n')
  }

  async function durationSummary(card, artifact) {
    const [sourceTiming, preference] = await Promise.all([
      readObject(draftDir, sourceTimingFile, true).catch(() => null),
      readObject(draftDir, durationFile, true).catch(() => null)
    ])
    const values = describeDraftDurations(card, { sourceTiming, targetDurationMs: preference?.targetDurationMs, artifact })
    const display = value => value === null ? 'неизвестно' : String(value / 1000).replace('.', ',') + ' с'
    return 'Длительность исходника ' + display(values.sourceDurationMs) + ', цель ' + display(values.targetDurationMs) +
      ', монтажная карта ' + display(values.timelineDurationMs) + ', финал базовой версии ' + display(values.exportedDurationMs) + '.'
  }

  async function duration(args) {
    const [action, value] = args
    const target = action === 'set' ? targetFromSeconds(value) : null
    if (args.length && !(action === 'set' && args.length === 2 && target !== null) &&
        !(action === 'clear' && args.length === 1)) {
      throw new CommandError('Используй duration, duration set 30 или duration clear. Диапазон цели от 0,001 до 1200 с.')
    }
    const card = await draft()
    if (args.length) await writeObject(draftDir, durationFile, { schemaVersion: 1, targetDurationMs: target })
    return durationSummary(card)
  }

  async function build() {
    const checked = explainRevision(await draft())
    if (!checked.ok) throw new CommandError(checked.text)
    const state = await call('state')
    let next
    try {
      next = { ...withCurrentEngine(checked.revision, state.workers, state.expectedEngineRelease), projectId }
    } catch (error) {
      throw new CommandError(error.message)
    }
    const snapshot = createHash('sha256').update(JSON.stringify(next)).digest('hex')
    await mkdir(join(draftDir, '.studio'), { recursive: true })
    const saved = await readObject(join(draftDir, '.studio'), 'operation.json', true).catch(() => null)
    const operation = saved?.snapshot === snapshot && typeof saved.id === 'string' ? saved : { snapshot, id: randomUUID() }
    await writeObject(join(draftDir, '.studio'), 'operation.json', operation)
    const result = await call('projects/' + projectId + '/revisions', { method: 'POST', body: {
      revision: next, operationId: operation.id, enqueuePreview: true
    } })
    const fresh = await call('state').catch(() => null)
    const versions = (fresh?.revisions ?? []).filter(item => item.project_id === projectId)
    const index = versions.findIndex(item => item.id === result?.revisionId)
    return index < 0 ? 'Версия сохранена. Сборка в очереди.' : 'Сохранено как «Версия ' + (versions.length - index) + '». Сборка в очереди.'
  }

  const commands = {
    catalog: async () => {
      const card = await draft().catch(() => null)
      return catalogText(card?.styleId)
    },
    technique: async args => {
      try {
        return techniqueText(args.join(' '))
      } catch (error) {
        throw new CommandError(error.message)
      }
    },
    brief, transcript, files, build, duration,
    'add-file': addFile,
    check: async () => explainRevision(await draft()).text
  }
  return async function runCommand(name, args = []) {
    const command = Object.hasOwn(commands, name) ? commands[name] : null
    if (!command) throw new CommandError('Неизвестная команда: ' + name + '. Команды: ' + names + '.')
    return withDraftLock(draftDir, () => command(Array.isArray(args) ? args.map(String) : []))
  }
}
