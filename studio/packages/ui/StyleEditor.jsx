import { useEffect, useMemo, useRef, useState } from 'react'
import { fonts, lookRemarks, looks, ownFamily } from '../contracts/looks.mjs'
import { findGraphic, sketchOf } from '../contracts/graphics.mjs'
import { ScenePreview, useFonts } from './ScenePreview.jsx'
import { useClientFonts } from './client-files.mjs'

// Стиль руками: те же настройки, что правит нейросеть, но словами и с живым примером рядом.
const colorFields = [['accent', 'Главный', 'плашки, значки, графики'], ['accent2', 'Второй', 'подложки и мелкие детали'],
  ['paper', 'Фон графики', 'на чём стоят заголовки'], ['ink', 'Буквы на фоне', 'заголовки и подписи'], ['text', 'Буквы на видео', 'поверх кадра и затемнения']]
const colorTitles = Object.fromEntries(colorFields.map(([key, title]) => [key, title]))
const weights = [[400, 'Обычные'], [700, 'Жирные'], [900, 'Самые жирные']]
const cases = [['normal', 'Как в тексте'], ['upper', 'ЗАГЛАВНЫЕ']]
const plates = [['solid', 'Прямая'], ['pill', 'Круглая'], ['outline', 'Рамка'], ['torn', 'Рваная бумага'], ['marker', 'Маркер'], ['underline', 'Подчёркивание'], ['none', 'Без плашки']]
const textures = [['none', 'Гладкий'], ['paper', 'Бумага'], ['grain', 'Зерно'], ['grid', 'Сетка'], ['dots', 'Точки']]
const motions = [['calm', 'Спокойно'], ['snappy', 'Резко'], ['bouncy', 'С отскоком'], ['typed', 'Печатная машинка']]
const backs = [['shadow', 'Тень'], ['outline', 'Обводка'], ['box', 'Плашка'], ['none', 'Ничего']]
const actives = [['none', 'Никак'], ['color', 'Цветом'], ['box', 'Плашкой'], ['scale', 'Крупнее'], ['underline', 'Чертой']]
const enters = [['none', 'Сразу'], ['fade', 'Проявляются'], ['pop', 'Выпрыгивают'], ['rise', 'Поднимаются']]
const frames = [['none', 'Нет'], ['cinema', 'Полосы, как в кино']]

const nearest = (value, options) => options.reduce((best, [option]) => Math.abs(option - value) < Math.abs(best - value) ? option : best, options[0][0])
const shown = value => String(Math.round(value * 100) / 100).replace('.', ',')
const put = (value, [key, ...rest], next) => ({ ...value, [key]: rest.length ? put(value[key], rest, next) : next })
const get = (value, path) => path.reduce((part, key) => part[key], value)
export const failureText = failure => failure.message.replace(/^Error invoking remote method '[^']*': (?:\w+: )?/, '').replace(/^Стиль, name: н/, 'Н')
const lines = text => text.split('\n').map(line => line.trim()).filter(Boolean)
const isReady = name => [...looks.map(item => item.title), 'vox', 'demo'].some(title => title.toLowerCase() === name.trim().toLowerCase())

