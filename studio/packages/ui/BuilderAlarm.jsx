import { useEffect, useRef, useState } from 'react'
import { failureText } from './StyleEditor.jsx'
import { when } from './DiagnosticCenter.jsx'
import { lostBuilders } from './health.mjs'
import { stoppedHere } from './LocalBuilder.jsx'
import { Button } from './glass.jsx'

const hiddenKey = 'prodakshn-studio-alarm-hidden'
const readHidden = () => { try { return sessionStorage.getItem(hiddenKey) } catch { return null } }

// Полоса над экраном: сборщиков нет в сети, ролики не соберутся. Молчит, если его остановили кнопкой или он сейчас обновляется.
export function BuilderAlarm({ data, bridge }) {
  const lost = lostBuilders(data.workers)
  const [local, setLocal] = useState(null)
  const [hidden, setHidden] = useState(readHidden)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const worked = useRef(false) // при нас сборщик был жив: пропажа — новость, о ней скажет и сама Windows
  const alarm = Boolean(lost)
  const queued = data.jobs.filter(job => job.state === 'queued').length

  useEffect(() => {
    if (!alarm) { worked.current = worked.current || data.workers.length > 0; setStarting(false); setError(''); setLocal(null); return }
    let active = true
    async function look(first) {
      const value = await bridge?.builderStatus?.().catch(() => null)
      if (!active) return
      setLocal(value ?? { supported: false })
      if (first && worked.current && bridge && !stoppedHere(lost.since) && !value?.updating && !value?.stopping) {
        worked.current = false
        try { new Notification('Сборщик пропал', { body: 'Ролики не собираются. Открой студию и нажми «Запустить».' }) } catch {}
      }
    }
    look(true)
    const timer = bridge?.builderStatus && setInterval(look, 15_000)
    return () => { active = false; clearInterval(timer) }
  }, [alarm])

  if (!lost || !local || hidden === lost.since || stoppedHere(lost.since) || local.updating || local.stopping) return null
  async function start() {
    setError('')
    setStarting(true)
    try { if (await bridge.startBuilder() === false) setStarting(false) } catch (failure) { setError(failureText(failure)); setStarting(false) }
  }
  function hide() {
    try { sessionStorage.setItem(hiddenKey, lost.since) } catch {}
    setHidden(lost.since)
  }
  const here = local.supported
  return <aside className="builder-alarm" role="alert">
    <div><strong>Сборщик не в сети с {when(lost.since)}</strong>
      <p>{starting ? 'Запускаем. Обычно это меньше минуты.' : (queued ? 'Роликов ждёт сборки: ' + queued + '. ' : 'Новые ролики не соберутся. ') +
        (!here ? 'Включи компьютер со сборщиком и нажми в программе «Запустить сборщик».' : local.running ? 'Он включён, но не выходит на связь. Проверь интернет.' : 'Его можно включить прямо здесь.')}</p>
      {error && <p className="error">{error}</p>}</div>
    {here && !local.running && <Button main disabled={starting} onClick={start}>{starting ? 'Запускаем…' : 'Запустить'}</Button>}
    <button type="button" className="quiet" onClick={hide}>Скрыть</button>
  </aside>
}
