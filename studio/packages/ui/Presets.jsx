import { useEffect, useRef, useState } from 'react'
import { presets } from '../contracts/presets.mjs'
import { timelineDurationMs } from '../contracts/revision.mjs'
import { StyleLibrary } from './StyleLibrary.jsx'

const demoPath = file => import.meta.env.BASE_URL + 'presets/' + file
const sourcePath = 'https://github.com/GMANCO77/prodakshn-studio/blob/feat/prodakshn-studio/'
const stylePath = sourcePath + encodeURI('Стили/vox/STYLE.md')

function PresetRelations({ preset }) {
  return <details className="preset-relations">
    <summary>Связи</summary>
    <dl>
      <div><dt>Стиль</dt><dd><a href={stylePath} target="_blank" rel="noreferrer">VOX ↗</a></dd></div>
      <div><dt>Пример</dt><dd><button type="button" className="text-button" onClick={() => {
        const video = document.getElementById('example-' + preset.id)
        video?.focus()
        video?.play().catch(() => {})
      }}>Воспроизвести пример</button></dd></div>
      <div><dt>Правило</dt><dd><a href={stylePath + '#графика'} target="_blank" rel="noreferrer">Графика VOX ↗</a></dd></div>
      <div><dt>Компонент</dt><dd><a href={sourcePath + preset.component.path} target="_blank" rel="noreferrer">{preset.component.name} ↗</a></dd></div>
    </dl>
  </details>
}

export function PresetCatalog({ available, sync, project, selected, onApply, readLibrary }) {
  return <section className="preset-catalog" aria-labelledby="preset-catalog-title">
    <header className="preset-heading">
      <h1 id="preset-catalog-title">Стили и пресеты</h1>
      {project && <a className="button" href={'#/' + project.id + (selected ? '/' + selected.id : '')}>К проекту</a>}
    </header>
    {!available ? <p className="preset-hint" role="status">{sync === 'offline' ? 'Нет связи со студией. Примеры доступны.' :
      sync === 'loading' ? 'Подключаемся к студии…' : 'Примеры доступны. Применение откроется после обновления сборщика Mac.'}</p> :
      !selected && <p className="preset-hint">{project
        ? 'Сохрани первую версию проекта, чтобы добавить пресет.'
        : 'Создай проект и сохрани первую версию, чтобы добавить пресет.'}</p>}
    <h2 className="preset-style">VOX</h2>
    <div className="preset-grid">
      {presets.map(preset => <article className="preset-card" key={preset.id}>
        <video id={'example-' + preset.id} src={demoPath(preset.demo)} poster={demoPath(preset.poster)} controls playsInline
          preload="none" aria-label={'Пример: ' + preset.title} />
        <div className="preset-card-body">
          <h3>{preset.title}</h3>
          <p>{preset.use}</p>
          <p className="preset-guidance">{preset.guidance}</p>
          <button className="primary" disabled={!available || !selected} onClick={() => onApply(preset)}>Применить к версии</button>
          <PresetRelations preset={preset} />
        </div>
      </article>)}
    </div>
    <StyleLibrary readLibrary={readLibrary} />
  </section>
}

export function PresetDialog({ preset, projectTitle, versionTitle, baseId, cursorMs, readRevision, onClose, onSubmit, busy, error }) {
  const modal = useRef(null)
  const [duration, setDuration] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const dialog = modal.current
    const opener = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (opener?.isConnected) opener.focus()
    }
  }, [])
  useEffect(() => {
    let current = true
    readRevision(baseId).then(value => {
      if (current) setDuration(timelineDurationMs(value.revision.cut.segments))
    }).catch(failure => { if (current) setLoadError(failure.message) })
    return () => { current = false }
  }, [baseId, attempt])

  const enoughTime = duration !== null && duration > 0
  const start = enoughTime && cursorMs < duration ? cursorMs : Math.max(0, duration - preset.durationMs)
  const end = Math.min(duration, start + preset.durationMs)
  return <dialog className="project-dialog preset-dialog" ref={modal} aria-labelledby="preset-dialog-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={event => {
      event.preventDefault()
      if (!enoughTime) return
      const fields = new FormData(event.currentTarget)
      onSubmit({
        text: fields.get('text').trim(),
        startMs: Math.round(Number(fields.get('start')) * 1000),
        endMs: Math.round(Number(fields.get('end')) * 1000)
      })
    }}>
      <h2 id="preset-dialog-title">{preset.title}</h2>
      <p>{projectTitle} · {versionTitle}</p>
      {loadError ? <><p className="dialog-error" role="alert">{loadError}</p>
        <button type="button" onClick={() => { setLoadError(''); setAttempt(value => value + 1) }}>Повторить загрузку</button></> :
        duration === null ? <p role="status">Загружаем монтажную карту…</p> :
        !enoughTime ? <p role="alert">На этой версии нет доступного интервала.</p> :
        <>
          <label>Текст вставки<input name="text" required maxLength={200} placeholder={preset.exampleText} disabled={busy} /></label>
          <div className="preset-timing">
            <label>Начало, сек<input name="start" type="number" step=".001" min="0" max={(duration - 1) / 1000}
              defaultValue={start / 1000} required disabled={busy} /></label>
            <label>Конец, сек<input name="end" type="number" step=".001" min=".001" max={duration / 1000}
              defaultValue={end / 1000} required disabled={busy} /></label>
          </div>
          <p className="preset-guidance">Длительность версии {duration / 1000} сек.</p>
        </>}
      {error && <p className="dialog-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" disabled={busy} onClick={onClose}>Отмена</button>
        <button className="primary" disabled={busy || !enoughTime}>{busy ? 'Отправляем…' : 'Применить и собрать'}</button>
      </div>
    </form>
  </dialog>
}
