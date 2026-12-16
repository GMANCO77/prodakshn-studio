import { useState } from 'react'
import { checklist, statuses } from '../contracts/workshop.mjs'

const seconds = value => (value / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 }) + ' с'

export function Workshop({ bridge }) {
  const [reference, setReference] = useState(null)
  const [observations, setObservations] = useState(null)
  const [analysisSource, setAnalysisSource] = useState('')
  const [busy, setBusy] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [miniMaxOpen, setMiniMaxOpen] = useState(false)
  const [readingVideo, setReadingVideo] = useState(false)
  const [notice, setNotice] = useState(null)
  const [error, setError] = useState(null)

  async function run(action) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try { await action() } catch (failure) {
      setError(failure.message.replace(/^Error invoking remote method '[^']+': Error: /, ''))
    } finally { setBusy(false) }
  }

  async function open(picker) {
    const result = await picker()
    if (result) {
      setReference(result)
      setObservations(null)
      setAnalysisSource('')
    }
  }

  async function analyze(start, source) {
    setAnalyzing(true)
    try {
      const answer = await start()
      if (answer) {
        setObservations(answer)
        setAnalysisSource(source)
      }
    } finally { setAnalyzing(false) }
  }

  return <section className="trash-view workshop" aria-busy={busy}>
    <h1>Мастерская стилей</h1>
    <div className="workshop-actions">
      <button type="button" disabled={busy} onClick={() => run(async () => {
        setReadingVideo(true)
        try { await open(bridge.analyze) } finally { setReadingVideo(false) }
      })}>Выбрать MP4</button>
      {readingVideo && <button type="button" onClick={() => bridge.cancelVideo().catch(() => {})}>Отменить извлечение</button>}
      <button type="button" disabled={busy} onClick={() => run(() => open(bridge.open))}>Открыть report.json</button>
    </div>
    {busy && <p role="status">Обрабатываем запрос…</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {reference && <>
      <p>{seconds(reference.media.durationMs)} · {reference.media.displayWidth && reference.media.displayHeight
        ? reference.media.displayWidth + ' × ' + reference.media.displayHeight : 'Размер неизвестен'}
        {' · '}{reference.media.hasAudio ? 'Есть аудиодорожка' : 'Без звука'}</p>
      <p>Кандидаты склеек {reference.cutCandidatesMs.length
        ? reference.cutCandidatesMs.map(seconds).join(', ') : 'не обнаружены'}</p>
      {reference.warnings.length > 0 && <p className="notice">Предупреждения: {reference.warnings.join(', ')}</p>}
      <div className="workshop-frames">
        {reference.frames.map(({ timeMs, image }) => <figure key={timeMs}>
          <img src={image} alt={'Кадр на ' + seconds(timeMs)} loading="lazy" />
          <figcaption>{seconds(timeMs)}</figcaption>
        </figure>)}
      </div>
      <h2>Разбор через ИИ</h2>
      <div className="workshop-actions">
        <button type="button" disabled={busy}
          onClick={() => run(() => analyze(() => bridge.claude(reference.referenceId), 'Claude Code'))}>
          Разобрать через Claude Code
        </button>
        <button type="button" disabled={busy} aria-expanded={miniMaxOpen}
          onClick={() => setMiniMaxOpen(value => !value)}>Разобрать через MiniMax</button>
        {analyzing && <button type="button" onClick={() => bridge.cancelClaude(reference.referenceId).catch(() => {})}>Отменить разбор</button>}
        <button type="button" disabled={busy} onClick={() => run(async () => {
          if (await bridge.prepareAi(reference.referenceId)) setNotice('Пакет сохранён. Используй PROMPT.txt и кадры для разбора.')
        })}>Сохранить пакет для ИИ</button>
        <button type="button" disabled={busy} onClick={() => run(async () => {
          const answer = await bridge.readAnswer(reference.referenceId)
          if (answer) {
            setObservations(answer)
            setAnalysisSource('Импортированный ответ')
          }
        })}>Импортировать ответ ИИ</button>
        <button type="button" disabled={busy || observations === null} onClick={() => run(async () => {
          if (await bridge.exportReport(reference.referenceId)) setNotice('Отчёт сохранён.')
        })}>Сохранить отчёт</button>
      </div>
      {miniMaxOpen && <form className="workshop-actions" autoComplete="off" onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const key = new FormData(form).get('miniMaxKey')
        form.reset()
        void run(() => analyze(() => bridge.miniMax(reference.referenceId, key), 'MiniMax'))
      }}>
        <label>Ключ MiniMax <input type="password" name="miniMaxKey" autoComplete="off" maxLength={512} disabled={busy} /></label>
        <button type="submit" disabled={busy}>Начать разбор в MiniMax</button>
        <small>При первом разборе введи ключ MiniMax. До выхода из Studio поле можно оставлять пустым.</small>
      </form>}
      {observations !== null && <div aria-label="Результат разбора">
        <p>{analysisSource}</p>
        {observations.length === 0 && <p>В этом ответе нет наблюдений.</p>}
        {observations.map((row, index) => <article className="workshop-observation" key={index}>
          <h3>{checklist[row.category]} · {statuses[row.status]}</h3>
          {row.item && <p>{row.item.title} · {row.catalogId}{(row.item.url || row.item.source) && ' · ' + (row.item.url || row.item.source)}</p>}
          <p>{row.observation}</p>
          <p>{row.action}</p>
          {row.evidenceMs.length > 0 && <p>Кадры: {row.evidenceMs.map(seconds).join(', ')}</p>}
        </article>)}
      </div>}
    </>}
  </section>
}
