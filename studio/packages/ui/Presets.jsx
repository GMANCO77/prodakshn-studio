import { useEffect, useMemo, useRef, useState } from 'react'
import { presets } from '../contracts/presets.mjs'
import { isImagePath, timelineDurationMs } from '../contracts/revision.mjs'
import { styles } from '../contracts/style-techniques.mjs'
import { formats, lookOf, looks } from '../contracts/looks.mjs'
import { findGraphic, graphicParameters, graphics, sketchOf } from '../contracts/graphics.mjs'
import { sketchPreset } from '../contracts/sketch.mjs'
import { withPaths } from '../contracts/client-files.mjs'
import { icon, icons } from './parts.jsx'
import { ScenePreview } from './ScenePreview.jsx'
import { failureText, StyleEditor } from './StyleEditor.jsx'
import { StyleLibrary } from './StyleLibrary.jsx'

// Место быстрой вставки; «Авто» — по лицу в кадре (ищет сборщик).
const placementOptions = [['auto', 'Авто — не закрывать лицо'], ['top', 'Сверху'], ['bottom', 'Снизу, над субтитрами'],
  ['left', 'Слева'], ['right', 'Справа']]

// Примеры на карточках — под тему стиля. У стиля клиента своей темы нет, поэтому общий пример.
const samples = {
  expert: ['Как читать анализ крови', 'Один показатель важнее всех'], loud: ['Продал за сутки', 'Смотри, что он сделал'],
  journal: ['Дом, который помнит всё', 'Мы вернулись сюда через год'], tech: ['Бот отвечает сам', 'Вставьте ссылку и ждите'],
  sketchbook: ['Почему небо синее', 'Свет ломается о воздух'], poster: ['Последний раунд', 'Он вышел без перчаток'],
  soft: ['Уход за кожей зимой', 'Начните с простого крема'], cinema: ['Край земли', 'До посёлка ещё сорок километров']
}
const sampleOf = id => samples[id] ?? ['Открываемся в субботу', 'Приходите попробовать первыми']
const formatTitles = { '9:16': 'Вертикальный', '4:5': 'Лента', '1:1': 'Квадрат', '16:9': 'Горизонтальный' }
const example = (id, look, vertical = true, parameters) => {
  const item = findGraphic(id)
  return sketchOf({ presetId: id, parameters: parameters ?? item.example, startMs: 0, endMs: item.durationMs }, vertical, look)
}

export function LookCard({ id, title, use, look, current, chosen, label = 'Примерить стиль', onChoose, children }) {
  const [heading, caption] = sampleOf(id)
  const [cover, over] = useMemo(() => [example('g-title', look, true, { text: heading }), example('g-note', look, true, { text: heading })], [look, heading])
  return <article className={'look-card' + (chosen ? ' chosen' : '')}>
    <button type="button" className="look-frames" aria-pressed={chosen} aria-label={label + ' ' + title} onClick={onChoose}>
      <ScenePreview look={look} sketch={cover} duration={2600} label={'Заставка в стиле ' + title} />
      <ScenePreview look={look} sketch={over} caption={caption.split(' ').slice(0, look.captions.words).join(' ')} duration={2600} label={'Плашка и субтитры в стиле ' + title} />
    </button>
    <div className="look-about">
      <h3>{title}{current && <span className="look-current">в ролике</span>}</h3>
      <p>{use}</p>
      <div className="look-actions">{children}</div>
    </div>
  </article>
}

// Правка, которую не сохранили и не закрыли: вернулся на экран — продолжаешь с того же места.
let unfinished = null
const startOf = (value, { style, client, basis = value.name, title = '', step = 1, drawn = [] } = {}) => {
  const start = { look: value, name: style?.look.name ?? null, client: style?.client ?? client, basis, step, title: style?.look.name ?? title, notes: (style?.notes ?? []).join('\n'),
    graphics: style?.graphics ?? [], dropped: [], drawn }
  return { ...start, takeDrawn: drawn.length > 0, origin: { look: start.look, title: start.title, notes: start.notes } }
}
// С экрана «Клиенты»: настроить его стиль или собрать новый. Незаконченную правку того же стиля продолжаем.
export function startStyle({ client, style }) {
  if (unfinished && unfinished.client === client && unfinished.name === (style?.look.name ?? null)) return
  unfinished = style ? startOf(style.look, { style }) : startOf(looks[0].look, { client, title: client, step: 0 })
}

