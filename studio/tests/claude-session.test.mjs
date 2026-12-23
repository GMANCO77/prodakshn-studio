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

test('the draft settings keep saved permissions, set no key and hide the channel token', () => {
  const merged = mergeClaudeSettings({ permissions: { allow: ['Bash(ls)'], deny: ['Read(secret)'] }, model: 'x' })
  assert.equal('apiKeyHelper' in merged, false)
  assert.equal(merged.model, 'x')
  assert.deepEqual(merged.permissions.allow, ['Bash(ls)'])
  assert.ok(merged.permissions.deny.includes('Read(secret)'))
  assert.ok(merged.permissions.deny.includes('Read(./.studio/session.json)'))
  assert.equal(merged.permissions.defaultMode, 'default', 'режим auto проверяет команды платной моделью')
  assert.equal(mergeClaudeSettings({ permissions: { defaultMode: 'plan' } }).permissions.defaultMode, 'plan', 'выбор человека остаётся')
  const again = mergeClaudeSettings(merged)
  assert.equal(again.permissions.deny.length, merged.permissions.deny.length)
  assert.deepEqual(mergeClaudeSettings(null).permissions.deny, ['Read(./.studio/session.json)'])
})

test('a draft from the old version loses the Studio key helper but keeps one set by the person', () => {
  const old = { apiKeyHelper: '"C:\\Users\\Автор\\x\\.studio\\studio.cmd" api-key',
    permissions: { deny: ['Bash(./.studio/studio api-key*)', 'Bash(*studio.cmd api-key*)', 'Read(./.studio/session.json)', 'Read(secret)'] } }
  const cleaned = mergeClaudeSettings(old)
  assert.equal('apiKeyHelper' in cleaned, false)
  assert.deepEqual(cleaned.permissions.deny, ['Read(./.studio/session.json)', 'Read(secret)'])
  assert.equal('apiKeyHelper' in mergeClaudeSettings({ apiKeyHelper: '"/d/.studio/studio" api-key' }), false)
  assert.equal(mergeClaudeSettings({ apiKeyHelper: 'my-vault get anthropic' }).apiKeyHelper, 'my-vault get anthropic')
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

test('on Windows the draft gets the cmd launcher and no key helper', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-settings-'))
  try {
    await writeClaudeFiles(root, { projectId: projectA, port: 1, token: 'c'.repeat(64), execPath: 'C:/s.exe', platform: 'win32', cliText: '' })
    const settings = JSON.parse(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8'))
    assert.equal('apiKeyHelper' in settings, false)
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
