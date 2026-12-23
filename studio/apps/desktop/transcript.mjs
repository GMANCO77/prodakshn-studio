import { createHash, randomUUID } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { maxTranscriptSize, sourceOf, transcriptOf, transcriptPath } from './contracts.mjs'
import { rememberAssets, restoreAssets } from './draft-assets.mjs'
import { draftSnapshot, inside, writeObject } from './draft-state.mjs'

// Готовая расшифровка исходника этого черновика или null, если сборщик её ещё не сделал.
export async function findTranscript(card, mediaRoot) {
  const source = sourceOf(card)
  if (!source || !mediaRoot) return null
  try {
    const path = transcriptPath(card.projectId, source.id)
    const root = await realpath(mediaRoot)
    const file = await realpath(join(root, ...path.split('/')))
    if (!inside(root, file) || (await stat(file)).size > maxTranscriptSize) return null
    const bytes = await readFile(file)
    const transcript = transcriptOf(JSON.parse(bytes.toString('utf8')), source.sha256)
    return transcript && { path, words: transcript.words, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  } catch {
    return null // файла ещё нет или Google Drive его не докачал
  }
}

// Черновик, в котором данные файлов целы, а готовая расшифровка подключена: по ней сборщик сам ставит субтитры. Вызывать под замком черновика.
// Файл уже в карте — не трогаем: transcriptAssetId null рядом с ним значит «субтитры выключены».
export async function draftWithTranscript(directory, mediaRoot) {
  let snapshot = await draftSnapshot(directory)
  const restored = await restoreAssets(directory, snapshot.card)
  if (restored !== snapshot.card) {
    await writeObject(directory, 'studio-revision.json', restored)
    snapshot = await draftSnapshot(directory)
  }
  const { card } = snapshot
  if (!card || card.transcriptAssetId || !Array.isArray(card.assets)) return snapshot
  const path = transcriptPath(card.projectId, card.sourceAssetId)
  if (card.assets.some(asset => asset?.path === path)) return snapshot
  const found = await findTranscript(card, mediaRoot)
  if (!found) return snapshot
  const asset = { id: randomUUID(), path, sha256: found.sha256, size: found.size }
  await rememberAssets(directory, [asset])
  await writeObject(directory, 'studio-revision.json', { ...card, assets: [...card.assets, asset], transcriptAssetId: asset.id })
  return draftSnapshot(directory)
}
