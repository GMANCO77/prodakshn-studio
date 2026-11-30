import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

async function showsSetup(url) {
  const socket = new WebSocket(url)
  const timeout = AbortSignal.timeout(2500)
  try {
    await once(socket, 'open', { signal: timeout })
    const reply = once(socket, 'message', { signal: timeout })
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
      expression: 'document.body?.innerText.includes("Адрес студии") === true',
      returnByValue: true
    } }))
    const [message] = await reply
    return JSON.parse(message.data).result?.result?.value === true
  } finally {
    socket.close()
  }
}

const out = resolve('apps/desktop/out')
const directories = (await readdir(out, { withFileTypes: true }))
  .filter(entry => entry.isDirectory() && entry.name.endsWith('-' + process.platform + '-' + process.arch))
assert.equal(directories.length, 1, 'Expected one packaged app for this platform')
const binary = join(out, directories[0].name, process.platform === 'win32'
  ? 'prodakshn-studio.exe'
  : 'Продакшн Студио.app/Contents/MacOS/prodakshn-studio')
const profile = await mkdtemp(join(tmpdir(), 'studio-startup-'))
const child = spawn(binary, [
  '--user-data-dir=' + profile, '--remote-debugging-port=0', '--enable-logging=stderr'
], { stdio: ['ignore', 'ignore', 'pipe'] })
let errors = ''
let spawnError
child.stderr.setEncoding('utf8').on('data', data => { errors = (errors + data).slice(-12_000) })
child.once('error', error => { spawnError = error })
try {
  const deadline = Date.now() + 25_000
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error('Packaged app exited before showing its window: ' + (child.exitCode ?? child.signalCode))
    }
    const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(errors)?.[1]
    if (port) {
      const targets = await fetch('http://127.0.0.1:' + port + '/json/list', {
        signal: AbortSignal.timeout(2500)
      }).then(response => response.json()).catch(() => [])
      const window = targets.find(target => target.type === 'page' && target.url.endsWith('/ui/index.html'))
      if (window?.webSocketDebuggerUrl && await showsSetup(window.webSocketDebuggerUrl).catch(() => false)) {
        console.log('Packaged Продакшн Студио opened its setup screen.')
        break
      }
    }
    await delay(200)
  }
  assert.ok(Date.now() < deadline, 'Packaged app did not show its setup screen')
} catch (error) {
  console.error(errors)
  throw error
} finally {
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(5000) })
    child.kill()
    await exited.catch(() => {})
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
}
