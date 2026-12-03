import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { CommandError, NotSignedIn } from './commands.mjs'

// Локальный канал для Claude Code: только 127.0.0.1, только с токеном из session.json черновика.
const limit = 64 * 1024

export async function startLoopback(handle) {
  const token = randomBytes(32).toString('hex')
  const expected = Buffer.from('Bearer ' + token)
  let port = 0
  const server = createServer((request, response) => {
    const reply = (status, body) => {
      const text = JSON.stringify(body)
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
        'content-length': Buffer.byteLength(text) })
      response.end(text)
    }
    if (request.headers.host !== '127.0.0.1:' + port) return reply(403, { error: 'Недопустимый запрос.' })
    const given = Buffer.from(request.headers.authorization ?? '')
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return reply(401, { error: 'Нет доступа.' })
    if (request.method !== 'POST' || request.url !== '/run') return reply(404, { error: 'Не найдено.' })
    const chunks = []
    let size = 0
    request.on('data', chunk => {
      size += chunk.length
      if (size > limit) request.destroy()
      else chunks.push(chunk)
    })
    request.on('end', async () => {
      let data
      try {
        data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return reply(400, { error: 'Неверный запрос.' })
      }
      const { projectId, command, args = [] } = data ?? {}
      if (typeof projectId !== 'string' || typeof command !== 'string' || !Array.isArray(args) ||
          args.length > 50 || args.some(item => typeof item !== 'string')) return reply(400, { error: 'Неверный запрос.' })
      try {
        reply(200, { text: String(await handle(projectId, command, args)) })
      } catch (error) {
        if (error instanceof CommandError || error instanceof NotSignedIn) reply(422, { error: error.message })
        else reply(500, { error: 'Студия не смогла выполнить команду.' })
      }
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  port = server.address().port
  return {
    port, token,
    close: () => new Promise(resolve => {
      server.closeAllConnections?.()
      server.close(() => resolve())
    })
  }
}
