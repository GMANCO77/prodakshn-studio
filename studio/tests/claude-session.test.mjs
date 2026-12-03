import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { contractsBase } from '../apps/desktop/contracts.mjs'
import { macClaudeProbe, mergeClaudeSettings, refreshDraftSessions, writeClaudeFiles } from '../apps/desktop/draft-files.mjs'
import { createSignIn } from '../apps/desktop/session.mjs'

const projectA = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const projectB = '791ef3fa-e37d-4b22-a206-b645c7560c70'

test('signing out or a 401 stops commands from using the old session', () => {
  const signIn = createSignIn()
  assert.equal(signIn.header(), null)
  signIn.observe(200, 'Bearer first')
  assert.equal(signIn.header(), 'Bearer first')
  signIn.observe(500, 'Bearer other')
  assert.equal(signIn.header(), 'Bearer first')
  signIn.clear()
  assert.equal(signIn.header(), null)
  signIn.observe(200, 'Bearer second')
  signIn.observe(401, 'Bearer second')
  assert.equal(signIn.header(), null)
})

test('the draft settings keep saved permissions and forbid reading the key from inside Claude', () => {
  const merged = mergeClaudeSettings({ permissions: { allow: ['Bash(ls)'], deny: ['Read(secret)'] }, model: 'x' }, '/d/.studio/studio')
  assert.equal(merged.apiKeyHelper, '"/d/.studio/studio" api-key')
  assert.equal(merged.model, 'x')
  assert.deepEqual(merged.permissions.allow, ['Bash(ls)'])
  assert.ok(merged.permissions.deny.includes('Read(secret)'))
  assert.ok(merged.permissions.deny.some(rule => rule.startsWith('Bash(') && rule.includes('api-key')))
  assert.ok(merged.permissions.deny.includes('Read(./.studio/session.json)'))
  const again = mergeClaudeSettings(merged, '/d/.studio/studio')
  assert.equal(again.permissions.deny.length, merged.permissions.deny.length)
  assert.ok(mergeClaudeSettings(null, '/d/.studio/studio').permissions.deny.length > 0)
})

test('after a restart every existing draft gets the new channel and launcher', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-drafts-'))
  try {
    const old = { port: 1111, token: 'a'.repeat(64), execPath: '/Old/studio', platform: 'darwin', cliText: '// old' }
    await mkdir(join(root, projectA))
    await writeClaudeFiles(join(root, projectA), { ...old, projectId: projectA })
    await mkdir(join(root, projectB))
    await mkdir(join(root, 'not-a-project', '.studio'), { recursive: true })
    const fresh = { port: 2222, token: 'b'.repeat(64), execPath: '/New/studio', platform: 'darwin', cliText: '// new' }
    assert.equal(await refreshDraftSessions(root, fresh), 1)
    const session = JSON.parse(await readFile(join(root, projectA, '.studio', 'session.json'), 'utf8'))
    assert.deepEqual(session, { port: 2222, token: 'b'.repeat(64), projectId: projectA })
    assert.match(await readFile(join(root, projectA, '.studio', 'studio'), 'utf8'), /"\/New\/studio"/)
    assert.equal(await readFile(join(root, projectA, '.studio', 'cli.cjs'), 'utf8'), '// new')
    await assert.rejects(readFile(join(root, projectB, '.studio', 'session.json')))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('on Windows the key helper points to the cmd launcher', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-settings-'))
  try {
    await writeClaudeFiles(root, { projectId: projectA, port: 1, token: 'c'.repeat(64), execPath: 'C:/s.exe', platform: 'win32', cliText: '' })
    const settings = JSON.parse(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8'))
    assert.match(settings.apiKeyHelper, /studio\.cmd" api-key$/)
    assert.match(await readFile(join(root, '.studio', 'studio.cmd'), 'utf8'), /cli\.cjs/)
    assert.match(await readFile(join(root, 'CLAUDE.md'), 'utf8'), /studio brief/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('the Mac check for Claude Code reads the interactive shell setup', () => {
  assert.deepEqual(macClaudeProbe, ['/bin/zsh', ['-lic', 'command -v claude']])
})

test('tests and development always use the source contracts, not a stale build copy', () => {
  assert.match(contractsBase, /\/packages\/contracts\/$/)
})
