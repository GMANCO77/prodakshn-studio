import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createDelivery } from '../../../packages/observability/delivery.mjs'
import { readDiagnosticLines } from '../../../packages/observability/report.mjs'

// Сборщик сам отправляет ошибки в общий журнал студии. Сбой отправки не мешает сборке: полный журнал всё равно лежит на диске.
const journal = /^worker-\d{4}-\d\d-\d\d-([0-9a-f-]{36})-\d{8}\.jsonl$/
const tailBytes = 512 * 1024
const recentFiles = 4

async function tail(path) {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const length = Math.min(size, tailBytes)
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, size - length)
    return buffer.subarray(0, bytesRead).toString('utf8').split('\n')
  } finally { await file.close() }
}

// Прошлый запуск мог оборваться или остаться без связи: досылаем его последние записи. Имена начинаются с даты, внутри дня порядок решает время записей.
export async function previousEvents(directory, sessionId) {
  const names = (await readdir(directory)).filter(name => journal.test(name) && journal.exec(name)[1] !== sessionId).sort()
  const files = await Promise.all(names.slice(-20).map(async name => readDiagnosticLines(await tail(join(directory, name)).catch(() => []))))
  return files.filter(events => events.length).sort((a, b) => a.at(-1).timestamp < b.at(-1).timestamp ? -1 : 1).slice(-recentFiles).flat()
}

export function startDelivery({ log, origin, token, fetcher = fetch, everyMs = 30_000 }) {
  const { add, flush } = createDelivery({ async send(projectId, events) {
    const response = await fetcher(origin + '/api/v1/worker/diagnostics/events', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ projectId, events })
    })
    if (!response.ok) throw Object.assign(new Error('Studio rejected a diagnostic batch.'), { status: response.status })
    return response.json()
  } })
  const deliver = () => flush().catch(() => {})
  log.listen(add)
  previousEvents(log.storage.directory, log.sessionId).then(events => events.forEach(add)).catch(() => {}).then(deliver)
  const timer = setInterval(deliver, everyMs)
  timer.unref?.()
  return {
    async close(timeoutMs = 3000) {
      clearInterval(timer)
      let limit
      await Promise.race([deliver().then(deliver), new Promise(resolve => { limit = setTimeout(resolve, timeoutMs) })])
      clearTimeout(limit)
    }
  }
}
