import { useEffect, useRef, useState } from 'react'
import { presets } from '../contracts/presets.mjs'
import { isImagePath, timelineDurationMs } from '../contracts/revision.mjs'
import { styles } from '../contracts/style-techniques.mjs'
import { StyleLibrary } from './StyleLibrary.jsx'

// Место быстрой вставки; «Авто» — по лицу в кадре (ищет сборщик на Маке).
const placementOptions = [['auto', 'Авто — не закрывать лицо'], ['top', 'Сверху'], ['bottom', 'Снизу, над субтитрами'],
  ['left', 'Слева'], ['right', 'Справа']]

const demoPath = file => import.meta.env.BASE_URL + 'presets/' + file
const sourcePath = 'https://github.com/GMANCO77/prodakshn-studio/blob/main/'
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

export function PresetCatalog({ available, stylesAvailable, sync, project, selected, onApply, readLibrary }) {
  return <section className="preset-catalog" aria-labelledby="preset-catalog-title">
    <header className="preset-heading">
      <div>
        <p className="eyebrow">{project ? 'Каталог · ' + project.title : 'Каталог'}</p>
        <h1 id="preset-catalog-title">Стили <em>и пресеты</em></h1>
      </div>
      {project && <a className="outline-button" href={'#/' + project.id + (selected ? '/' + selected.id : '')}>К проекту</a>}
    </header>
    {!available ? <p className="preset-hint" role="status">{sync === 'offline' ? 'Нет связи со студией. Примеры доступны.' :
      sync === 'loading' ? 'Подключаемся к студии…' : 'Примеры доступны. Применение откроется после обновления сборщика Mac.'}</p> :
      !selected && <p className="preset-hint">{project
        ? 'Сохрани первую версию проекта, чтобы добавить пресет.'
        : 'Открой проект, чтобы применить пресет.'}</p>}
    <h2 className="preset-style">Стиль ролика</h2>
    {!stylesAvailable && sync === 'ready' && <p className="preset-hint">Полные стили и приёмы включатся после обновления сборщика Mac.</p>}
    <div className="preset-grid">
      {styles.map(style => <article className="preset-card" key={style.id}><div className="preset-card-body">
        <h3>{style.title}</h3><p>{style.description}</p>
        <button type="button" className="outline-button" disabled={!stylesAvailable || !selected}
          onClick={() => onApply({ ...style, wholeVideo: true })}>Применить стиль</button>
      </div></article>)}
    </div>
    <StyleLibrary readLibrary={readLibrary} canApply={Boolean(stylesAvailable && selected)} onApply={onApply} />
    <h2 className="preset-style">Быстрые вставки VOX</h2>
    <div className="preset-grid">
      {presets.map(preset => <article className="preset-card" key={preset.id}>
        <video id={'example-' + preset.id} src={demoPath(preset.demo)} poster={demoPath(preset.poster)} controls playsInline
          preload="none" aria-label={'Пример: ' + preset.title} />
        <div className="preset-card-body">
          <h3>{preset.title}</h3>
          <p>{preset.use}</p>
          <p className="preset-guidance">{preset.guidance}</p>
          <button className="cream-button" disabled={!available || !selected} onClick={() => onApply(preset)}>Применить к версии</button>
          <PresetRelations preset={preset} />
        </div>
      </article>)}
    </div>
  </section>
}

