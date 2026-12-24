import { useEffect, useRef, useState } from 'react'
import { localBuilderView } from './model.mjs'

// Сборщик остановили здесь кнопкой: о таком выключении студия не предупреждает.
const stoppedKey = 'prodakshn-studio-builder-stopped'
export function stoppedHere(since) {
  try { return Number(localStorage.getItem(stoppedKey)) > Date.parse(since) - 60 * 60 * 1000 } catch { return false }
}
const markStopped = value => { try { value ? localStorage.setItem(stoppedKey, String(Date.now())) : localStorage.removeItem(stoppedKey) } catch {} }

// «Сборщик на этом компьютере»: only the program has it (bridge.builderStatus), the site does not.
export function LocalBuilder({ bridge, expected }) {
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [pressed, setPressed] = useState(false)
  const alive = useRef(true)

  async function check() {
    const value = await bridge.builderStatus().catch(() => null)
    if (alive.current && value) setStatus(value)
    return value
  }
  // Asking the system starts a small program, so it happens on opening and on return to the window, not all the time;
  // while a start or an update is under way, every three seconds.
  const waiting = pressed || Boolean(status?.updating || status?.stopping)
  useEffect(() => {
    alive.current = true
    check()
    window.addEventListener('focus', check)
    return () => { alive.current = false; window.removeEventListener('focus', check) }
  }, [])
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(async () => {
      const value = await check()
      if (value?.running && !value.updating) setPressed(false)
    }, 3000)
    const limit = setTimeout(() => setPressed(false), 60000)
    return () => { clearInterval(timer); clearTimeout(limit) }
  }, [waiting])

  if (!status?.supported) return null
  const view = localBuilderView({ ...status, pressed, expected })
  const failed = failure => setError(failure.message.replace(/^Error invoking remote method '[^']*': Error: /, ''))
  async function press() {
    setError('')
    setPressed(true)
    try {
      if (await bridge.startBuilder() === false) setPressed(false)
      else markStopped(false)
    } catch (failure) {
      setPressed(false)
      failed(failure)
    }
    await check()
  }
  async function stop() {
    setError('')
    await bridge.stopBuilder().then(() => markStopped(true), failed)
    await check()
  }
  return <section className="local-builder" aria-label="Сборщик на этом компьютере">
    <button type="button" className={view.main ? 'primary-button' : 'outline-button'} disabled={view.waiting} onClick={press}>{view.button}</button>
    <p role="status">{view.text}</p>
    {status.running && !status.background && !view.waiting && <button type="button" className="quiet" onClick={stop}>Остановить</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>
}
