import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { createCommands, withDraftLock } from '../apps/desktop/commands.mjs'
import { draftSnapshot, replaceDraft, writeObject, readObject, authorizeBuild } from '../apps/desktop/draft-state.mjs'
import { durationFile, reviewTiming } from '../apps/desktop/duration.mjs'
import { syncSharedDraft } from '../apps/desktop/draft-sync.mjs'

const projectId = randomUUID()
const sourceAssetId = randomUUID()
const timing = { schemaVersion: 1, sourceAssetId, sourceDurationMs: 75000 }
const preference = { schemaVersion: 1, targetDurationMs: 12000 }
function card(segments = [{ start: 0, end: 6 }, { start: 20, end: 26 }]) {
  return { schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId: 'a'.repeat(40),
    compositionId: 'studio-demo', sourceAssetId, assets: [
      { id: sourceAssetId, path: 'source.mp4', sha256: 'a'.repeat(64), size: 100 }
    ], cut: { segments }, captions: [], inserts: [], audioCues: [] }
}
const short = card([{ start: 0, end: 1 }])
const changed = card([{ start: 0, end: 6 }, { start: 30, end: 36 }])

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-guard-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await replaceDraft(directory, await draftSnapshot(directory), card(), { preference, timing })
  const posts = []
  const api = async (path, init) => {
    if (path === 'state') return { workers: [{ engineReleaseId: 'b'.repeat(40), lastSeen: '2026-12-01T00:00:00Z' }] }
    posts.push(init.body)
    return { revisionId: randomUUID() }
  }
  const run = confirmBuild => createCommands({ draftDir: directory, projectId, api, confirmBuild })
  const edit = value => writeObject(directory, 'studio-revision.json', value)
  return { directory, posts, run, edit }
}

test('a 12 s target cannot silently enqueue a 1 s map, even with CLI arguments', async t => {
  const { posts, run, edit } = await workspace(t)
  await edit(short)
  const command = run()
  assert.match(await command('check'), /Цель 12 с, монтажная карта 1 с/)
  await assert.rejects(command('build', ['--force']), /Сборка остановлена/)
  await assert.rejects(run(async () => false)('build'), /Сборка остановлена/)
  assert.equal(posts.length, 0)
  await run(async () => true)('build')
  assert.deepEqual(posts[0].revision.cut.segments, short.cut.segments)
})

test('graphics only keeps the ranges and a same-duration recut requires approval', async t => {
  const { posts, run, edit } = await workspace(t)
  await edit({ ...card(), styleId: 'vox' })
  await run(assert.fail)('build')
  assert.deepEqual(posts[0].revision.cut.segments, card().cut.segments)
  await edit(changed)
  assert.match(await run()('check'), /Отрезок №2/)
  await assert.rejects(run()('build'), /отрезки/)
  assert.equal(posts.length, 1)
  await run(async () => true)('build')
  await run(assert.fail)('build')
  assert.equal(posts[1].operationId, posts[2].operationId)
})

test('an edit during the confirmation invalidates that approval for CLI and Desktop', async t => {
  const { directory, posts, run, edit } = await workspace(t)
  await edit(short)
  await assert.rejects(run(async () => { await edit(changed); return true })('build'), /черновик изменился/)
  const before = await draftSnapshot(directory)
  await assert.rejects(authorizeBuild(directory, before, before.card, async () => {
    await writeObject(directory, durationFile, { ...preference, targetDurationMs: 5000 })
    return true
  }), /черновик изменился/)
  assert.equal(posts.length, 0)
})

test('a newer legacy cut is reviewed by the CLI just like the Desktop map', async t => {
  const { directory, run, posts } = await workspace(t)
  await writeObject(directory, 'cut.json', short.cut)
  await utimes(join(directory, 'studio-revision.json'), 1, 1)
  await assert.rejects(run()('build'), /монтажная карта 1 с/)
  assert.equal(posts.length, 0)
})

test('timing accepts rounding and intentional short sources but warns about unexplained one-second maps', () => {
  assert.equal(reviewTiming(card(), { preference: { targetDurationMs: 12040 } }).warning, '')
  assert.equal(reviewTiming(short, { timing: { ...timing, sourceDurationMs: 1000 } }).warning, '')
  assert.equal(reviewTiming(short, { preference: { targetDurationMs: 1000 } }).warning, '')
  assert.match(reviewTiming(short, { timing }).warning, /короткая карта/)
})

