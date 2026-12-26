import { once } from 'node:events'

export async function desktopTarget(log) {
  const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(log)?.[1]
  if (!port) return
  const targets = await fetch('http://127.0.0.1:' + port + '/json/list', {
    signal: AbortSignal.timeout(2500)
  }).then(response => response.json()).catch(() => [])
  return targets.find(target => target.type === 'page' && target.url.endsWith('/ui/index.html'))?.webSocketDebuggerUrl
}

export async function evaluate(url, expression) {
  const socket = new WebSocket(url)
  // На чистом профиле окно замирает, пока видеокарта готовит стекло: до 15 секунд за раз.
  const timeout = AbortSignal.timeout(30_000)
  try {
    await once(socket, 'open', { signal: timeout })
    const reply = once(socket, 'message', { signal: timeout })
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
    const [message] = await reply
    const result = JSON.parse(message.data)
    if (result.error || result.result?.exceptionDetails) {
      throw new Error(result.error?.message ?? result.result.exceptionDetails.exception?.description)
    }
    return result.result?.result?.value
  } finally {
    socket.close()
  }
}
