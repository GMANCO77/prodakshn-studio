import { open } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { isDiagnosticEventName } from '../../apps/worker/diagnostics/logger.mjs'
import { prepareDiagnosticEvent } from './events.mjs'

const maxFileBytes = 10 * 1024 * 1024
const maxLineBytes = 16 * 1024
const maxBatchBytes = 64 * 1024

export async function uploadWorkerJournal(text, { origin, token, request = fetch }) {
  const address = new URL(origin)
  if (address.protocol !== 'https:' || address.origin + '/' !== address.href ||
      typeof token !== 'string' || !/^[a-zA-Z0-9._~+\/=\-]{1,4096}$/.test(token)) {
    throw new Error('Expected an HTTPS Studio origin and Worker token.')
  }
  const endpoint = new URL('/api/v1/worker/diagnostics/events', address)
  const result = { stored: 0, duplicates: 0, skipped: 0 }
  let projectId = null
  let events = []

  async function flush() {
    if (!events.length) return
    const response = await request(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId, events })
    })
    if (!response.ok) throw new Error('Studio rejected a diagnostic batch (HTTP ' + response.status + ').')
    const summary = await response.json()
    if (![summary.stored, summary.duplicates].every(count => Number.isInteger(count) && count >= 0) ||
        summary.stored + summary.duplicates !== events.length) throw new Error('Invalid diagnostic delivery receipt.')
    result.stored += summary.stored
    result.duplicates += summary.duplicates
    events = []
  }

  // The final unterminated line may have been copied while the writer was still appending.
  for (const line of text.split('\n').slice(0, -1)) {
    let event
    if (line.length && Buffer.byteLength(line) <= maxLineBytes) {
      try { event = prepareDiagnosticEvent(JSON.parse(line)) } catch {}
    }
    if (event?.component !== 'worker' || !isDiagnosticEventName(event.event) ||
        (!event.project_id && (event.job_id || event.revision_id || event.source_id || event.attempt_id)) ||
        (event.attempt_id && !event.job_id && !event.source_id)) {
      result.skipped++
      continue
    }
    const project = event.project_id ?? null
    if (events.length && (project !== projectId || events.length === 50 ||
        Buffer.byteLength(JSON.stringify({ projectId, events: [...events, event] })) > maxBatchBytes)) await flush()
    projectId = project
    events.push(event)
  }
  if (text && !text.endsWith('\n')) result.skipped++
  await flush()
  return result
}

async function readJournal(path) {
  const file = await open(path, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxFileBytes) throw new Error('Expected a regular JSONL file of at most 10 MiB.')
    const buffer = Buffer.alloc(info.size)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset))
  } finally {
    await file.close()
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 3) throw new Error('Select one extracted timeline.jsonl.')
    const text = await readJournal(process.argv[2])
    const result = await uploadWorkerJournal(text, { origin: process.env.STUDIO_URL, token: process.env.STUDIO_WORKER_TOKEN })
    console.log(JSON.stringify(result))
  } catch (error) {
    // The response, path and credentials can all contain private information.
    const status = /^Studio rejected a diagnostic batch \(HTTP (\d{3})\)\.$/.exec(error?.message ?? '')?.[1]
    console.error(status ? 'Diagnostic delivery stopped (HTTP ' + status + ').' : 'Diagnostic delivery failed.')
    process.exitCode = 1
  }
}