export function PresetDialog({ preset, projectTitle, versionTitle, baseId, cursorMs, readRevision, pickImage, onClose, onSubmit, busy, error }) {
  const modal = useRef(null)
  const [revision, setRevision] = useState(null)
  const [added, setAdded] = useState([])
  const [selected, setSelected] = useState({})
  const [fieldError, setFieldError] = useState('')
  const [picking, setPicking] = useState(false)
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
      if (current) setRevision(value.revision)
    }).catch(failure => { if (current) setLoadError(failure.message) })
    return () => { current = false }
  }, [baseId, attempt])

  const duration = revision ? timelineDurationMs(revision.cut.segments) : 0
  const enoughTime = Boolean(revision && (preset.wholeVideo || duration > 0))
  const span = preset.durationMs ?? 0
  const suggestedStart = preset.code === 'T04' ? Math.max(0, cursorMs - Math.round(span / 2)) : cursorMs
  const start = enoughTime && suggestedStart < duration ? suggestedStart : Math.max(0, duration - span)
  const end = Math.min(duration, start + span)
  const images = [...(revision?.assets ?? []), ...added].filter(asset => isImagePath(asset.path))

  async function addImage(key) {
    setFieldError('')
    setPicking(true)
    try {
      const asset = await pickImage()
      const existing = images.find(item => item.path === asset.path && item.sha256 === asset.sha256)
      if (!existing) setAdded(current => [...current, asset])
      setSelected(current => ({ ...current, [key]: existing?.id ?? asset.id }))
    } catch (failure) {
      setFieldError(failure.message.replace(/^Error invoking remote method '[^']*': Error: /, ''))
    } finally {
      setPicking(false)
    }
  }

  function submit(event) {
    event.preventDefault()
    if (!enoughTime || busy || picking) return
    setFieldError('')
    if (preset.wholeVideo) { onSubmit({}); return }
    const fields = new FormData(event.currentTarget)
    const timing = { startMs: Math.round(Number(fields.get('start')) * 1000), endMs: Math.round(Number(fields.get('end')) * 1000) }
    if (!preset.fields) {
      const placement = fields.get('placement')
      onSubmit({ ...timing, text: fields.get('text').trim(), ...(placement && placement !== 'auto' ? { placement } : {}) })
      return
    }
    const parameters = {}
    for (const field of preset.fields) {
      const value = String(fields.get(field.key) ?? '').trim()
      if (!value) {
        if (!field.required) continue
        setFieldError('Заполни поле «' + field.label + '».')
        return
      }
      if (['point', 'anchor', 'series', 'number', 'zoom'].includes(field.type)) {
        const numbers = value.split(/\s+/).map(part => Number(part.replace(',', '.')))
        if (numbers.some(number => !Number.isFinite(number))) {
          setFieldError('Проверь числа в поле «' + field.label + '».')
          return
        }
        parameters[field.key] = ['number', 'zoom'].includes(field.type) ? numbers[0] : numbers
      } else {
        parameters[field.key] = field.type === 'region' ? value.toUpperCase() : value
      }
    }
    const assets = added.filter(asset => preset.fields.some(field => field.type === 'image' && parameters[field.key] === asset.id))
    onSubmit({ ...timing, parameters, assets })
  }
  return <dialog className="project-dialog preset-dialog" ref={modal} aria-labelledby="preset-dialog-title"
    onCancel={event => { event.preventDefault(); if (!busy && !picking) onClose() }}>
    <form onSubmit={submit}>
      <h2 id="preset-dialog-title">{preset.title}</h2>
      <p>{projectTitle} · {versionTitle}</p>
      {loadError ? <><p className="dialog-error" role="alert">{loadError}</p>
        <button type="button" onClick={() => { setLoadError(''); setAttempt(value => value + 1) }}>Повторить загрузку</button></> :
        !revision ? <p role="status">Загружаем монтажную карту…</p> :
        !enoughTime ? <p role="alert">На этой версии нет доступного интервала.</p> :
        preset.wholeVideo ? <p>Стиль будет применён ко всей новой версии ролика.</p> :
        <>
          {!preset.fields && <label>Текст вставки<input name="text" required maxLength={200} placeholder={preset.exampleText} disabled={busy} /></label>}
          {!preset.fields && <label>Место<select name="placement" defaultValue="auto" disabled={busy}>
            {placementOptions.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
          </select></label>}
          {!preset.fields && <p className="preset-guidance">«Авто» ставит вставку туда, где нет лица. Если всё же закрыла — выбери место вручную.</p>}
          {preset.fields?.map(field => field.type === 'image' ? <div className="preset-image-field" key={field.key}>
            <label>{field.label}<select name={field.key} required={field.required} disabled={busy || picking}
              value={selected[field.key] ?? ''} onChange={event => setSelected(current => ({ ...current, [field.key]: event.target.value }))}>
              <option value="">Выбери файл</option>
              {images.map(asset => <option key={asset.id} value={asset.id}>{asset.path}</option>)}
            </select></label>
            {pickImage && <button type="button" onClick={() => addImage(field.key)} disabled={busy || picking}>Добавить из общей папки</button>}
            {!pickImage && !images.length && <p>В этой версии пока нет изображений. Добавь файл в настольной студии.</p>}
          </div> : <label key={field.key}>{field.label}<input name={field.key} required={field.required}
            type={['number', 'zoom'].includes(field.type) ? 'number' : 'text'} maxLength={field.key === 'text' ? 200 : 100}
            step="any" disabled={busy || picking} placeholder={field.type === 'point' ? '37.62 55.75' :
              field.type === 'anchor' ? '0.5 0.5' : field.type === 'series' ? '10 25 40' : undefined} /></label>)}
          {preset.code === 'T04' && <p>Поставь склейку кадров в середину этого интервала.</p>}
          <div className="preset-timing">
            <label>Начало, сек<input name="start" type="number" step=".001" min="0" max={(duration - 1) / 1000}
              defaultValue={start / 1000} required disabled={busy} /></label>
            <label>Конец, сек<input name="end" type="number" step=".001" min=".001" max={duration / 1000}
              defaultValue={end / 1000} required disabled={busy} /></label>
          </div>
          <p className="preset-guidance">Длительность версии {duration / 1000} сек.</p>
        </>}
      {(error || fieldError) && <p className="dialog-error" role="alert">{fieldError || error}</p>}
      <div className="dialog-actions">
        <button type="button" disabled={busy || picking} onClick={onClose}>Отмена</button>
        <button className="cream-button" disabled={busy || picking || !enoughTime}>{busy ? 'Отправляем…' : 'Применить и собрать'}</button>
      </div>
    </form>
  </dialog>
}