export function PresetCatalog({ available, stylesAvailable, sync, project, selected, onApply, readLibrary, readRevision, bridge }) {
  const [body, setBody] = useState(null)
  const [shelf, setShelf] = useState([])
  const [tried, setTried] = useState(null)
  const [editing, setEditing] = useState(unfinished)
  const [notice, setNotice] = useState(null)
  const [owner, setOwner] = useState(null)
  const readClients = () => bridge?.styleShelf?.().then(value => { setShelf(value); return value }).catch(() => {})
  useEffect(() => { readClients() }, [])
  useEffect(() => {
    let current = true
    setBody(null)
    if (selected) readRevision(selected.id).then(value => { if (current) setBody(value.revision) }).catch(() => {})
    return () => { current = false }
  }, [selected?.id])
  const canApply = Boolean(available && stylesAvailable && selected)
  const owners = [...new Set(shelf.map(style => style.client))].sort((a, b) => a.localeCompare(b, 'ru'))
  const shownOwner = owners.includes(owner) ? owner : null
  const inUse = body && lookOf(body)
  const look = tried ?? inUse ?? looks[0].look
  const client = shelf.find(style => style.look.name === look.name)
  const isClient = style => body?.look && [style.look.name, ...style.was].includes(body.look.name)
  const drawn = (body?.inserts ?? []).filter(insert => insert.sketch?.name).map(insert => withPaths(insert.sketch, body.assets))
  const format = body?.format ?? (body ? body.compositionId === 'studio-vox' ? '9:16' : '16:9' : '9:16')
  const vertical = ['9:16', '4:5'].includes(format)
  const apply = value => onApply({ ...value, wholeVideo: true })
  const canEdit = Boolean(bridge?.editStyle || canApply)
  // Нейросеть могла поправить стиль прямо в ролике: такого нет ни среди готовых, ни у клиентов.
  const isKnown = name => looks.some(item => item.title === name)
  const ownLook = body?.look && !shelf.some(isClient) && !looks.some(item => JSON.stringify(item.look) === JSON.stringify(body.look)) ? body.look : null
  // Стиль клиента правим на месте, из готового делаем новый.
  function edit(value, options = {}) {
    setNotice(null)
    setEditing(startOf(value, { ...options, drawn: body && lookOf(body).name === value.name ? drawn : [] }))
  }
  const editButton = (value, label, options) => canEdit && <button type="button" className="outline-button" onClick={() => edit(value, options)}>{icon(icons.settings, 16)}{label}</button>
  const voxLook = lookOf({ styleId: 'vox' })
  // Стили клиентов основой не предлагаем: цвета и шрифты одного клиента не должны попасть к другому.
  const bases = [...looks, ...styles.filter(style => style.id === 'vox').map(style => ({ id: style.id, title: 'VOX', use: style.description, look: voxLook }))]
  const close = () => { unfinished = null; setEditing(null); scrollTo(0, 0) }
  if (editing) return <section className="page preset-catalog">
    <StyleEditor start={editing} bases={bases} format={format} bridge={bridge} canApply={canApply} onChange={value => { unfinished = value }} onClose={close}
      onApply={value => apply({ look: value, title: 'Стиль «' + value.name + '»', onApplied: close })}
      onSaved={async ({ name, isNew, skipped }) => {
        const saved = (await readClients())?.find(style => style.look.name === name)
        if (saved) setTried(saved.look)
        close()
        setNotice({ text: 'Стиль «' + name + '» ' + (isNew ? 'сохранён' : 'обновлён') + '.' + (skipped ? ' Рисунки с фото не сохранены: ' + skipped + '.' : ''), look: saved?.look })
      }}
      onRemoved={async ({ name, ticket }) => {
        await readClients()
        setTried(null)
        close()
        setNotice({ text: 'Стиль «' + name + '» убран.', ticket })
      }} />
  </section>
  return <section className="page preset-catalog" aria-labelledby="preset-catalog-title">
    <header className="page-head">
      <div>
        <h1 id="preset-catalog-title">Стили и приёмы</h1>
        {project && <p>Для проекта «{project.title}»</p>}
      </div>
      <div className="page-actions">
        {project && <a className="outline-button" href={'#/' + project.id + (selected ? '/' + selected.id : '')}>Вернуться к проекту</a>}
        {canEdit && <button type="button" className="primary-button" onClick={() => edit(looks[0].look, { step: 0 })}>{icon(icons.add, 16)}Создать стиль</button>}
      </div>
    </header>
    {!canEdit && <p className="preset-hint">Создать стиль для клиента можно в программе Studio на компьютере.</p>}
    {!available || !stylesAvailable ? <p className="preset-hint" role="status">{sync === 'offline' ? 'Нет связи со студией. Примеры доступны.' :
      sync === 'loading' ? 'Подключаемся к студии…' : 'Примеры доступны. Применение откроется после обновления сборщика.'}</p> :
      !selected && <p className="preset-hint">{project
        ? 'Собери первую версию ролика — после этого стиль и графику можно поставить отсюда.'
        : 'Выбери стиль, чтобы посмотреть графику в нём. Чтобы поставить в ролик, открой проект.'}</p>}

    <div role="status" className="live-region">{notice && <p className="style-notice">{notice.text}
      {notice.look && (canApply ? <button type="button" className="link-button" onClick={() => apply({ look: notice.look, title: 'Стиль «' + notice.look.name + '»' })}>Поставить в ролик</button> :
        ' Чтобы поставить его, открой ролик с готовой версией и зайди сюда из него.')}
      {notice.ticket && <button type="button" className="link-button" onClick={async () => {
        try {
          const { name } = await bridge.returnStyle(notice.ticket)
          await readClients()
          setNotice({ text: 'Стиль «' + name + '» вернулся.' })
        } catch (failure) { setNotice({ text: failureText(failure) }) }
      }}>Вернуть</button>}</p>}</div>

    {selected && body && <div className="format-row" role="group" aria-label="Формат кадра">
      <strong>Формат кадра</strong>
      {Object.keys(formats).map(id => <button type="button" key={id} aria-pressed={id === format} disabled={!canApply || id === format}
        onClick={() => apply({ format: id, title: 'Формат ' + id + ', ' + formatTitles[id].toLowerCase() })}><b>{id}</b> {formatTitles[id]}</button>)}
    </div>}

    {ownLook && <>
      <h2 className="section-title">Стиль этого ролика</h2>
      <div className="look-grid"><LookCard title={ownLook.name} look={ownLook} use="Изменён под этот ролик и пока нигде не сохранён." current
        chosen={look === ownLook} onChoose={() => setTried(ownLook)}>
        {editButton(ownLook, bridge?.editStyle ? 'Сохранить для клиента' : 'Изменить', { title: isKnown(ownLook.name) ? '' : ownLook.name, step: bridge?.editStyle ? 3 : 1 })}
      </LookCard></div>
    </>}
    {shelf.length > 0 && <>
      <h2 className="section-title">Стили клиентов</h2>
      {owners.length > 1 && <div className="format-row" role="group" aria-label="Чьи стили показать">
        {[null, ...owners].map(name => <button type="button" key={name ?? ''} aria-pressed={name === shownOwner} onClick={() => setOwner(name)}>{name ?? 'Все'}</button>)}
      </div>}
      <div className="look-grid">{shelf.filter(style => !shownOwner || style.client === shownOwner).map(style => <LookCard key={style.look.name} title={style.look.name} look={style.look}
        use={'Правил: ' + style.notes.length + ', своей графики: ' + style.graphics.length} current={isClient(style)}
        chosen={look.name === style.look.name} onChoose={() => setTried(style.look)}>
        <button type="button" className="outline-button" disabled={!canApply} onClick={() => apply({ look: style.look, title: 'Стиль «' + style.look.name + '»' })}>Поставить в ролик</button>
        {bridge?.editStyle && editButton(style.look, 'Изменить', { style })}
        {bridge?.clients && <a className="quiet" href={'#/clients/' + encodeURIComponent(style.client)}>Всё о клиенте</a>}
      </LookCard>)}</div>
    </>}
    <h2 className="section-title">{shelf.length || ownLook ? 'Готовые стили' : 'Стиль ролика'}</h2>
    <div className="look-grid">
      {looks.map(item => <LookCard key={item.id} {...item} current={!ownLook && body?.look?.name === item.title} chosen={look === item.look || (look !== ownLook && look.name === item.title)} onChoose={() => setTried(item.look)}>
        <button type="button" className="outline-button" disabled={!canApply} onClick={() => apply({ look: item.look, title: 'Стиль «' + item.title + '»' })}>Поставить в ролик</button>
        {editButton(item.look, 'Взять за основу')}
      </LookCard>)}
      {styles.filter(style => style.id === 'vox').map(style => <LookCard key={style.id} id={style.id} title="VOX" use={style.description} look={lookOf({ styleId: 'vox' })}
        current={body?.styleId === 'vox'} chosen={look.name === 'VOX'} onChoose={() => setTried(lookOf({ styleId: 'vox' }))}>
        <button type="button" className="outline-button" disabled={!canApply} onClick={() => apply({ id: 'vox', title: 'Стиль VOX' })}>Поставить в ролик</button>
        {editButton(voxLook, 'Взять за основу')}
      </LookCard>)}
    </div>
    <p className="preset-guidance">{canEdit ? 'Нужен другой? Нажми «Создать стиль» или возьми похожий за основу.' : 'Нужен другой?'} Ещё можно написать нейросети в проекте, какой хочется.</p>

    {client && <>
      <h2 className="section-title">Своё у клиента «{client.look.name}»</h2>
      {client.notes.length > 0 && <ul className="client-rules">{client.notes.map(note => <li key={note}>{note}</li>)}</ul>}
      {client.graphics.length > 0 ? <div className={'graphic-grid' + (vertical ? '' : ' wide')}>
        {client.graphics.map(sketch => <article className="graphic-card" key={sketch.name}>
          <ScenePreview look={look} sketch={sketch} duration={3000} format={vertical ? '9:16' : '16:9'} label={'Рисунок клиента: ' + sketch.name} />
          <h3>{sketch.name}</h3>
          <button type="button" className="outline-button" disabled={!canApply}
            onClick={() => onApply({ id: sketchPreset, title: sketch.name, sketch, fields: [], durationMs: 3000, previewLook: inUse, vertical })}>Добавить</button>
        </article>)}
      </div> : <p className="preset-hint">Своих рисунков пока нет. Попроси нейросеть нарисовать и сохранить стиль — они появятся здесь.</p>}
    </>}
    <h2 className="section-title">Графика в стиле «{look.name}»</h2>
    <p className="preset-hint">Фото не нужны. Наведи на карточку, чтобы посмотреть движение.{inUse && look.name !== inUse.name &&
      ' В ролик графика встанет в его стиле — «' + inUse.name + '».'}</p>
    <div className={'graphic-grid' + (vertical ? '' : ' wide')}>
      {graphics.map(item => <article className="graphic-card" key={item.id}>
        <ScenePreview look={look} sketch={example(item.id, look, vertical)} duration={item.durationMs} format={vertical ? '9:16' : '16:9'} label={'Пример: ' + item.title} />
        <h3>{item.title}</h3>
        <p>{item.use}</p>
        <button type="button" className="outline-button" disabled={!canApply} onClick={() => onApply({ ...item, build: undefined, look: undefined, previewLook: inUse, vertical })}>Добавить</button>
      </article>)}
    </div>
    <h2 className="section-title">Быстрые вставки</h2>
    <p className="preset-hint">Одно слово или цифра. Место выбирается само, чтобы не закрыть лицо.</p>
    <ul className="quick-list">{presets.map(preset => <li key={preset.id}>
      <div><strong>{preset.title}</strong><p>{preset.use}</p></div>
      <button type="button" className="outline-button" disabled={!available || !selected} onClick={() => onApply(preset)}>Добавить в ролик</button>
    </li>)}</ul>
    <StyleLibrary readLibrary={readLibrary} canApply={canApply} onApply={onApply} />
  </section>
}

