import { networkFailure } from '../../../packages/observability/request.mjs'

// Сколько даёт бесплатный тариф Supabase. База сама этого не знает: при смене тарифа поправить здесь.
export const planLimits = { databaseBytes: 500 * 1024 ** 2, fileBytes: 1024 ** 3 }

const dollars = value => {
  const number = typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(number) ? number : null
}

// Остаток и «всего потрачено» на нейросеть. Vercel сам подписывает каждый запрос к сайту временным пропуском,
// поэтому отдельного ключа нет. Не ответил — null: экран покажет остальное.
export async function gatewayCredits(request, env = process.env, send = fetch, observe = () => {}) {
  const pass = request.headers.get('x-vercel-oidc-token') ?? env.VERCEL_OIDC_TOKEN
  if (!pass) return null
  const started = performance.now()
  let status
  let failure
  try {
    const response = await send('https://ai-gateway.vercel.sh/v1/credits',
      { headers: { authorization: 'Bearer ' + pass }, redirect: 'error', signal: AbortSignal.timeout(6000) })
    status = response.status
    if (!response.ok) return null
    const data = await response.json()
    const left = dollars(data?.balance)
    const spent = dollars(data?.total_used)
    return left === null || spent === null || spent < 0 ? null : { left, spent }
  } catch (error) {
    failure = networkFailure(error)
    return null
  } finally {
    try { observe({ dependency: 'vercel.ai_gateway', status, failure, durationMs: Math.round(performance.now() - started) }) } catch {}
  }
}
