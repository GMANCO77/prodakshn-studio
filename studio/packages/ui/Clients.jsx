import { useEffect, useRef, useState } from 'react'
import { ownFamily } from '../contracts/looks.mjs'
import { icon, icons } from './parts.jsx'
import { forgetClientFiles, useClientFiles, useClientFonts } from './client-files.mjs'
import { Markdown } from './Markdown.jsx'
import { LookCard, startStyle } from './Presets.jsx'
import { ScenePreview } from './ScenePreview.jsx'
import { failureText } from './StyleEditor.jsx'

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
export const clientHref = name => '#/clients' + (name ? '/' + encodeURIComponent(name) : '')
const megabytes = size => size < 1024 ** 2 ? Math.max(1, Math.round(size / 1024)) + ' КБ' : (size / 1024 ** 2).toFixed(size < 10 * 1024 ** 2 ? 1 : 0).replace('.', ',') + ' МБ'
const count = (value, one, few, many) => {
  const [tens, last] = [value % 100, value % 10]
  return value + ' ' + (last === 1 && tens !== 11 ? one : last > 1 && last < 5 && (tens < 12 || tens > 14) ? few : many)
}
// Ролик клиента узнаём по имени в названии проекта: «Wave — Камала».
const words = text => text.toLowerCase().replaceAll('ё', 'е').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
export const reelsOf = (name, projects) => {
  const wanted = words(name)
  return projects.filter(project => wanted.length > 0 && wanted.every(word => words(project.title).includes(word)))
}

// Папки клиентов и стили с полки: стиль без папки — тоже клиент.
function join(folders, shelf) {
  const all = folders.map(folder => ({ ...folder, styles: [] }))
  for (const style of shelf) {
    let client = all.find(item => same(item.name, style.client))
    if (!client) all.push(client = { name: style.client, rules: '', groups: [], styles: [] })
    client.styles.push(style)
  }
  return all.sort((a, b) => a.name.localeCompare(b.name, 'ru'))
}

export function Clients({ bridge, name, projects }) {
  const [clients, setClients] = useState(null)
  const [error, setError] = useState('')
  const read = () => Promise.all([bridge.clients.list(), bridge.styleShelf()]).then(([folders, shelf]) => { setClients(join(folders, shelf)); setError('') })
    .catch(failure => { setError(failureText(failure)); setClients(current => current ?? []) })
  // Файлы могли положить прямо в папку на Диске: вернулся в окно — список свежий.
  useEffect(() => { read(); addEventListener('focus', read); return () => removeEventListener('focus', read) }, [])
  useEffect(() => { scrollTo(0, 0) }, [name])
  if (!clients) return <section className="page"><p role="status">Открываем клиентов…</p></section>
  const client = name && clients.find(item => same(item.name, name))
  if (client) return <Client key={client.name} client={client} bridge={bridge} projects={reelsOf(client.name, projects)} onChange={read} />
  return <ClientList clients={clients} bridge={bridge} projects={projects} error={error} missing={name} onChange={read} />
}

const logoOf = client => {
  const files = client.groups.find(group => same(group.title, 'Логотип'))?.files.filter(file => file.kind === 'image') ?? []
  return files.find(file => /т[её]мн|dark/i.test(file.path)) ?? files[0]
}
// Плитка клиента — его цвета и логотип: по ней узнают клиента, а не по названию в списке.
function Plate({ client }) {
  const logo = logoOf(client)
  const look = client.styles[0]?.look
  const url = useClientFiles(logo ? [logo.path] : [], 640)
  useClientFonts(look?.fontFile ? [look.fontFile] : [])
  const picture = logo && url(logo.path)
  return <span className="client-plate" style={look && { background: look.colors.ink, color: look.colors.text, '--accent': look.colors.accent }}>
    {picture ? <img src={picture} alt="" /> : <b style={look?.fontFile ? { fontFamily: '"' + ownFamily(look.fontFile) + '"' } : undefined}>{client.name}</b>}
  </span>
}