// Поля формы → значения графики: строки списка — массив, числа — числа.
function fieldValue(field, raw) {
  if (field.type === 'lines') return raw.split('\n').map(line => line.trim()).filter(Boolean)
  const numbers = raw.split(/\s+/).map(part => Number(part.replace(',', '.')))
  return ['number', 'zoom'].includes(field.type) ? numbers.length === 1 ? numbers[0] : NaN : numbers
}

function GraphicPreview({ preset, form }) {
  const item = findGraphic(preset.id)
  const look = preset.previewLook ?? looks[0].look
  const filled = Object.fromEntries(preset.fields.flatMap(field => {
    const raw = String(form[field.key] ?? '').trim()
    return raw ? [[field.key, ['text', 'choice'].includes(field.type) ? raw : fieldValue(field, raw)]] : field.required ? [[field.key, item.example[field.key]]] : []
  }))
  let parameters = item.example
  try { parameters = graphicParameters(item, filled) } catch {}
  return <div className={'dialog-preview' + (preset.vertical ? '' : ' wide')}><ScenePreview look={look} sketch={example(item.id, look, preset.vertical, parameters)} duration={item.durationMs}
    format={preset.vertical ? '9:16' : '16:9'} label="Как будет выглядеть" /></div>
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
  const [form, setForm] = useState({})
  const graphic = findGraphic(preset.id)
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
    if (preset.sketch) { onSubmit({ ...timing, sketch: preset.sketch }); return }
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
      if (field.type === 'lines') parameters[field.key] = fieldValue(field, value)
      else if (['point', 'anchor', 'series', 'number', 'zoom'].includes(field.type)) {
        const numbers = fieldValue(field, value)
        if ([numbers].flat().some(number => !Number.isFinite(number))) {
          setFieldError('Проверь числа в поле «' + field.label + '».')
          return
        }
        parameters[field.key] = numbers
      } else {
        parameters[field.key] = field.type === 'region' ? value.toUpperCase() : value
      }
    }
    if (graphic) {
      try { graphicParameters(graphic, parameters) } catch (failure) { setFieldError(failure.message); return }
      onSubmit({ ...timing, parameters })
      return
    }
    const assets = added.filter(asset => preset.fields.some(field => field.type === 'image' && parameters[field.key] === asset.id))
    onSubmit({ ...timing, parameters, assets })
  }
  return <dialog className="project-dialog preset-dialog" ref={modal} aria-labelledby="preset-dialog-title"
    onCancel={event => { event.preventDefault(); if (!busy && !picking) onClose() }}>
    <form onSubmit={submit} onChange={event => { if (graphic) setForm(Object.fromEntries(new FormData(event.currentTarget))) }}>
      <h2 id="preset-dialog-title">{preset.title}</h2>
      <p>{projectTitle} · {versionTitle}</p>
      {loadError ? <><p className="dialog-error" role="alert">{loadError}</p>
        <button type="button" onClick={() => { setLoadError(''); setAttempt(value => value + 1) }}>Повторить загрузку</button></> :
        !revision ? <p role="status">Загружаем монтажную карту…</p> :
        !enoughTime ? <p role="alert">На этой версии нет доступного интервала.</p> :
        preset.wholeVideo ? <p>{preset.format ? 'Соберётся новая версия в этом формате. Прежняя останется.' : 'Стиль поменяет субтитры и графику во всём ролике. Соберётся новая версия, прежняя останется.'}</p> :
        <>
          {!preset.fields && <label>Текст вставки<input name="text" required maxLength={200} placeholder={preset.exampleText} disabled={busy} /></label>}
          {!preset.fields && <label>Место<select name="placement" defaultValue="auto" disabled={busy}>
            {placementOptions.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
          </select></label>}
          {!preset.fields && <p className="preset-guidance">«Авто» ставит вставку туда, где нет лица. Если всё же закрыла — выбери место вручную.</p>}
          {graphic && <GraphicPreview preset={preset} form={form} />}
          {preset.sketch && <div className={'dialog-preview' + (preset.vertical ? '' : ' wide')}><ScenePreview look={preset.previewLook ?? looks[0].look} sketch={preset.sketch}
            duration={preset.durationMs} format={preset.vertical ? '9:16' : '16:9'} label="Как будет выглядеть" /></div>}
          {preset.fields?.map(field => field.type === 'choice' ? <label key={field.key}>{field.label}<select name={field.key} defaultValue={field.options[0]} disabled={busy}>
            {field.options.map((option, index) => <option key={option} value={option}>{field.titles[index]}</option>)}</select></label> : field.type === 'lines' ? <label key={field.key}>{field.label}<textarea name={field.key} required rows={field.max}
            disabled={busy} placeholder={graphic.example[field.key].join('\n')} /></label> : field.type === 'image' ? <div className="preset-image-field" key={field.key}>
            <label>{field.label}<select name={field.key} required={field.required} disabled={busy || picking}
              value={selected[field.key] ?? ''} onChange={event => setSelected(current => ({ ...current, [field.key]: event.target.value }))}>
              <option value="">Выбери файл</option>
              {images.map(asset => <option key={asset.id} value={asset.id}>{asset.path}</option>)}
            </select></label>
            {pickImage && <button type="button" onClick={() => addImage(field.key)} disabled={busy || picking}>Добавить из общей папки</button>}
            {!pickImage && !images.length && <p>В этой версии пока нет изображений. Добавь файл в настольной студии.</p>}
          </div> : <label key={field.key}>{field.label}<input name={field.key} required={field.required}
            type={['number', 'zoom'].includes(field.type) ? 'number' : 'text'} maxLength={field.max && field.type === 'text' ? field.max : field.key === 'text' ? 200 : 100}
            step="any" disabled={busy || picking} placeholder={field.type === 'point' ? '37.62 55.75' :
              field.type === 'anchor' ? '0.5 0.5' : graphic && graphic.example[field.key] !== undefined ? [graphic.example[field.key]].flat().join(' ') :
              field.type === 'series' ? '10 25 40' : undefined} /></label>)}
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
        <button className="primary-button" disabled={busy || picking || !enoughTime}>{busy ? 'Отправляем…' : 'Применить и собрать'}</button>
      </div>
    </form>
  </dialog>
}
