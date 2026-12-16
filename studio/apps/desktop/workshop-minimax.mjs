import { contractsBase } from './contracts.mjs'
import { workshopImageContent } from './workshop.mjs'

const { validateWorkshopAnalysis } = await import(new URL('workshop.mjs', contractsBase).href)
export const miniMaxHost = 'api.minimax.io'
const endpoint = 'https://' + miniMaxHost + '/anthropic/v1/messages'
const maximumResponseBytes = 1024 ** 2
const responseTimeoutMs = 120_000

export function miniMaxKey(value = '') {
  if (typeof value !== 'string' || value.length > 512 || !/^[!-~]*$/.test(value.trim())) {
    throw new Error('Ключ MiniMax имеет неверный формат.')
  }
  return value.trim()
}

async function readMiniMaxResponse(response) {
  if (!response.body) throw new Error('MiniMax вернул пустой ответ.')
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > maximumResponseBytes) throw new Error('Ответ MiniMax превышает допустимый размер.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {
    throw new Error('MiniMax вернул ответ в неизвестном формате.')
  }
}

export async function requestMiniMaxWorkshopAnalysis(reference, { apiKey, signal, request = fetch }) {
  const key = miniMaxKey(apiKey)
  if (!key) throw new Error('Введи ключ MiniMax для разбора.')
  if (signal.aborted) return null
  const deadline = AbortSignal.timeout(responseTimeoutMs)
  const transport = AbortSignal.any([signal, deadline])
  const content = workshopImageContent(reference)
  try {
    let response
    try {
      response = await request(endpoint, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
        redirect: 'error',
        signal: transport,
        body: JSON.stringify({
          model: 'MiniMax-M3.1-Flash', max_tokens: 8192, output_config: { effort: 'low' },
          messages: [{ role: 'user', content }],
        }),
      })
    } catch {
      if (transport.aborted) throw new Error('MiniMax не ответил за отведённое время.')
      throw new Error('Не удалось подключиться к MiniMax. Проверь доступ к ' + miniMaxHost + '.')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      if (response.status === 401 || response.status === 403) throw new Error('MiniMax отклонил ключ или доступ к модели.')
      if (response.status === 429) throw new Error('Достигнут лимит MiniMax. Проверь тариф или повтори позже.')
      throw new Error('MiniMax завершил запрос с ошибкой HTTP ' + response.status + '.')
    }
    const result = await readMiniMaxResponse(response)
    if (result?.stop_reason === 'max_tokens') throw new Error('MiniMax не успел завершить отчёт. Попробуй более короткий референс.')
    if (!Array.isArray(result?.content)) throw new Error('MiniMax вернул ответ в неизвестном формате.')
    const answer = result.content.filter(block => block?.type === 'text' && typeof block.text === 'string')
      .map(block => block.text).join('').trim()
    const fenced = /^\`\`\`(?:json)?\s*([\s\S]*?)\s*\`\`\`$/i.exec(answer)
    let decoded
    try { decoded = JSON.parse(fenced ? fenced[1] : answer) } catch {
      throw new Error('MiniMax не вернул отчёт в JSON. Повтори разбор.')
    }
    return validateWorkshopAnalysis(decoded, reference)
  } catch (error) {
    if (signal.aborted) return null
    if (deadline.aborted) throw new Error('MiniMax не ответил за отведённое время.')
    throw error
  }
}
