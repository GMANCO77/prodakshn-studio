import { assertUnchanged, draftSnapshot, replaceDraft } from './draft-state.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { CommandError, writeObject } from './commands.mjs'
import { revision } from './contracts.mjs'

const syncFile = 'studio-shared-draft.json'
const generation = value => Number.isSafeInteger(value) && value >= 1 && value <= 2147483647
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const targetDuration = value => Number.isSafeInteger(value) && value >= 1 && value <= 1200000 ? value : null

export async function syncSharedDraft({ action, directory, projectId, origin, api, confirm }) {
  const path = 'projects/' + projectId + '/draft'
  const before = await draftSnapshot(directory)
  const { card: local, preference } = before
  const targetDurationMs = targetDuration(preference?.targetDurationMs)
  if (action === 'push') {
    if (!local) throw new CommandError('Сначала создай локальный черновик.')
    const card = revision(local)
    if (card.projectId !== projectId) throw new CommandError('Карта относится к другому проекту.')
    const saved = before.sync
    const state = saved?.origin === origin ? saved : null
    const expectedGeneration = generation(state?.generation) ? state.generation : 0
    const fingerprint = digest({ card, targetDurationMs, expectedGeneration })
    const operationId = state?.fingerprint === fingerprint ? state.operationId : randomUUID()
    await assertUnchanged(directory, before)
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
  }
  await replaceDraft(directory, before, card, {
    preference: { schemaVersion: 1, targetDurationMs: targetDuration(draft.targetDurationMs) },
    sync: { origin, generation: draft.generation }
  })
  return { status: 'opened', generation: draft.generation, revision: card }
}
