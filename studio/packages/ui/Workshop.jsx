import { useState } from 'react'
import { checklist, comparisonGroups, evidenceVideos, maxReferences, missingCategories, statuses } from '../contracts/workshop.mjs'
import { Button, More } from './glass.jsx'

const seconds = value => (value / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 }) + ' с'

export function Workshop({ bridge }) {
  const [reference, setReference] = useState(null)
  const [selected, setSelected] = useState(0)
  const videos = reference?.references ?? (reference ? [reference] : [])
  const current = videos[selected]
  const multi = videos.length > 1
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

  async function open(picker, index = 0, allowEmpty = false) {
    const result = await picker()
    if (result || allowEmpty) {
      setSelected(index)
      if (result && observations) setNotice('Подборка изменилась. Сделай новый разбор.')
      setReference(result)
      setObservations(null)
      setTerminalReady(false)
    }
  }

  return <section className="page workshop" aria-busy={busy}>
    <h1>Мастерская стилей</h1>
    <p>Выбери один MP4 для разбора или до {maxReferences} роликов для сравнения. Лучше взять разные сюжеты в одном стиле.</p>
    <p>MP4 до 5 минут и 250 МиБ каждый. Studio извлечёт кадры на этом компьютере.</p>
    <div className="workshop-actions">
      <Button main={!reference} disabled={busy || videos.length >= maxReferences} onClick={() => run(async () => {
        setReadingVideo(true)
        try { await open(() => bridge.analyze(reference?.referenceId), videos.length) } finally { setReadingVideo(false) }
      })}>{reference ? 'Добавить MP4' : 'Выбрать MP4'}</Button>
      {reference && <span>Выбрано {videos.length} из {maxReferences}</span>}
      {readingVideo && <Button onClick={() => bridge.cancelVideo().catch(() => {})}>Отменить извлечение</Button>}
      <button type="button" className="quiet" disabled={busy} onClick={() => run(() => open(bridge.open))}>Открыть пакет (report.json)</button>
    </div>
    {busy && <p role="status">{readingVideo ? 'Извлекаем кадры по очереди…' : analyzing ? 'Claude разбирает стиль…' : 'Работаем…'}</p>}
    {error && <p className="notice error" role="alert">{error}{observations && ' Ниже остаётся предыдущий разбор.'}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {reference && <>
      <div className="workshop-clips" role="group" aria-label="Выбранные ролики">
        {videos.map((clip, index) => <button key={clip.referenceId} type="button" aria-pressed={index === selected}
          onClick={() => setSelected(index)}>
          <img alt="" src={clip.frames[0].image} />
          <span>Ролик {index + 1}<small>{seconds(clip.media.durationMs)} · кадров: {clip.frames.length}</small></span>
        </button>)}
      </div>
      <div className="workshop-actions">
        <button type="button" className="quiet" disabled={busy} onClick={() => run(() =>
          open(() => bridge.remove(reference.referenceId, selected), Math.max(0, selected - 1), true))}>
          Убрать ролик №{selected + 1} из подборки</button>
        {(observations || terminalReady) && <span>При изменении подборки потребуется новый разбор.</span>}
      </div>
      <h2 className="section-title">{multi ? 'Кадры ролика №' + (selected + 1) : 'Кадры ролика'}</h2>
      <p>{seconds(current.media.durationMs)}, {current.media.displayWidth && current.media.displayHeight
        ? current.media.displayWidth + ' × ' + current.media.displayHeight : 'размер неизвестен'}
        {', '}{current.media.hasAudio ? 'есть звук' : 'без звука'}</p>
      <p>Похоже на склейки: {current.cutCandidatesMs.length
        ? current.cutCandidatesMs.map(seconds).join(', ') : 'не нашлись'}</p>
      {current.warnings.length > 0 && <p className="notice">Предупреждения: {current.warnings.join(', ')}</p>}
      <div className="workshop-frames" key={current.referenceId}>
        {current.frames.map(({ timeMs, image }) => <figure tabIndex={-1} key={timeMs} id={'workshop-' + (selected + 1) + '-' + timeMs}>
          <img src={image} alt={'Кадр на ' + seconds(timeMs)} loading="lazy" />
          <figcaption>{seconds(timeMs)}</figcaption>
        </figure>)}
      </div>
      <h2 className="section-title">{multi ? 'Общий разбор стиля' : 'Разбор'}</h2>
      {multi && <p>В отчёте увидишь, что повторяется, а что встретилось один раз. Нажми на таймкод, чтобы проверить пример.</p>}
      <div className="workshop-actions">
        <Button main={!(terminalReady || observations)} disabled={busy} onClick={() => run(async () => {
          if (await bridge.openClaude(reference.referenceId)) setTerminalReady(true)
        })}>Открыть Claude Code</Button>
        {terminalReady && <Button main={!observations} disabled={busy} onClick={() => run(async () => {
          const answer = await bridge.loadClaudeAnswer(reference.referenceId)
          if (answer) setObservations(answer)
        })}>Загрузить ответ Claude Code</Button>}
        {analyzing && <Button onClick={() => bridge.cancelClaude(reference.referenceId).catch(() => {})}>Отменить разбор</Button>}
        <Button main={observations} disabled={busy || observations === null} onClick={() => run(async () => {
          if (await bridge.exportReport(reference.referenceId)) setNotice('Отчёт сохранён.')
        })}>Сохранить отчёт</Button>
      </div>
      <More label="Другие способы разбора" className="workshop-other">
        <div className="workshop-actions">
          <Button disabled={busy} onClick={() => run(async () => {
            setAnalyzing(true)
            try {
              const answer = await bridge.claude(reference.referenceId)
              if (answer) setObservations(answer)
            } finally { setAnalyzing(false) }
          })}>Авторазбор через Anthropic</Button>
          <Button disabled={busy} onClick={() => run(async () => {
            if (await bridge.prepareAi(reference.referenceId)) setNotice('Пакет сохранён. Используй PROMPT.txt и кадры для разбора.')
          })}>Сохранить пакет для ИИ</Button>
          <Button disabled={busy} onClick={() => run(async () => {
            const answer = await bridge.readAnswer(reference.referenceId)
            if (answer) setObservations(answer)
          })}>Импортировать ответ ИИ</Button>
        </div>
      </More>
      {terminalReady && <p>В терминале попроси Claude Code прочитать <code>PROMPT.txt</code> и сохранить разбор в <code>answer.json</code>.</p>}
      {observations !== null && <div aria-label="Результат разбора">
        {missing.length > 0 && <p role="status">Неполный разбор. Нет наблюдений по разделам: {missing.join(', ')}.</p>}
        {(multi ? comparisonGroups(observations) : [{ rows: observations }]).map(group => <section key={group.title ?? 'single'}>
          {group.title && <h3>{group.title}</h3>}
          {group.rows.map((row, index) => <article className="workshop-observation" key={index}>
            <h4>{checklist[row.category]} · {statuses[row.status]}
              {multi && row.status !== 'unknown' && ' · ' + evidenceVideos(row).length + ' из ' + videos.length}</h4>
            {row.item && <p>{row.item.title} · {row.catalogId}{(row.item.url || row.item.source) && ' · ' + (row.item.url || row.item.source)}</p>}
            <p>{row.observation}</p>
            <p>{row.action}</p>
            {row.evidenceMs?.length > 0 && <p>Кадры: {row.evidenceMs.map(seconds).join(', ')}</p>}
            {row.evidence?.length > 0 && <div className="workshop-actions">{row.evidence.map(({ video, timeMs }) =>
              <button className="quiet" type="button" key={video + ':' + timeMs} onClick={() => {
                setSelected(video - 1)
                requestAnimationFrame(() => document.getElementById('workshop-' + video + '-' + timeMs)?.focus())
              }}>Ролик {video} · {seconds(timeMs)}</button>)}</div>}
          </article>)}
        </section>)}
      </div>}
    </>}
  </section>
}
