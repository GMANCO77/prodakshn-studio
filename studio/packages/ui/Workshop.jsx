import { useState } from 'react'
import { checklist, missingCategories, statuses } from '../contracts/workshop.mjs'

const seconds = value => (value / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 }) + ' с'

export function Workshop({ bridge }) {
  const [reference, setReference] = useState(null)
  const [observations, setObservations] = useState(null)
  const [busy, setBusy] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [terminalReady, setTerminalReady] = useState(false)
  const [readingVideo, setReadingVideo] = useState(false)
  const [notice, setNotice] = useState(null)
  const [error, setError] = useState(null)

  const missing = observations ? missingCategories(observations) : []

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
      setTerminalReady(false)
    }
  }

  return <section className="page workshop" aria-busy={busy}>
    <h1>Мастерская стилей</h1>
    <p>Выбери ролик, который нравится. Студия разберёт его на кадры и склейки, а Claude опишет, из чего сделан стиль.</p>
    <div className="workshop-actions">
      <button type="button" className={reference ? 'outline-button' : 'primary-button'} disabled={busy} onClick={() => run(async () => {
        setReadingVideo(true)
        try { await open(bridge.analyze) } finally { setReadingVideo(false) }
      })}>{reference ? 'Выбрать другой MP4' : 'Выбрать MP4'}</button>
      {readingVideo && <button type="button" className="outline-button" onClick={() => bridge.cancelVideo().catch(() => {})}>Отменить извлечение</button>}
      <button type="button" className="quiet" disabled={busy} onClick={() => run(() => open(bridge.open))}>Открыть готовый report.json</button>
    </div>
    {busy && <p role="status">{readingVideo ? 'Разбираем ролик на кадры…' : analyzing ? 'Claude разбирает стиль…' : 'Работаем…'}</p>}
    {error && <p className="notice error" role="alert">{error}{observations && ' Ниже остаётся предыдущий разбор.'}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {reference && <>
      <h2 className="section-title">Кадры ролика</h2>
      <p>{seconds(reference.media.durationMs)}, {reference.media.displayWidth && reference.media.displayHeight
        ? reference.media.displayWidth + ' × ' + reference.media.displayHeight : 'размер неизвестен'}
        {', '}{reference.media.hasAudio ? 'есть звук' : 'без звука'}</p>
      <p>Похоже на склейки: {reference.cutCandidatesMs.length
        ? reference.cutCandidatesMs.map(seconds).join(', ') : 'не нашлись'}</p>
      {reference.warnings.length > 0 && <p className="notice">Предупреждения: {reference.warnings.join(', ')}</p>}
      <div className="workshop-frames">
        {reference.frames.map(({ timeMs, image }) => <figure key={timeMs}>
          <img src={image} alt={'Кадр на ' + seconds(timeMs)} loading="lazy" />
          <figcaption>{seconds(timeMs)}</figcaption>
        </figure>)}
      </div>
      <h2 className="section-title">Разбор</h2>
      <div className="workshop-actions">
        <button type="button" className={terminalReady || observations ? 'outline-button' : 'primary-button'} disabled={busy} onClick={() => run(async () => {
          if (await bridge.openClaude(reference.referenceId)) setTerminalReady(true)
        })}>Открыть Claude Code</button>
        {terminalReady && <button type="button" className={observations ? 'outline-button' : 'primary-button'} disabled={busy} onClick={() => run(async () => {
          const answer = await bridge.loadClaudeAnswer(reference.referenceId)
          if (answer) setObservations(answer)
        })}>Загрузить ответ Claude Code</button>}
        {analyzing && <button type="button" className="outline-button" onClick={() => bridge.cancelClaude(reference.referenceId).catch(() => {})}>Отменить разбор</button>}
        <button type="button" className={observations ? 'primary-button' : 'outline-button'} disabled={busy || observations === null} onClick={() => run(async () => {
          if (await bridge.exportReport(reference.referenceId)) setNotice('Отчёт сохранён.')
        })}>Сохранить отчёт</button>
      </div>
      <details className="workshop-other">
        <summary>Другие способы разбора</summary>
        <div className="workshop-actions">
          <button type="button" className="outline-button" disabled={busy} onClick={() => run(async () => {
            setAnalyzing(true)
            try {
              const answer = await bridge.claude(reference.referenceId)
              if (answer) setObservations(answer)
            } finally { setAnalyzing(false) }
          })}>Авторазбор через Anthropic</button>
          <button type="button" className="outline-button" disabled={busy} onClick={() => run(async () => {
            if (await bridge.prepareAi(reference.referenceId)) setNotice('Пакет сохранён. Используй PROMPT.txt и кадры для разбора.')
          })}>Сохранить пакет для ИИ</button>
          <button type="button" className="outline-button" disabled={busy} onClick={() => run(async () => {
            const answer = await bridge.readAnswer(reference.referenceId)
            if (answer) setObservations(answer)
          })}>Импортировать ответ ИИ</button>
        </div>
      </details>
      {terminalReady && <p>В терминале попроси Claude Code прочитать <code>PROMPT.txt</code> и сохранить разбор в <code>answer.json</code>.</p>}
      {observations !== null && <div aria-label="Результат разбора">
        {missing.length > 0 && <p role="status">Неполный разбор. Нет наблюдений по разделам: {missing.join(', ')}.</p>}
        {observations.map((row, index) => <article className="workshop-observation" key={index}>
          <h3>{checklist[row.category]}: {statuses[row.status]}</h3>
          {row.item && <p>{row.item.title} · {row.catalogId}{(row.item.url || row.item.source) && ' · ' + (row.item.url || row.item.source)}</p>}
          <p>{row.observation}</p>
          <p>{row.action}</p>
          {row.evidenceMs.length > 0 && <p>Кадры: {row.evidenceMs.map(seconds).join(', ')}</p>}
        </article>)}
      </div>}
    </>}
  </section>
}
