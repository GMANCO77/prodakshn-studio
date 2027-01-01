import { useState } from 'react'
import { Brand, BuildBar, catalogHref, icon, icons, onlineWorkers } from './parts.jsx'
import { dollars } from './model.mjs'
import { AboutStudio } from './AboutStudio.jsx'
import { LocalBuilder } from './LocalBuilder.jsx'
import { soundOn, switchSound } from './sounds.mjs'
import { Button, LensBar, LensLabel, LensMark, lensItem, Popover } from './glass.jsx'

const styleGuide = 'https://github.com/GMANCO77/prodakshn-studio/blob/main/docs/styles.md'

// current: { view: 'home' | 'project' | 'trash' | 'presets' | 'clients' | 'usage' | 'diagnostics' | 'workshop', projectId, revisionId }
// Everyday sections stand in the bar; rare ones and the account wait behind the name.
export function TopBar({ data, current, sync, money, onSettings, onSignOut, bridge, appInfo }) {
  const [sound, setSound] = useState(soundOn)
  const trashCount = (data.trash ?? []).length
  const name = data.displayName ?? 'Студия'
  const link = (view, href, label, extra) => <a href={href} aria-current={current.view === view ? 'page' : undefined}>{label}{extra}</a>

  const section = current.view === 'project' ? 'home' : current.view
  const sections = [
    ['home', '#/', 'Ролики'],
    ['presets', catalogHref(current.projectId, current.revisionId), 'Стили и приёмы'],
    bridge?.clients && ['clients', '#/clients', 'Клиенты'],
    bridge?.workshop && ['workshop', '#/workshop', 'Мастерская']
  ].filter(Boolean)

  return <header className="topbar">
    <Brand />
    <LensBar as="nav" aria-label="Разделы" className="topbar-sections" value={section}>
      {sections.map(([view, href, label]) => <a key={view} href={href} className={lensItem}
        aria-current={current.view === view ? 'page' : section === view ? 'true' : undefined}>
        {section === view && <LensMark />}<LensLabel>{label}</LensLabel></a>)}
    </LensBar>
    <div className="topbar-side">
      <Popover label={<Builders data={data} sync={sync} />} title="Сборщики" place={current}>
        <BuilderList data={data} sync={sync} />
        {bridge?.builderStatus && <LocalBuilder bridge={bridge} expected={data.expectedEngineRelease} />}
      </Popover>
      <Button square role="switch" aria-checked={sound} aria-label="Звуки кнопок" data-sound="none"
        title={sound ? 'Звуки кнопок включены' : 'Звуки кнопок выключены'} onClick={() => setSound(switchSound())}
        icon={icon(sound ? icons.sound : icons.soundOff, 18)} />
      <Popover title="Меню" place={current} label={<>
        <span className="avatar" aria-hidden="true">{name.trim().charAt(0).toLocaleUpperCase('ru-RU')}</span>
        <span className="identity-name">{name}</span></>}>
        <nav aria-label="Ещё" className="menu-links">
          {link('trash', '#/trash', 'Корзина', trashCount > 0 && <span className="menu-count">{trashCount}</span>)}
          {data.usageEnabled && link('usage', '#/usage', 'Расходы и место', money && <span className="menu-count">{dollars(money.left)}</span>)}
          {data.diagnosticsEnabled && link('diagnostics', '#/diagnostics', 'Диагностика')}
          <a target="_blank" rel="noreferrer" href={styleGuide}>Справочник стилей</a>
        </nav>
        <div className="menu-actions">
          {bridge && <button type="button" className="outline-button" onClick={onSettings}>Настройки</button>}
          <button type="button" className="outline-button" onClick={onSignOut}>Выйти</button>
        </div>
        <AboutStudio appInfo={appInfo} />
      </Popover>
    </div>
  </header>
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
