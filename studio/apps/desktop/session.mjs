// Responses from an earlier account, server or access token must never change CLI credentials.
export function createSignIn() {
  let current = null
  let epoch = 0
  let version = 0
  return {
    epoch: () => epoch,
    version: () => version,
    observe(status, authorization, started = version) {
      if (started !== version || !authorization) return
      if (status === 401) {
        if (!current || current === authorization) { current = null; version++ }
      } else if (status >= 200 && status < 300 && current !== authorization) {
        current = authorization
        version++
      }
    },
    clear() { current = null; epoch++; version++ },
    header: () => current
  }
}

// Ключ продления входа. Окно его не видит: главный процесс сам подставляет его в запрос и забирает новый из ответа.
// На диске лежит только зашифрованная системой строка; если система шифровать не умеет, вход живёт до закрытия программы.
// file: { read(), write(text), remove() }; cipher: { available(), encrypt(text) -> base64, decrypt(base64) -> text }.
export function createVault({ file, cipher }) {
  let held = null // { server, token }
  let version = 0
  let writing = Promise.resolve()
  const later = action => { writing = writing.then(action).catch(() => {}); return writing }
  const loaded = (async () => {
    const started = version
    try {
      const saved = JSON.parse(await file.read())
      const token = cipher.decrypt(saved.token)
      if (started === version && typeof saved.server === 'string' && token) held = { server: saved.server, token }
    } catch {} // файла нет, он испорчен или зашифрован для другого пользователя: спросим пароль
  })()
  return {
    version: () => version,
    async token(server) { await loaded; return held?.server === server ? held.token : null },
    // Ответ, который пришёл после выхода или смены адреса, вход не возвращает.
    async keep(server, token, started) {
      if (started !== version) return false
      version++
      held = { server, token }
      await later(async () => {
        if (held?.token !== token) return
        if (cipher.available()) await file.write(JSON.stringify({ server, token: cipher.encrypt(token) }))
        else await file.remove()
      })
      return true
    },
    async forget(started = version) {
      if (started !== version) return null
      await loaded
      if (started !== version) return null
      const last = held
      version++
      held = null
      await later(() => file.remove())
      return last
    }
  }
}
