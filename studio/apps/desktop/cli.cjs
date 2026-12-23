'use strict'
// Команды студии для Claude Code: ./.studio/studio <команда> [аргументы].
// Без зависимостей: файл копируется в папку черновика и запускается программой Studio как Node.
const { readFileSync } = require('node:fs')
const { request } = require('node:http')
const { join } = require('node:path')

const closed = 'Открой Продакшн Студио и войди, затем повтори команду.'
const fail = message => {
  process.stderr.write(message + '\n')
  process.exitCode = 1
}

let session
try {
  session = JSON.parse(readFileSync(join(__dirname, 'session.json'), 'utf8'))
} catch {
  session = null
}
const [command, ...args] = process.argv.slice(2)
if (!session || !Number.isInteger(session.port) || typeof session.token !== 'string') fail(closed)
else if (!command) fail('Укажи команду: catalog, technique, brief, transcript, frames, notes, files, add-file, duration, check, build.')
else {
  const body = JSON.stringify({ projectId: session.projectId, command, args })
  const req = request({ host: '127.0.0.1', port: session.port, path: '/run', method: 'POST', timeout: 120000, headers: {
    host: '127.0.0.1:' + session.port, authorization: 'Bearer ' + session.token,
    'content-type': 'application/json', 'content-length': Buffer.byteLength(body)
  } }, response => {
    let text = ''
    response.setEncoding('utf8')
    response.on('data', chunk => { text += chunk })
    response.on('end', () => {
      if (response.statusCode === 401 || response.statusCode === 403) return fail(closed)
      let data = {}
      try { data = JSON.parse(text) } catch {}
      if (response.statusCode === 200 && typeof data.text === 'string') process.stdout.write(data.text + '\n')
      else fail(typeof data.error === 'string' ? data.error : 'Студия не смогла выполнить команду.')
    })
  })
  req.on('timeout', () => req.destroy(new Error('timeout')))
  req.on('error', error => fail(error.code === 'ECONNREFUSED' || error.code === 'ECONNRESET' ? closed : 'Студия не ответила. Повтори команду.'))
  req.end(body)
}
