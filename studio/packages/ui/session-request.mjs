export function sessionRequests(initial, onChange) {
  let epoch = 0
  let session = initial
  let refreshing = null

  function ensureCurrent(started) {
    if (started !== epoch) throw new Error('Сессия изменилась. Повтори действие.')
  }

  function replace(next) {
    epoch++
    refreshing = null
    session = next
    onChange(next)
  }

  async function refresh(started, account, send) {
    try {
      const next = await http('session/refresh', { method: 'POST', anonymous: true,
        body: { refreshToken: account.refreshToken } }, send)
      ensureCurrent(started)
      if (!next?.accessToken || !next.refreshToken) throw new Error('Сервис входа вернул неполную сессию.')
      session = next
      onChange(next)
    } catch (error) {
      if (started === epoch && error.status === 401) replace(null)
      throw error
    } finally {
      if (started === epoch) refreshing = null
    }
  }

  async function http(pathname, options = {}, send) {
    const { method = 'GET', body, anonymous = false, retry = true } = options
    const started = epoch
    const account = session
    const authorization = !anonymous && account ? 'Bearer ' + account.accessToken : undefined
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const { response, trace, value } = await send(pathname, { method, payload, authorization })
    ensureCurrent(started)
    if (response.status === 401 && !anonymous && retry && session?.refreshToken) {
      // Several requests may fail after another one has already rotated the token.
      if (session === account) {
        refreshing ??= refresh(started, account, send)
        await refreshing
      }
      ensureCurrent(started)
      return http(pathname, { ...options, retry: false }, send)
    }
    if (response.status === 401 && !anonymous && account === session) replace(null)
    if (!response.ok) {
      const message = value?.error ?? 'Студия недоступна.'
      throw Object.assign(new Error(response.status >= 500 && trace ? message + ' Код запроса ' + trace + '.' : message),
        { status: response.status })
    }
    if (pathname === 'state') return { ...value, apiBuild: response.apiBuild }
    return value
  }

  return { replace, http }
}
