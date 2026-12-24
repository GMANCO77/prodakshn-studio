import { useEffect, useState } from 'react'
import { Brand } from './parts.jsx'

// Экран загрузки «Кольцо». Выбрал Автор 2026-12-24 из трёх вариантов. Четверти кольца — настоящие шаги, а не таймер:
// окно открылось, вход подтверждён, проекты пришли. Готовая студия уже работает под гаснущим кольцом: ждать его не нужно.
const says = { 1: 'Подключаемся', 2: 'Загружаем проекты', 4: 'Готово' }
const leaving = 700

export function Opening({ step }) {
  const [shown, setShown] = useState(step !== null && step !== 4)
  useEffect(() => {
    if (step === null) return setShown(false)
    if (step !== 4) return setShown(true)
    const timer = setTimeout(() => setShown(false), leaving)
    return () => clearTimeout(timer)
  }, [step])
  if (!shown || step === null) return null
  return <div className={'opening' + (step === 4 ? ' done' : '')} aria-hidden={step === 4 || undefined}>
    <div className="opening-ring" aria-hidden="true">
      <svg viewBox="0 0 176 176">
        <circle className="bed" cx="88" cy="88" r="80" />
        {['gold', 'coral', 'violet', 'mint'].map((color, index) => <circle key={color} cx="88" cy="88" r="80" pathLength="400"
          className={index < step ? 'full' : index === step ? 'going' : ''} style={{ stroke: 'var(--' + color + ')' }} transform={'rotate(' + (index * 90 - 86) + ' 88 88)'} />)}
      </svg>
      <svg className="play" viewBox="0 0 54 60"><path d="M6 6 50 30 6 54Z" /></svg>
    </div>
    <Brand />
    <p role="status">{says[step]}</p>
  </div>
}
