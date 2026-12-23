import { createHash, randomUUID } from 'node:crypto'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isTranscriptPath, maxTranscriptSize, sourceOf, transcriptFolder, transcriptOf } from './contracts.mjs'
import { rememberAssets, restoreAssets } from './draft-assets.mjs'
import { draftSnapshot, inside, writeObject } from './draft-state.mjs'

// Самая новая расшифровка исходника этого черновика или null, если сборщик её ещё не сделал.
export async function findTranscript(card, mediaRoot) {
  const source = sourceOf(card)
  if (!source || !mediaRoot) return null
  let newest = null
  try {
    const root = await realpath(mediaRoot)
    const folder = await realpath(join(root, ...transcriptFolder(card.projectId).split('/')))
    for (const name of await readdir(folder)) {
      if (!name.endsWith('.json') || name.startsWith('.')) continue
      const found = await readTranscript(root, join(folder, name), source.sha256).catch(() => null) // Google Drive ещё не докачал
      if (found && (!newest || found.createdAt > newest.createdAt)) newest = { ...found, path: transcriptFolder(card.projectId) + '/' + name }
    }
  } catch {} // папки ещё нет
  return newest
}

async function readTranscript(root, path, sha256) {
  const file = await realpath(path)
  if (!inside(root, file) || (await stat(file)).size > maxTranscriptSize) return null
  const bytes = await readFile(file)
  const transcript = transcriptOf(JSON.parse(bytes.toString('utf8')), sha256)
  return transcript && { words: transcript.words, names: transcript.names, createdAt: transcript.createdAt,
    size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
}

// Черновик, в котором данные файлов целы, а самая новая расшифровка подключена: по ней сборщик сам ставит субтитры.
// Вызывать под замком черновика. Файл расшифровки есть, а transcriptAssetId null — человек выключил субтитры, не трогаем.
export async function draftWithTranscript(directory, mediaRoot) {
  let snapshot = await draftSnapshot(directory)
  const restored = await restoreAssets(directory, snapshot.card)
  if (restored !== snapshot.card) {
    await writeObject(directory, 'studio-revision.json', restored)
    snapshot = await draftSnapshot(directory)
  }
  const { card } = snapshot
  if (!Array.isArray(card?.assets)) return snapshot
  const attached = card.assets.find(asset => isTranscriptPath(card.projectId, asset?.path))
  if (attached ? attached.id !== card.transcriptAssetId : card.transcriptAssetId) return snapshot
  const found = await findTranscript(card, mediaRoot)
  if (!found || found.path === attached?.path) return snapshot
  const asset = { id: randomUUID(), path: found.path, sha256: found.sha256, size: found.size }
  await rememberAssets(directory, [asset])
  await writeObject(directory, 'studio-revision.json',
    { ...card, assets: [...card.assets.filter(item => item !== attached), asset], transcriptAssetId: asset.id })
  return draftSnapshot(directory)
}
