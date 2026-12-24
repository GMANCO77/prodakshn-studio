import { randomUUID, createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { durationFile, editBaseline, reviewTiming, sourceTimingFile } from './duration.mjs'

export class CommandError extends Error {}

export function inside(root, item) {
  const path = relative(root, item)
  return path.length > 0 && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}
// Windows не даёт заменить файл, пока его читают: другая программа, Google Диск или антивирус. Обычно это доли секунды.
async function replaceFile(from, to) {
  for (let attempt = 1; ; attempt++) {
    try { return await rename(from, to) } catch (error) {
      if (attempt === 6 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
      await new Promise(resolve => setTimeout(resolve, 50 * attempt))
    }
  }
}
export async function writeAtomically(file, text) {
  const temporary = join(dirname(file), '.' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, text, { flag: 'wx', encoding: 'utf8' })
    await replaceFile(temporary, file)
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

const files = {
  revision: 'studio-revision.json', cut: 'cut.json', preference: durationFile, timing: sourceTimingFile,
  sync: 'studio-shared-draft.json', baseline: 'studio-edit-baseline.json'
}
const journal = 'studio-draft-pending.json'
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const conflict = () => new CommandError('Локальный черновик изменился. Открой его повторно, чтобы сохранить свежие правки.')

// Only known files can be restored. Do not overwrite an external edit made after an interrupted write.
async function rollback(directory, pending) {
  if (!/^draft-recovery-[0-9a-f-]{36}$/.test(pending.folder)) throw conflict()
  const folder = join(directory, pending.folder)
  if (!(await lstat(folder)).isDirectory()) throw conflict()
  for (const key of Object.keys(files)) {
    const change = pending.changes[key]
    if (!change) continue
    const name = files[key]
    const current = hash(await readObject(directory, name, true))
    if (current === change.before) continue
    // An external editor owns this newer value. Restore only our own partial writes.
    if (current !== change.after) continue
    const old = await readObject(folder, name, true)
    if (hash(old) !== change.before) throw conflict()
    if (old === null) await rm(join(directory, name), { force: true })
    else {
      await writeObject(directory, name, old)
      // Restore precedence between a manually edited manifest and its legacy cut file.
      if (Number.isFinite(change.mtimeMs)) {
        const modified = new Date(change.mtimeMs)
        await utimes(join(directory, name), modified, modified)
      }
    }
  }
  await rm(join(directory, journal))
}

export async function draftSnapshot(directory) {
  const pending = await readObject(directory, journal, true)
  if (pending) await rollback(directory, pending)
  const snapshot = {}
  for (const [key, name] of Object.entries(files)) snapshot[key] = await readObject(directory, name, true)
  const { revision, cut } = snapshot
  snapshot.card = revision
  if (revision && cut && hash(cut) !== hash(revision.cut ?? null)) {
    const [manifest, legacy] = await Promise.all([stat(join(directory, files.revision)), stat(join(directory, files.cut))])
    if (legacy.mtimeMs > manifest.mtimeMs) snapshot.card = { ...revision, cut: { ...revision.cut, ...cut } }
  }
  return snapshot
}

export async function assertUnchanged(directory, snapshot) {
  if (hash(await draftSnapshot(directory)) !== hash(snapshot)) throw conflict()
}

// Caller holds the per-directory lock. The journal is written before the first replacement.
// If the process stops mid-write, the next locked read restores the previous set.
export async function replaceDraft(directory, before, card, extra = {}, write = writeObject) {
  await assertUnchanged(directory, before)
  const next = { ...extra, baseline: editBaseline(card, (extra.preference ?? before.preference)?.targetDurationMs),
    cut: card.cut, revision: card }
  const folder = 'draft-recovery-' + randomUUID()
  const backup = join(directory, folder)
  await mkdir(backup, { mode: 0o700 })
  const changes = {}
  for (const [key, value] of Object.entries(next)) {
    if (!Object.hasOwn(files, key)) throw conflict()
    if (before[key] !== null) await writeObject(backup, files[key], before[key])
    changes[key] = { before: hash(before[key]), after: hash(value) }
    if ((key === 'revision' || key === 'cut') && before[key] !== null) {
      changes[key].mtimeMs = (await stat(join(directory, files[key]))).mtimeMs
    }
  }
  if (before.card) {
    if (extra.sync) {
      await writeObject(directory, 'shared-draft-backup-' + randomUUID() + '.json',
        { revision: before.card, preference: before.preference })
    } else {
      await writeObject(directory, 'draft-backup-' + randomUUID() + '.json', before.card)
    }
  }
  await assertUnchanged(directory, before)
  const pending = { folder, changes }
  await writeObject(directory, journal, pending)
  try {
    for (const [key, value] of Object.entries(next)) {
      if (hash(await readObject(directory, files[key], true)) !== changes[key].before) throw conflict()
      await write(directory, files[key], value)
    }
    for (const [key, name] of Object.entries(files)) {
      const expected = changes[key]?.after ?? hash(before[key])
      if (hash(await readObject(directory, name, true)) !== expected) throw conflict()
    }
    await rm(join(directory, journal))
  } catch (error) {
    await rollback(directory, pending)
    throw error
  }
  await rm(backup, { recursive: true, force: true }).catch(() => {})
  return card
}

export async function authorizeBuild(directory, snapshot, card, confirm) {
  const { next, warning } = reviewTiming(card, snapshot)
  if (warning && !await confirm?.(warning)) throw new CommandError('Сборка остановлена. ' + warning)
  await assertUnchanged(directory, snapshot)
  return next
}

export async function rememberBuild(directory, snapshot, next) {
  await assertUnchanged(directory, snapshot)
  await writeObject(directory, files.baseline, next)
}
