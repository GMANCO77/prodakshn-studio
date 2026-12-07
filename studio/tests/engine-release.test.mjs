import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { engineRelease } from '../apps/worker/engine-release.mjs'

async function repository() {
  const root = await mkdtemp(join(tmpdir(), 'engine-release-'))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'user.name', 'test')
  git('config', 'core.autocrlf', 'false')
  const commit = async (path, text) => {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), text)
    git('add', path)
    git('commit', '-q', '-m', path)
    return git('rev-parse', 'HEAD')
  }
  return { root, git, commit, cleanup: () => rm(root, { recursive: true, force: true }) }
}

test('notes from Obsidian do not change the engine version', async () => {
  const repo = await repository()
  try {
    const code = await repo.commit('editor/src/a.ts', 'export const a = 1\n')
    await repo.commit('Стили/vox/STYLE.md', '# заметка\n')
    await repo.commit('.obsidian/app.json', '{}\n')
    await repo.commit('Вложения/Pasted image.png', 'png')
    assert.equal(engineRelease(repo.root), code)
  } finally { await repo.cleanup() }
})

test('a change to code or assets is a new engine version', async () => {
  const repo = await repository()
  try {
    await repo.commit('editor/src/a.ts', 'export const a = 1\n')
    await repo.commit('КАРТА.md', '# карта\n')
    const asset = await repo.commit('editor/public/sfx/click.wav', 'wav')
    assert.equal(engineRelease(repo.root), asset)
    assert.match(asset, /^[0-9a-f]{40}$/)
  } finally { await repo.cleanup() }
})

test('a merged pull request with code is the engine version, then notes on top keep it', async () => {
  const repo = await repository()
  try {
    await repo.commit('editor/src/a.ts', 'export const a = 1\n')
    const main = repo.git('rev-parse', '--abbrev-ref', 'HEAD')
    repo.git('checkout', '-q', '-b', 'feature')
    await repo.commit('editor/src/a.ts', 'export const a = 2\n')
    repo.git('checkout', '-q', main)
    repo.git('merge', '-q', '--no-ff', '-m', 'Merge pull request', 'feature')
    const merge = repo.git('rev-parse', 'HEAD')
    await repo.commit('docs/demo.md', '# паспорт\n')
    assert.equal(engineRelease(repo.root), merge)
  } finally { await repo.cleanup() }
})
