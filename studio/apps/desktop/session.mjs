// Вход, от имени которого Claude Code выполняет команды: последний заголовок, с которым UI успешно ходил на сервер.
export function createSignIn() {
  let current = null
  return {
    observe(status, authorization) {
      if (status === 401) current = null
      else if (status >= 200 && status < 300 && authorization) current = authorization
    },
    clear() { current = null },
    header: () => current
  }
}
