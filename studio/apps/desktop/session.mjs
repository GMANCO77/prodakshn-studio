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
