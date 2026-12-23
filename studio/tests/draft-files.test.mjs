import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { guideMarkdown, launcherCmd, launcherScript } from '../apps/desktop/draft-files.mjs'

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

test('the Windows launcher works from cmd and PowerShell', () => {
  const script = launcherCmd(exe)
  assert.match(script, /^@echo off\r\n/)
  assert.match(script, /chcp 65001/)
  assert.ok(script.includes('set ELECTRON_RUN_AS_NODE=1'))
  assert.ok(script.includes('"C:\\Program Files\\Продакшн Студио\\prodakshn-studio.exe" "%~dp0cli.cjs" %*'))
})

test('Russian output survives PowerShell 7 with the 866 code page, and the exit code is kept', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'студия-'))
  const answers = [[200, { text: 'Правок нет: «×3» — 150 ₽, фраза №2' }], [400, { error: 'План не собрался' }]]
  const server = createServer((request, response) => {
    const [status, body] = answers.shift()
    request.resume().on('end', () => response.writeHead(status).end(JSON.stringify(body)))
  })
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    await writeFile(join(root, 'studio.cmd'), launcherCmd(process.execPath))
    await copyFile(new URL('../apps/desktop/cli.cjs', import.meta.url), join(root, 'cli.cjs'))
    await writeFile(join(root, 'session.json'), JSON.stringify({ port: server.address().port, token: 't', projectId: 'p' }))
    // Как в Claude Code: вывод studio.cmd читает родитель, у которого окно в кодировке 866.
    const run = () => new Promise(resolve => execFile('cmd.exe', ['/d', '/c', 'chcp 866 >nul & call .\\studio.cmd brief'],
      { cwd: root, encoding: 'buffer', windowsHide: true }, (error, stdout, stderr) =>
        resolve({ code: error?.code ?? 0, text: new TextDecoder('ibm866').decode(Buffer.concat([stdout, stderr])).trim() })))
    assert.deepEqual(await run(), { code: 0, text: 'Правок нет: "x3" - 150 руб., фраза №2' })
    assert.deepEqual(await run(), { code: 1, text: 'План не собрался' })
  } finally {
    server.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a path with a double quote is refused rather than breaking the shell line', () => {
  assert.throws(() => launcherScript('/Applications/a"b', '/tmp/cli.cjs'))
  assert.throws(() => launcherCmd('C:\\a"b.exe'))
})

test('the draft guide is short and only about studio commands', () => {
  const text = guideMarkdown()
  assert.ok(text.split('\n').length < 80)
  for (const needle of ['./.studio/studio brief', 'catalog', 'check', 'build', 'метки', 'add-file', 'timeline']) {
    assert.ok(text.includes(needle), needle)
  }
  assert.doesNotMatch(text, /tools\/venv\/bin\/python|ПЕРЕДАЧА|montazh/)
})

test('the guide makes Claude a co-author: own choices outside marks, proposals, its own drawings in the client style', () => {
  const text = guideMarkdown()
  const lines = text.split('\n')
  assert.ok(lines.length < 80, 'памятка длиной ' + lines.length)
  assert.ok(text.includes('## Творчество'))
  assert.ok(text.includes('выбирай приёмы сам'))
  assert.ok(text.includes('Предложения:'))
  assert.ok(lines.some(line => line.includes('Предложения:') && line.includes('секунд') && line.includes('«да»')))
  assert.ok(text.includes('Идея нового приёма:'))
  // Автор, 2026-12-23: «чтобы нейронка сама могла рисовать» — свои рисунки разрешены, в цветах стиля.
  assert.match(text, /нарисуй свою \(`presetId` `sketch`\)/)
  assert.match(text, /style-save/)
  assert.ok(lines.some(line => line.includes('метки') && line.includes('не двигай')))
})