test('a target or map changed during import never gets overwritten by the old selection', async t => {
  const { directory, edit } = await workspace(t)
  const before = await draftSnapshot(directory)
  await edit(changed)
  await assert.rejects(replaceDraft(directory, before, short), /черновик изменился/)
  assert.deepEqual((await draftSnapshot(directory)).card, changed)
  const current = await draftSnapshot(directory)
  await writeObject(directory, durationFile, { targetDurationMs: 5000 })
  await assert.rejects(replaceDraft(directory, current, short), /черновик изменился/)
  assert.equal((await draftSnapshot(directory)).preference.targetDurationMs, 5000)
})

test('a failed replacement restores the whole previous set and preserves a readable backup', async t => {
  const { directory } = await workspace(t)
  const before = await draftSnapshot(directory)
  const failLast = async (dir, name, value) => {
    if (name === 'studio-revision.json') throw new Error('disk full')
    await writeObject(dir, name, value)
  }
  await assert.rejects(replaceDraft(directory, before, short, {
    preference: { targetDurationMs: 1000 }, timing: { ...timing, sourceDurationMs: 4000 },
    sync: { generation: 2 }
  }, failLast), /disk full/)
  assert.deepEqual(await draftSnapshot(directory), before)
  const backup = (await readdir(directory)).find(name => name.startsWith('shared-draft-backup-'))
  assert.deepEqual(await readObject(directory, backup), { revision: card(), preference })
})

test('rollback respects an external edit that arrives between writes', async t => {
  const { directory, edit } = await workspace(t)
  const before = await draftSnapshot(directory)
  await assert.rejects(replaceDraft(directory, before, short, {}, async (dir, name, value) => {
    await writeObject(dir, name, value)
    if (name === 'cut.json') await edit(changed)
  }), /черновик изменился/)
  assert.deepEqual(await readObject(directory, 'studio-revision.json'), changed)
})

test('two importers starting from the same state cannot both replace it', async t => {
  const { directory } = await workspace(t)
  const before = await draftSnapshot(directory)
  const results = await Promise.allSettled([changed, short].map(next =>
    withDraftLock(directory, () => replaceDraft(directory, before, next))))
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected'])
  assert.deepEqual((await draftSnapshot(directory)).card, changed)
})

test('first pull leaves a draft created while waiting for the network in place', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-empty-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await assert.rejects(syncSharedDraft({ action: 'pull', directory, projectId, origin: 'https://example.invalid',
    api: async () => {
      await writeFile(join(directory, 'studio-revision.json'), JSON.stringify(changed))
      return { draft: { revision: card(), generation: 3, targetDurationMs: 12000 } }
    } }), /черновик изменился/)
  assert.deepEqual((await draftSnapshot(directory)).card, changed)
})

test('a rollback must not promote an obsolete cut over a newer external edit', async t => {
  const { directory, edit } = await workspace(t)
  await utimes(join(directory, 'cut.json'), 1, 1)
  await edit(changed)
  const before = await draftSnapshot(directory)
  await assert.rejects(replaceDraft(directory, before, short, {}, async (dir, name, value) => {
    if (name === 'studio-revision.json') throw new Error('disk full')
    await writeObject(dir, name, value)
  }), /disk full/)
  assert.deepEqual((await draftSnapshot(directory)).card, changed)
})

test('after interruption the next locked read restores the last complete draft', async t => {
  const { directory } = await workspace(t)
  const before = await draftSnapshot(directory)
  const module = new URL('../apps/desktop/draft-state.mjs', import.meta.url).href
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { draftSnapshot, replaceDraft, writeObject } from ${JSON.stringify(module)}
    const dir = process.argv[1]
    await replaceDraft(dir, await draftSnapshot(dir), ${JSON.stringify(short)}, {
      preference: { targetDurationMs: 1000 }
    }, async (directory, name, value) => {
      await writeObject(directory, name, value)
      if (name === 'cut.json') process.exit(87)
    })
  `, directory], { encoding: 'utf8', timeout: 15000, windowsHide: true })
  assert.equal(child.status, 87, child.stderr)
  assert.deepEqual(await readObject(directory, 'cut.json'), short.cut)
  assert.deepEqual(await withDraftLock(directory, () => draftSnapshot(directory)), before)
  assert.equal(await readObject(directory, 'studio-draft-pending.json', true), null)
})