function ClientList({ clients, bridge, projects, error, missing, onChange }) {
  const [naming, setNaming] = useState(false)
  const [failure, setFailure] = useState('')
  async function create(event) {
    event.preventDefault()
    const title = new FormData(event.currentTarget).get('name').trim()
    try {
      await bridge.clients.create(title)
      await onChange()
      location.hash = clientHref(title)
    } catch (problem) { setFailure(failureText(problem)) }
  }
  return <section className="page" aria-labelledby="clients-title">
    <header className="page-head">
      <div><h1 id="clients-title">Клиенты</h1><p>Стиль, правила и файлы каждого клиента. Нейросеть берёт их, когда в задании есть его имя.</p></div>
      {!naming && <button type="button" className="primary-button" onClick={() => setNaming(true)}>{icon(icons.add, 16)}Новый клиент</button>}
    </header>
    {naming && <form className="client-new" onSubmit={create}>
      <label>Имя клиента<input name="name" autoFocus required maxLength={60} placeholder="Кофейня Зерно" onChange={() => setFailure('')} /></label>
      <button className="primary-button">Создать</button>
      <button type="button" className="outline-button" onClick={() => { setNaming(false); setFailure('') }}>Отмена</button>
      {failure && <p className="error" role="alert">{failure}</p>}
    </form>}
    {missing && <p className="notice">Клиента «{missing}» нет в общей папке.</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {clients.length ? <ul className="client-grid">{clients.map(client => {
      const files = client.groups.reduce((sum, group) => sum + group.files.length, 0)
      const reels = reelsOf(client.name, projects).length
      return <li key={client.name}><a className="client-card" href={clientHref(client.name)}>
        <Plate client={client} />
        <strong>{client.name}</strong>
        <small>{[client.styles.length ? count(client.styles.length, 'стиль', 'стиля', 'стилей') : 'без стиля', client.rules && 'правила', files && count(files, 'файл', 'файла', 'файлов'),
          reels && count(reels, 'ролик', 'ролика', 'роликов')].filter(Boolean).join(', ')}</small>
      </a></li>
    })}</ul> : !error && <p>Пока никого. Нажми «Новый клиент»: появится папка, куда складывают логотип, шрифты и картинки.</p>}
  </section>
}

function Client({ client, bridge, projects, onChange }) {
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)
  async function attempt(action) {
    setBusy(true)
    setMessage(null)
    try { await action() } catch (failure) { setMessage({ bad: true, text: failureText(failure) }) }
    setBusy(false)
  }
  const add = group => attempt(async () => {
    const result = await bridge.clients.add(client.name, group)
    if (!result) return
    forgetClientFiles()
    await onChange()
    setMessage({ text: result.added ? 'Добавлено: ' + count(result.added, 'файл', 'файла', 'файлов') + '.' : 'Эти файлы уже есть у клиента.' })
  })
  const edit = style => { startStyle({ client: client.name, style }); location.hash = '#/presets' }
  const graphics = client.styles.flatMap(style => style.graphics.map(sketch => ({ sketch, look: style.look })))
  const notes = client.styles.flatMap(style => style.notes)
  return <section className="page client-page" aria-labelledby="client-title">
    <header className="page-head">
      <div className="client-title"><Plate client={client} /><h1 id="client-title">{client.name}</h1></div>
      <div className="page-actions">
        <a className="outline-button" href={clientHref()}>Все клиенты</a>
        <button type="button" className="outline-button" disabled={busy} onClick={() => attempt(() => bridge.clients.openFolder(client.name))}>Открыть папку</button>
        <button type="button" className="primary-button" disabled={busy} onClick={() => add()}>{icon(icons.add, 16)}Добавить файлы</button>
      </div>
    </header>
    <div role="status" className="live-region">{message && <p className={'notice' + (message.bad ? ' error' : '')}>{message.text}</p>}</div>

    <h2 className="section-title">Стиль</h2>
    {client.styles.length > 0 ? <div className="look-grid">{client.styles.map(style => <LookCard key={style.look.name} title={style.look.name} look={style.look}
      use={style.reels.length ? 'Роликов на нём: ' + style.reels.length : 'Роликов на нём ещё не было'} onChoose={() => edit(style)} label="Настроить стиль">
      <button type="button" className="outline-button" onClick={() => edit(style)}>{icon(icons.settings, 16)}Настроить</button>
    </LookCard>)}</div> : <div className="client-empty"><p>Стиля ещё нет: ролики выйдут в готовом стиле студии.</p>
      <button type="button" className="outline-button" onClick={() => edit()}>{icon(icons.add, 16)}Создать стиль</button></div>}

    {graphics.length > 0 && <>
      <h2 className="section-title">Заготовки</h2>
      <p className="preset-hint">Слова и картинку в них нейросеть меняет под каждый ролик.</p>
      <div className="graphic-grid">{graphics.map(({ sketch, look }) => <article className="graphic-card" key={look.name + sketch.name}>
        <ScenePreview look={look} sketch={sketch} duration={3000} label={'Заготовка: ' + sketch.name} /><h3>{sketch.name}</h3></article>)}</div>
    </>}

    <Rules client={client} notes={notes} bridge={bridge} onChange={onChange} />

    {projects.length > 0 && <>
      <h2 className="section-title">Ролики в студии</h2>
      <ul className="client-reels">{projects.map(project => <li key={project.id}><a href={'#/' + project.id}>{project.title}</a></li>)}</ul>
    </>}

    <h2 className="section-title">Файлы</h2>
    {client.groups.length ? client.groups.map(group => <Files key={group.title} group={group} bridge={bridge} busy={busy} onAdd={() => add(group.title === 'Без папки' ? undefined : group.title)} />) :
      <p>Файлов нет. Нажми «Добавить файлы»: логотип, шрифты, картинки, звуки и музыка разложатся по папкам.</p>}
  </section>
}

