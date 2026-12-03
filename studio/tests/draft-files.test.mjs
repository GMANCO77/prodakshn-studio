import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claudeSettings, guideMarkdown, launcherCmd, launcherScript } from '../apps/desktop/draft-files.mjs'

const exe = 'C:\\Program Files\\Продакшн Студио\\prodakshn-studio.exe'
const cli = 'C:\\Users\\Автор\\AppData\\Roaming\\Продакшн Студио\\drafts\\x\\.studio\\cli.cjs'

test('the launcher runs the Studio executable as Node with forward slashes and Cyrillic intact', () => {
  const script = launcherScript(exe, cli)
  assert.ok(script.startsWith('#!/bin/sh\n'))
  assert.match(script, /ELECTRON_RUN_AS_NODE=1 exec /)
  assert.ok(script.includes('"C:/Program Files/Продакшн Студио/prodakshn-studio.exe"'))
  assert.ok(script.includes('"C:/Users/Автор/AppData/Roaming/Продакшн Студио/drafts/x/.studio/cli.cjs"'))
  assert.ok(script.includes('"$@"'))
})

test('the Windows launcher works from cmd, where Claude Code runs apiKeyHelper', () => {
  const script = launcherCmd(exe)
  assert.match(script, /^@echo off\r\n/)
  assert.match(script, /chcp 65001/)
  assert.ok(script.includes('set ELECTRON_RUN_AS_NODE=1'))
  assert.ok(script.includes('"C:\\Program Files\\Продакшн Студио\\prodakshn-studio.exe" "%~dp0cli.cjs" %*'))
})

test('a path with a double quote is refused rather than breaking the shell line', () => {
  assert.throws(() => launcherScript('/Applications/a"b', '/tmp/cli.cjs'))
  assert.throws(() => launcherCmd('C:\\a"b.exe'))
  assert.throws(() => claudeSettings('/a"b/studio'))
})

test('Claude Code gets the key from the launcher', () => {
  assert.deepEqual(claudeSettings('/a b/studio'), { apiKeyHelper: '"/a b/studio" api-key' })
  assert.equal(claudeSettings('C:\\Users\\Автор\\x\\.studio\\studio.cmd').apiKeyHelper,
    '"C:\\Users\\Автор\\x\\.studio\\studio.cmd" api-key')
})

test('the draft guide is short and only about studio commands', () => {
  const text = guideMarkdown()
  assert.ok(text.split('\n').length < 60)
  for (const needle of ['./.studio/studio brief', 'catalog', 'check', 'build', 'метки', 'add-file', 'timeline']) {
    assert.ok(text.includes(needle), needle)
  }
  assert.doesNotMatch(text, /tools\/venv\/bin\/python|ПЕРЕДАЧА|montazh/)
})

test('the guide makes Claude a co-author: own choices outside marks, proposals, ideas without building', () => {
  const text = guideMarkdown()
  const lines = text.split('\n')
  assert.ok(lines.length < 60, 'памятка длиной ' + lines.length)
  assert.ok(text.includes('## Творчество'))
  assert.ok(text.includes('выбирай приёмы сам'))
  assert.ok(text.includes('Предложения:'))
  assert.ok(lines.some(line => line.includes('Предложения:') && line.includes('секунд') && line.includes('«да»')))
  assert.ok(text.includes('Идея нового приёма:'))
  assert.ok(text.includes('не строй его и не вставляй в ролик'))
  assert.ok(lines.some(line => line.includes('метки') && line.includes('не двигай')))
})
