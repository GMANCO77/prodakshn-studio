import { useEffect, useId, useRef, useState } from 'react'
import { Brand, BuildBar, catalogHref, icon, icons, onlineWorkers } from './parts.jsx'
import { dollars } from './model.mjs'
import { AboutStudio } from './AboutStudio.jsx'
import { LocalBuilder } from './LocalBuilder.jsx'
import { soundOn, switchSound } from './sounds.mjs'

const labOrigin = 'https://library.example.invalid'

// current: { view: 'home' | 'project' | 'trash' | 'presets' | 'clients' | 'usage' | 'diagnostics' | 'workshop', projectId, revisionId }
// Everyday sections stand in the bar; rare ones and the account wait behind the name.
export function TopBar({ data, current, sync, money, onSettings, onSignOut, bridge, appInfo }) {
  const [sound, setSound] = useState(soundOn)
  const trashCount = (data.trash ?? []).length
  const name = data.displayName ?? 'Студия'
  const link = (view, href, label, extra) => <a href={href} aria-current={current.view === view ? 'page' : undefined}>{label}{extra}</a>

  return <header className="topbar">
    <Brand />
    <nav aria-label="Разделы" className="topbar-sections">
      <a href="#/" aria-current={current.view === 'home' ? 'page' : current.view === 'project' ? 'true' : undefined}>Ролики</a>
      {link('presets', catalogHref(current.projectId, current.revisionId), 'Стили и приёмы')}
      {bridge?.clients && link('clients', '#/clients', 'Клиенты')}
      {bridge?.workshop && link('workshop', '#/workshop', 'Мастерская')}
    </nav>
    <div className="topbar-side">
      <Menu className="builders-menu" label={<Builders data={data} sync={sync} />} title="Сборщики" place={current}>
        <BuilderList data={data} sync={sync} />
        {bridge?.builderStatus && <LocalBuilder bridge={bridge} expected={data.expectedEngineRelease} />}
      </Menu>
      <button type="button" className="icon-button" role="switch" aria-checked={sound} aria-label="Звуки кнопок" data-sound="none"
        title={sound ? 'Звуки кнопок включены' : 'Звуки кнопок выключены'} onClick={() => setSound(switchSound())}>
        {icon(sound ? icons.sound : icons.soundOff, 18)}</button>
      <Menu className="account-menu" title="Меню" place={current} label={<>
        <span className="avatar" aria-hidden="true">{name.trim().charAt(0).toLocaleUpperCase('ru-RU')}</span>
        <span className="identity-name">{name}</span></>}>
        <nav aria-label="Ещё" className="menu-links">
          {link('trash', '#/trash', 'Корзина', trashCount > 0 && <span className="menu-count">{trashCount}</span>)}
          {data.usageEnabled && link('usage', '#/usage', 'Расходы и место', money && <span className="menu-count">{dollars(money.left)}</span>)}
          {data.diagnosticsEnabled && link('diagnostics', '#/diagnostics', 'Диагностика')}
          <a target="_blank" rel="noreferrer" href={labOrigin}>Библиотека Production Lab</a>
        </nav>
        <div className="menu-actions">
          {bridge && <button type="button" className="outline-button" onClick={onSettings}>Настройки</button>}
          <button type="button" className="outline-button" onClick={onSignOut}>Выйти</button>
        </div>
        <AboutStudio appInfo={appInfo} />
      </Menu>
    </div>
  </header>
}

// Closes on a click outside, on Escape and after moving to another screen.
function Menu({ className, label, title, place, children }) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  const button = useRef(null)
  const id = useId()
  useEffect(() => setOpen(false), [place.view, place.projectId, place.revisionId])
  useEffect(() => {
    if (!open) return
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false) }
    const key = event => { if (event.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key) }
  }, [open])
  return <div className={'menu ' + className} ref={root}>
    <button type="button" className="menu-button" ref={button} aria-expanded={open} aria-controls={id} title={title}
      onClick={() => setOpen(value => !value)}>{label}{icon(icons.down, 14)}</button>
    {open && <div className="menu-panel" id={id}>{children}</div>}
  </div>
}

function builderStates({ workers, jobs, revisions = [], projects = [] }) {
  const online = onlineWorkers(workers)
  const running = jobs.filter(job => job.state === 'running')
  return workers.map(worker => {
    const live = online.includes(worker)
    const job = live ? running.find(item => item.worker_name === worker.name) : null
    const busy = Boolean(job), percent = job?.percent
    const project = job && projects.find(item => item.id === revisions.find(revision => revision.id === job.revision_id)?.project_id)
    return { key: worker.id ?? worker.name, name: worker.name, tone: busy ? 'busy' : live ? 'live' : '', state: busy ? 'собирает' + (Number.isFinite(percent) ? ' ' + percent + '%' : '') : live ? 'готов' : 'не в сети', job, percent, title: project?.title }
  })
}

// In the bar: one line that answers «соберётся ли сейчас ролик».
function Builders({ data, sync }) {
  if (sync !== 'ready') return <><i className={sync === 'offline' ? 'dot bad' : 'dot'} /><span>{sync === 'offline' ? 'Нет связи со студией' : 'Подключаемся…'}</span></>
  const states = builderStates(data)
  const live = states.filter(item => item.tone)
  if (!live.length) return <><i className="dot" /><span>Сборщики не в сети</span></>
  return live.map(item => <span key={item.key} className="builder-chip"><i className={'dot ' + item.tone} /><span>{item.name} {item.state}</span></span>)
}

// In the menu: every builder on its own line, so it is clear which computer is working and which is switched off.
function BuilderList({ data, sync }) {
  const queued = data.jobs.filter(job => job.state === 'queued').length
  if (sync !== 'ready') return <p className="builders-queue">{sync === 'offline' ? 'Нет связи со студией.' : 'Подключаемся к студии…'}</p>
  return <section className="builders" aria-label="Сборщики">
    {data.workers.length === 0 && <p>Сборщиков пока нет</p>}
    {builderStates(data).map(item => <p key={item.key}><i className={'dot ' + item.tone} />
      <span className="builder-name">{item.name}</span><span className="builder-state">{item.state}</span>
      {item.job && <span className="builder-job"><span>{item.title ?? 'Ролик'}{item.job.profile === 'final' ? ', финал' : ''}</span>
        <BuildBar percent={item.percent} /></span>}</p>)}
    {queued > 0 && <p className="builders-queue">В очереди: {queued}</p>}
  </section>
}