function Choice({ label, options, value, onChange }) {
  return <fieldset className="style-choice">
    <legend>{label}</legend>
    <div>{options.map(([option, title]) => <button type="button" key={String(option)} aria-pressed={option === value} onClick={() => onChange(option)}>{title}</button>)}</div>
  </fieldset>
}
function Slider({ label, min, max, step, value, unit = '', onChange }) {
  return <label className="style-slider"><span>{label}<output>{shown(value)}{unit}</output></span>
    <input type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))} /></label>
}
function ColorField({ title, use, value, onChange }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const type = raw => {
    setText(raw)
    const clean = raw.trim().replace(/^#?/, '#').toUpperCase()
    if (/^#[0-9A-F]{6}$/.test(clean)) onChange(clean)
  }
  return <div className="style-color">
    <input type="color" aria-label={title + ': выбрать цвет'} value={value} onChange={event => onChange(event.target.value.toUpperCase())} />
    <label>{title}<small>{use}</small>
      <input value={text} maxLength={7} spellCheck="false" autoComplete="off" onChange={event => type(event.target.value)} onBlur={() => setText(value)} /></label>
  </div>
}
// own — файлы шрифтов клиента. В стиле один свой шрифт: выбрал другой файл — он встанет везде, где стоял прежний.
function FontField({ label, value, own, file, onChange, onOwn }) {
  return <fieldset className="style-choice style-fonts">
    <legend>{label}</legend>
    <div>{own.map(font => <button type="button" key={font.path} aria-pressed={value === 'own' && file === font.path} onClick={() => onOwn(font.path)}>
      <b style={{ fontFamily: '"' + ownFamily(font.path) + '"' }}>Привет</b><small>{font.name}</small></button>)}
      {Object.entries(fonts).filter(([key]) => key !== 'own').map(([key, font]) => <button type="button" key={key} aria-pressed={key === value} onClick={() => onChange(key)}>
      <b style={{ fontFamily: '"' + font.family + '"' }}>Привет</b><small>{font.title.split(' — ')[0]}</small></button>)}</div>
  </fieldset>
}

// Субтитр в примере — не длиннее, чем «слов сразу»: так виден и сам ползунок.
const speech = 'Приходите в субботу и попробуйте наш новый кофе первыми'.split(' ')
const previewOf = (id, parameters, look, vertical) => {
  const item = findGraphic(id)
  return sketchOf({ presetId: id, parameters: { ...item.example, ...parameters }, startMs: 0, endMs: item.durationMs }, vertical, look)
}

// Новый стиль собирается по шагам: на каждом экране одно решение. Готовый стиль клиента открывается сразу целиком.
const steps = ['Основа', 'Цвета', 'Шрифты', 'Название']
const naming = steps.length - 1

function BaseCard({ item, onChoose }) {
  const [cover, over] = useMemo(() => [previewOf('g-title', { text: 'Открываемся в субботу', sub: 'с девяти утра' }, item.look, true),
    previewOf('g-bars', {}, item.look, true)], [item])
  return <button type="button" className="base-card" onClick={() => onChoose(item)}>
    <span className="base-frames"><ScenePreview look={item.look} sketch={cover} duration={2600} label={'Заголовок в стиле ' + item.title} />
      <ScenePreview look={item.look} sketch={over} duration={2600} label={'График в стиле ' + item.title} /></span>
    <strong>{item.title}</strong><small>{item.use}</small>
  </button>
}

// start: { look, name — какой стиль клиента правим, step — с какого шага начать новый, notes, graphics — его правила и рисунки, drawn — рисунки из открытого ролика }.
export function StyleEditor({ start, bases, format, bridge, canApply, onChange, onClose, onSaved, onRemoved, onApply }) {
  const [origin, setOrigin] = useState(start.origin)
  const [basis, setBasis] = useState(start.basis)
  const [step, setStep] = useState(start.name ? null : start.step)
  const [look, setLook] = useState(start.look)
  const [name, setName] = useState(start.title)
  const [notes, setNotes] = useState(start.notes)
  const [dropped, setDropped] = useState(start.dropped)
  const [takeDrawn, setTakeDrawn] = useState(start.takeDrawn)
  const [asking, setAsking] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef(null)
  useFonts(Object.keys(fonts))
  // Свои шрифты: из папки клиента и тот, что уже стоит в стиле.
  const [clientFonts, setClientFonts] = useState([])
  useEffect(() => {
    if (!start.client) return
    bridge?.clients?.list().then(list => setClientFonts(list.find(item => item.name.toLowerCase() === start.client.toLowerCase())?.groups
      .flatMap(group => group.files).filter(file => file.kind === 'font') ?? [])).catch(() => {})
  }, [])
  const own = clientFonts.some(font => font.path === look.fontFile) || !look.fontFile ? clientFonts :
    [{ path: look.fontFile, name: look.fontFile.split('/').at(-1).replace(/\.\w+$/, '') }, ...clientFonts]
  useClientFonts(own.map(font => font.path))
  const ownFont = key => ({ own, file: look.fontFile, onOwn: path => { setLook(current => ({ ...current, fontFile: path, fonts: { ...current.fonts, [key]: 'own' } })); setError('') } })
  useEffect(() => { heading.current?.focus({ preventScroll: true }); scrollTo(0, 0) }, [step])

  const dirty = JSON.stringify([look, name, notes, dropped]) !== JSON.stringify([origin.look, origin.title, origin.notes, []])
  // Незаконченная правка переживает переход на другой экран.
  useEffect(() => onChange(dirty ? { ...start, origin, basis, step, look, title: name, notes, dropped, takeDrawn } : null),
    [look, name, notes, dropped, takeDrawn, dirty, step, basis])

  const field = (...path) => ({ value: get(look, path), onChange: value => { setLook(current => put(current, path, value)); setError('') } })
  const vertical = ['9:16', '4:5'].includes(format)
  const [cover, over, chart] = useMemo(() => [previewOf('g-title', { text: 'Открываемся в субботу', sub: 'с девяти утра' }, look, vertical),
    previewOf('g-note', { text: 'Первый кофе бесплатно' }, look, vertical), previewOf('g-bars', {}, look, vertical)], [look, vertical])
  const remarks = lookRemarks(look)
  const motion = [look.motion, look.captions.enter, look.captions.active].join()
  const saves = Boolean(bridge?.editStyle)
  const titled = name.trim()
  const badName = titled && isReady(titled) ? 'Так называется готовый стиль. Назови по клиенту.' : ''
  const whole = step === null
  const on = index => whole || step === index

  function choose(item) {
    // Та же основа — просто идём дальше: выбранные цвета остаются.
    if (item.title === basis) { setStep(1); return }
    setLook(item.look)
    setOrigin(current => ({ ...current, look: item.look }))
    setBasis(item.title)
    setStep(1)
  }
  async function attempt(action) {
    setBusy(true)
    setError('')
    try { await action() } catch (failure) { setError(failureText(failure)); setBusy(false) }
  }
  function submit(event) {
    event.preventDefault()
    if (!whole && step < naming) { setStep(step + 1); return }
    if (busy || badName) return
    const value = { ...look, name: titled }
    if (!saves) { onApply(value); return }
    attempt(async () => {
      const saved = await bridge.editStyle({ name: start.name, client: start.client, look: value, notesBefore: lines(origin.notes), notes: lines(notes),
        dropGraphics: dropped, graphics: takeDrawn ? start.drawn : [] })
      onSaved(saved)
    })
  }

  const leave = <button type="button" className="outline-button" disabled={busy} onClick={() => dirty && asking !== 'leave' ? setAsking('leave') : onClose()}>
    {asking === 'leave' && dirty ? 'Точно выйти без сохранения?' : 'К стилям'}</button>
  const head = <header className="page-head">
    <div>
      <h1 ref={heading} tabIndex={-1}>{whole ? 'Стиль «' + start.name + '»' : 'Новый стиль'}</h1>
      <p>{whole ? 'Готовые ролики не изменятся, пока не поставишь в них стиль заново.' : step === 0 ? 'Выбери, на что он будет похож. Дальше поменяешь цвета и шрифты.' :
        'За основу взят «' + basis + '». Он сам не изменится.'}</p>
    </div>
    {leave}
  </header>
  const path = !whole && <ol className="style-steps">{steps.map((title, index) => <li key={title}>
    <button type="button" aria-current={index === step ? 'step' : undefined} disabled={index > step} onClick={() => setStep(index)}><b>{index + 1}</b>{title}</button></li>)}</ol>

  if (step === 0) return <div className="style-choose">
    {head}{path}
    <div className="base-grid">{bases.map(item => <BaseCard key={item.id} item={item} onChoose={choose} />)}</div>
  </div>

  return <form className="style-editor" onSubmit={submit}>
    {head}{path}

    <div className={'style-stage' + (vertical ? '' : ' wide')}>
      <div className="style-frames" key={motion}>
        <ScenePreview look={look} sketch={cover} duration={2600} format={format} label="Заголовок в этом стиле" />
        <ScenePreview look={look} sketch={over} caption={speech.slice(0, look.captions.words).join(' ')} duration={2600} format={format} label="Плашка и субтитры в этом стиле" />
        <ScenePreview look={look} sketch={chart} duration={2600} format={format} label="График в этом стиле" />
      </div>
      <p className="preset-hint">Наведи на кадр, чтобы посмотреть движение.</p>
      <div role="status" className="style-remarks">{remarks.length > 0 && <ul>{remarks.map(remark => <li key={remark}>{remark}</li>)}</ul>}</div>
    </div>

    <div className="style-settings">
      {on(3) && <section>{!whole && <h2>Как назвать</h2>}
        <label className="style-name">Название
          <input value={name} maxLength={60} required placeholder="Кофейня Зерно" onChange={event => { setName(event.target.value); setError('') }}
            aria-invalid={Boolean(badName)} aria-describedby="style-name-hint" />
          <small id="style-name-hint">{badName || 'По клиенту: нейросеть найдёт стиль по имени в задании.'}</small></label>
      </section>}

      {on(1) && <section><h2>Цвета</h2>
        {!whole && <p className="preset-hint">Начни с главного. Нажми на цветной квадрат или впиши код цвета клиента.</p>}
        <div className="style-colors">{colorFields.map(([key, title, use]) => <ColorField key={key} title={title} use={use} {...field('colors', key)} />)}</div>
      </section>}

      {on(2) && <section><h2>Шрифты</h2>
        <FontField label="Заголовки" {...field('fonts', 'head')} {...ownFont('head')} />
        <FontField label="Текст и подписи" {...field('fonts', 'body')} {...ownFont('body')} />
        <Slider label="Размер субтитров" min={3.5} max={14} step={0.1} {...field('captions', 'size')} />
      </section>}

      {on(3) && <details className="style-more">
        <summary>Ещё настройки: субтитры, плашки, движение</summary>
        <div className="style-settings">
          <section><h2>Заголовки</h2>
            <Choice label="Толщина" options={weights} {...field('headWeight')} value={nearest(look.headWeight, weights)} />
            <Choice label="Буквы" options={cases} {...field('headCase')} />
            <Choice label="Наклон" options={[[false, 'Прямые'], [true, 'Курсив']]} {...field('headItalic')} />
            <Choice label="Выравнивание" options={[['left', 'По левому краю'], ['center', 'По центру']]} {...field('align')} />
            <Slider label="Размер графики" min={0.7} max={1.6} step={0.05} unit="×" {...field('scale')} />
          </section>
          <section><h2>Субтитры</h2>
            <Choice label="Чем писать" options={[['body', 'Шрифтом текста'], ['head', 'Шрифтом заголовков']]} {...field('captions', 'font')} />
            <Slider label="Слов сразу, не больше" min={1} max={10} step={1} {...field('captions', 'words')} />
            <Choice label="Толщина" options={weights} {...field('captions', 'weight')} value={nearest(look.captions.weight, weights)} />
            <Choice label="Буквы" options={cases} {...field('captions', 'case')} />
            <Choice label="Под буквами" options={backs} {...field('captions', 'back')} />
            <Swatches label="Цвет букв" colors={look.colors} {...field('captions', 'color')} />
            <Choice label="Выделять слово, которое звучит" options={actives} {...field('captions', 'active')} />
            {['color', 'box', 'underline'].includes(look.captions.active) && <Swatches label="Цвет выделения" colors={look.colors} {...field('captions', 'activeColor')} />}
            <Choice label="Как появляются" options={enters} {...field('captions', 'enter')} />
          </section>
          <section><h2>Плашки и фон</h2>
            <Choice label="Плашка под текстом" options={plates} {...field('plate')} />
            <Slider label="Скругление углов" min={0} max={8} step={0.1} {...field('radius')} />
            <Slider label="Наклон плашек" min={0} max={8} step={0.5} unit="°" {...field('tilt')} />
            <Slider label="Толщина линий" min={0.1} max={4} step={0.05} {...field('line')} />
            <Choice label="Линии" options={[[false, 'Ровные'], [true, 'Как от руки']]} {...field('rough')} />
            <Choice label="Фон графики" options={textures} {...field('texture')} />
            <Choice label="Рамка кадра" options={frames} {...field('frame')} />
          </section>
          <section><h2>Движение</h2>
            <Choice label="Как двигается графика" options={motions} {...field('motion')} />
          </section>
        </div>
      </details>}

      {on(3) && saves && <section><h2>Правила для нейросети</h2>
        <label>Если есть. Каждое с новой строки
          <textarea rows={Math.min(12, Math.max(3, notes.split('\n').length + 1))} value={notes} onChange={event => { setNotes(event.target.value); setError('') }}
            placeholder={'Без красного\nЦены всегда крупно'} /></label>
        <p className="preset-hint">Она прочитает их перед каждым роликом этого клиента.</p>
      </section>}

      {on(3) && saves && (start.graphics.length > 0 || start.drawn.length > 0) && <section><h2>Рисунки клиента</h2>
        {start.graphics.length > 0 && <div className={'graphic-grid' + (vertical ? '' : ' wide')}>{start.graphics.map(sketch => {
          const gone = dropped.includes(sketch.name)
          return <article className={'graphic-card' + (gone ? ' gone' : '')} key={sketch.name}>
            <ScenePreview look={look} sketch={sketch} duration={3000} format={vertical ? '9:16' : '16:9'} label={'Рисунок клиента: ' + sketch.name} />
            <h3>{sketch.name}</h3>
            <button type="button" className="quiet" onClick={() => setDropped(list => gone ? list.filter(item => item !== sketch.name) : [...list, sketch.name])}>
              {gone ? 'Оставить' : 'Убрать'}</button>
          </article>
        })}</div>}
        {start.drawn.length > 0 && <label className="style-take"><input type="checkbox" checked={takeDrawn} onChange={event => setTakeDrawn(event.target.checked)} />
          Добавить рисунки из открытого ролика: {start.drawn.map(sketch => sketch.name).join(', ')}</label>}
      </section>}

      <footer className="style-actions">
        {error && <p role="alert" className="error">{error}</p>}
        {!whole && <button type="button" className="outline-button" disabled={busy} onClick={() => setStep(step - 1)}>Назад</button>}
        {!whole && step < naming ? <button className="primary-button">Дальше: {steps[step + 1].toLowerCase()}</button> :
          <button className="primary-button" disabled={busy || Boolean(badName) || (!saves && !canApply)}>{busy ? 'Сохраняем…' : saves ? 'Сохранить стиль' : 'Поставить в ролик'}</button>}
        {whole && dirty && <button type="button" className="outline-button" disabled={busy} onClick={() => {
          setLook(origin.look); setName(origin.title); setNotes(origin.notes); setDropped([]); setError(''); setAsking(null) }}>Вернуть как было</button>}
        {start.name && <button type="button" className="quiet danger-link" disabled={busy} onBlur={() => setAsking(null)}
          onClick={() => asking === 'remove' ? attempt(async () => onRemoved(await bridge.removeStyle(start.name))) : setAsking('remove')}>
          {asking === 'remove' ? 'Точно убрать «' + start.name + '»?' : 'Убрать стиль'}</button>}
        {!saves && on(3) && <p className="preset-hint">Сохранить стиль для клиента можно в программе Studio.</p>}
      </footer>
    </div>
  </form>
}

function Swatches({ label, colors, value, onChange }) {
  return <fieldset className="style-choice style-swatches">
    <legend>{label}</legend>
    <div>{colorFields.map(([key]) => <button type="button" key={key} aria-pressed={key === value} onClick={() => onChange(key)}>
      <i style={{ background: colors[key] }} />{colorTitles[key]}</button>)}</div>
  </fieldset>
}
