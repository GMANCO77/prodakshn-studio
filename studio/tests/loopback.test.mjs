import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { CommandError } from '../apps/desktop/commands.mjs'
import { startLoopback } from '../apps/desktop/loopback.mjs'

const projectId = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const cli = fileURLToPath(new URL('../apps/desktop/cli.cjs', import.meta.url))
const closed = 'Открой Продакшн Студио и войди, затем повтори команду.'

function post({ port, token, host, body = { projectId, command: 'catalog', args: [] } }) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body)
    const headers = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), host: host ?? '127.0.0.1:' + port }
    if (token) headers.authorization = 'Bearer ' + token
    const req = request({ host: '127.0.0.1', port, path: '/run', method: 'POST', headers }, response => {
      let text = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { text += chunk })
      response.on('end', () => resolve({ status: response.statusCode, body: text ? JSON.parse(text) : null }))
    })
    req.on('error', reject)
    req.end(data)
  })
}
const runCli = (dir, args) => new Promise(resolve => {
  execFile(process.execPath, [join(dir, 'cli.cjs'), ...args], { encoding: 'utf8' }, (error, stdout, stderr) =>
    resolve({ code: error ? error.code : 0, stdout, stderr }))
})

test('the loopback runs commands only for the right token and host', async () => {
  const calls = []
  const server = await startLoopback(async (id, name, args) => {
    calls.push([id, name, args])
    if (name === 'fail') throw new CommandError('нет')
    if (name === 'crash') throw new Error('секретный стек')
    return 'ok:' + name
  })
  try {
    assert.match(server.token, /^[0-9a-f]{64}$/)
    assert.deepEqual(await post(server), { status: 200, body: { text: 'ok:catalog' } })
    assert.deepEqual(calls[0], [projectId, 'catalog', []])
    assert.equal((await post({ ...server, token: undefined })).status, 401)
    assert.equal((await post({ ...server, token: 'f'.repeat(64) })).status, 401)
    assert.equal((await post({ ...server, host: 'evil.test' })).status, 403)
    assert.deepEqual(await post({ ...server, body: { projectId, command: 'fail', args: [] } }), { status: 422, body: { error: 'нет' } })
    const crash = await post({ ...server, body: { projectId, command: 'crash', args: [] } })
    assert.deepEqual(crash, { status: 500, body: { error: 'Студия не смогла выполнить команду.' } })
    assert.equal((await post({ ...server, body: { projectId, command: 'catalog', args: 'x' } })).status, 400)
  } finally { await server.close() }
})

test('the command line client prints the answer, then explains when Studio is closed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-cli-'))
  const server = await startLoopback(async (id, name, args) => 'ok:' + name + (args.length ? ' ' + args.join('|') : ''))
  try {
    await copyFile(cli, join(dir, 'cli.cjs'))
    assert.deepEqual(await runCli(dir, ['catalog']), { code: 1, stdout: '', stderr: closed + '\n' })
    await writeFile(join(dir, 'session.json'), JSON.stringify({ port: server.port, token: server.token, projectId }))
    assert.deepEqual(await runCli(dir, ['catalog']), { code: 0, stdout: 'ok:catalog\n', stderr: '' })
    assert.equal((await runCli(dir, ['add-file', 'Клиенты/анна/фото 1.jpg'])).stdout, 'ok:add-file Клиенты/анна/фото 1.jpg\n')
    await server.close()
    assert.deepEqual(await runCli(dir, ['catalog']), { code: 1, stdout: '', stderr: closed + '\n' })
  } finally {
    await server.close().catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
})
