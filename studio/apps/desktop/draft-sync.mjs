import { createHash, randomUUID } from 'node:crypto'
import { CommandError, readObject, writeObject } from './commands.mjs'
import { revision } from './contracts.mjs'
import { durationFile } from './duration.mjs'

const syncFile = 'studio-shared-draft.json'
const generation = value => Number.isSafeInteger(value) && value >= 1 && value <= 2147483647
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const targetDuration = value => Number.isSafeInteger(value) && value >= 1 && value <= 1200000 ? value : null

export async function syncSharedDraft({ action, directory, projectId, origin, api, loadLocal, confirm }) {
  const path = 'projects/' + projectId + '/draft'
  const local = await loadLocal(directory)
  const preference = await readObject(directory, durationFile, true)
  const targetDurationMs = targetDuration(preference?.targetDurationMs)
  if (action === 'push') {
    if (!local) throw new CommandError('Сначала создай локальный черновик.')
    const card = revision(local)
    if (card.projectId !== projectId) throw new CommandError('Карта относится к другому проекту.')
    const saved = await readObject(directory, syncFile, true)
    const state = saved?.origin === origin ? saved : null
    const expectedGeneration = generation(state?.generation) ? state.generation : 0
    const fingerprint = digest({ card, targetDurationMs, expectedGeneration })
    const operationId = state?.fingerprint === fingerprint ? state.operationId : randomUUID()
    await writeObject(directory, syncFile, { origin, generation: expectedGeneration, fingerprint, operationId })
    const result = await api(path, { method: 'POST', body: { revision: card, targetDurationMs, expectedGeneration, operationId } })
    if (!generation(result?.generation) || result.generation !== expectedGeneration + 1) {
      throw new CommandError('Сервер не подтвердил версию общего черновика.')
    }
    await writeObject(directory, syncFile, { origin, generation: result.generation })
    return { status: 'saved', generation: result.generation }
  }

  const { draft } = await api(path)
  if (!draft) return { status: 'missing' }
  const card = revision(draft.revision)
  if (card.projectId !== projectId || !generation(draft.generation)) throw new CommandError('Общий черновик недоступен.')
  if (local) {
    if (!await confirm()) return { status: 'cancelled' }
    const current = await loadLocal(directory)
    const currentPreference = await readObject(directory, durationFile, true)
    if (digest(current) !== digest(local) || digest(currentPreference) !== digest(preference)) {
      throw new CommandError('Локальный черновик изменился во время подтверждения. Открой его повторно.')
    }
    await writeObject(directory, 'shared-draft-backup-' + randomUUID() + '.json', { revision: local, preference })
  }
  await writeObject(directory, 'studio-revision.json', card)
  await writeObject(directory, 'cut.json', card.cut)
  await writeObject(directory, durationFile, { schemaVersion: 1, targetDurationMs: targetDuration(draft.targetDurationMs) })
  await writeObject(directory, syncFile, { origin, generation: draft.generation })
  return { status: 'opened', generation: draft.generation, revision: card }
}