function Rules({ client, notes, bridge, onChange }) {
  const [draft, setDraft] = useState(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const long = client.rules.length > 1600
  async function save(event) {
    event.preventDefault()
    try {
      await bridge.clients.saveRules(client.name, draft)
      await onChange()
      setDraft(null)
      setError('')
    } catch (failure) { setError(failureText(failure)) }
  }
  return <>
    <div className="client-section"><h2 className="section-title">Правила</h2>
      {!draft && <button type="button" className="quiet" onClick={() => setDraft({ before: client.rules, text: client.rules })}>{client.rules ? 'Изменить' : 'Написать'}</button>}</div>
    {notes.length > 0 && <div className="client-notes"><h3>Коротко для нейросети</h3>
      <ul className="client-rules">{notes.map(note => <li key={note}>{note}</li>)}</ul></div>}
    {draft ? <form className="client-rules-form" onSubmit={save}>
      <label>Правила целиком<textarea rows={22} value={draft.text} onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="page-actions"><button className="primary-button">Сохранить правила</button>
        <button type="button" className="outline-button" onClick={() => { setDraft(null); setError('') }}>Отмена</button></div>
    </form> : client.rules ? <div className={'client-document' + (long && !open ? ' folded' : '')}>
      <div inert={long && !open ? true : undefined}><Markdown text={client.rules} /></div>
      {long && <button type="button" className="outline-button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Свернуть' : 'Показать целиком'}</button>}
    </div> : !notes.length && <p>Правил ещё нет. Напиши их здесь или добавь готовый файл .md.</p>}
  </>
}

function Files({ group, bridge, busy, onAdd }) {
  const [all, setAll] = useState(false)
  const [playing, setPlaying] = useState(null)
  const player = useRef(null)
  // Картинки занимают мало места, строки со звуками — много.
  const shownAtOnce = group.files.some(file => ['image', 'font'].includes(file.kind)) ? 12 : 5
  const files = all ? group.files : group.files.slice(0, shownAtOnce)
  const url = useClientFiles(files.filter(file => file.kind === 'image').map(file => file.path), 320)
  useClientFonts(files.filter(file => file.kind === 'font').map(file => file.path))
  useEffect(() => () => player.current?.pause(), [])
  async function play(file) {
    player.current?.pause()
    if (playing === file.path) { setPlaying(null); return }
    setPlaying(file.path)
    try {
      const sound = player.current = new Audio(await bridge.clients.file(file.path))
      sound.onended = () => setPlaying(null)
      await sound.play()
    } catch { setPlaying(null) }
  }
  const tiles = files.filter(file => ['image', 'font'].includes(file.kind))
  const rows = files.filter(file => !['image', 'font'].includes(file.kind))
  return <section className="client-files" aria-label={group.title}>
    <div className="client-section"><h3>{group.title}<small>{group.files.length}</small></h3>
      <button type="button" className="quiet" disabled={busy} aria-label={'Добавить в папку «' + group.title + '»'} onClick={onAdd}>Добавить</button></div>
    {tiles.length > 0 && <ul className="client-tiles">{tiles.map(file => <li key={file.path} title={file.path.split('/').slice(3).join('/')}>
      <span className="client-tile">{file.kind === 'font' ? <b style={{ fontFamily: '"' + ownFamily(file.path) + '"' }}>Привет</b> :
        url(file.path) && <img src={url(file.path)} alt={file.name} loading="lazy" />}</span>
      <small>{file.name}</small></li>)}</ul>}
    {rows.length > 0 && <ul className="client-rows">{rows.map(file => <li key={file.path}>
      {file.kind === 'sound' ? <button type="button" className="icon-button" data-sound="none" aria-label={(playing === file.path ? 'Остановить: ' : 'Послушать: ') + file.name} onClick={() => play(file)}>
        {icon(playing === file.path ? icons.pause : icons.play, 16)}</button> : <span className="client-kind">{icon(file.kind === 'video' ? icons.film : icons.files, 16)}</span>}
      <span>{file.name}{file.folder && <small>{file.folder}</small>}</span><small>{megabytes(file.size)}</small></li>)}</ul>}
    {group.files.length > shownAtOnce && <button type="button" className="quiet" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? 'Свернуть' : 'Показать все: ' + group.files.length}</button>}
  </section>
}
