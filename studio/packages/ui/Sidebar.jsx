import { useEffect, useState } from 'react'
import { filterProjects, projectStatus } from './model.mjs'
import { Brand, catalogHref, icon, icons, onlineWorkers } from './parts.jsx'
import { AboutStudio } from './AboutStudio.jsx'
import { LocalBuilder } from './LocalBuilder.jsx'

const labOrigin = 'https://library.example.invalid'

// current: { view: 'home' | 'project' | 'trash' | 'presets', projectId, revisionId }
// On a narrow screen only the brand and the menu button stay; the rest opens under them.
export function Sidebar({ data, current, sync, query, setQuery, busy, onCreate, onSettings, onSignOut, bridge, appInfo }) {
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [current.view, current.projectId, current.revisionId])
  const projects = filterProjects(data.projects, data, 'all', query)
  const trashCount = (data.trash ?? []).length
  const name = data.displayName ?? 'Студия'
  const section = (view, href, label, iconPath, extra) => <a href={href} className={current.view === view ? 'active' : ''}
    aria-current={current.view === view ? 'page' : undefined} onClick={() => setOpen(false)}>
    {icon(iconPath, 17)}<span>{label}</span>{extra}</a>

  return <aside className={open ? 'sidebar open' : 'sidebar'}>
    <div className="sidebar-top">
      <Brand />
      <button type="button" className="menu-button" aria-expanded={open} aria-controls="studio-menu"
        onClick={() => setOpen(value => !value)}>{icon(open ? icons.close : icons.menu, 18)}{open ? 'Закрыть' : 'Меню'}</button>
    </div>
    <div className="sidebar-body" id="studio-menu">
      <nav aria-label="Разделы" className="sidebar-sections">
        {section('home', '#/', 'Все проекты', icons.grid)}
        {section('presets', catalogHref(current.projectId, current.revisionId), 'Стили и приёмы', icons.wand)}
        {bridge?.workshop && section('workshop', '#/workshop', 'Мастерская стилей', icons.film)}
        {section('trash', '#/trash', 'Корзина', icons.trash,
          trashCount > 0 && <span className="sidebar-count">{trashCount}</span>)}
        {data.diagnosticsEnabled && section('diagnostics', '#/diagnostics', 'Диагностика', icons.diagnostics)}
      </nav>
      <div className="sidebar-projects-head">
        <span aria-hidden="true">Проекты</span>
        <button type="button" className="icon-button" title="Новый проект" disabled={busy} onClick={onCreate}>
          {icon(icons.add, 17)}<span className="visually-hidden">Новый проект</span></button>
      </div>
      <label className="sidebar-search">
        <span className="visually-hidden">Поиск проектов</span>
        {icon(icons.search, 15)}
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Найти проект" />
      </label>
      <nav aria-label="Проекты" className="sidebar-projects">
        {projects.map(item => {
          const status = projectStatus(item.id, data)
          const active = current.view === 'project' && item.id === current.projectId
          return <a key={item.id} href={'#/' + item.id} title={item.title} className={active ? 'active' : ''}
            aria-current={active ? 'page' : undefined} onClick={() => setOpen(false)}>
            <span className="sidebar-project-name">{item.title}</span>
            <span className={'sidebar-project-state status-' + status.key}>{status.label}</span>
          </a>
        })}
        <p className="sidebar-none live-region" role="status">{query.trim() && projects.length === 0 ? 'Ничего не найдено' : ''}</p>
      </nav>
      <div className="sidebar-foot">
        <Builders data={data} sync={sync} />
        {bridge?.builderStatus && <LocalBuilder bridge={bridge} expected={data.expectedEngineRelease} />}
        <div className="identity">
          <span className="avatar" aria-hidden="true">{name.trim().charAt(0).toLocaleUpperCase('ru-RU')}</span>
          <span className="identity-name">{name}</span>
          <span className="sidebar-actions">
            {bridge && <button type="button" onClick={onSettings}>Настройки</button>}
            <button type="button" onClick={onSignOut}>Выйти</button>
          </span>
        </div>
        <div className="sidebar-links">
          <AboutStudio appInfo={appInfo} />
          <a target="_blank" rel="noreferrer" href={labOrigin}>Библиотека Production Lab</a>
        </div>
      </div>
    </div>
  </aside>
}

// Every builder on its own line, so it is clear which computer is working and which is switched off.
function Builders({ data, sync }) {
  const online = onlineWorkers(data.workers)
  const queued = data.jobs.filter(job => job.state === 'queued').length
  const running = data.jobs.filter(job => job.state === 'running')
  if (sync !== 'ready') return <p className="builders-state">
    <i className={sync === 'offline' ? 'dot bad' : 'dot'} />{sync === 'offline' ? 'Нет связи со студией' : 'Подключаемся…'}</p>
  return <section className="builders" aria-label="Сборщики">
    {data.workers.length === 0 && <p><i className="dot" />Сборщиков пока нет</p>}
    {data.workers.map(worker => {
      const live = online.includes(worker)
      const busy = live && running.some(job => job.worker_name === worker.name)
      return <p key={worker.id ?? worker.name}><i className={live ? 'dot live' : 'dot'} />
        <span className="builder-name">{worker.name}</span>
        <span className="builder-state">{busy ? 'собирает' : live ? 'готов' : 'не в сети'}</span></p>
    })}
    {queued > 0 && <p className="builders-queue">В очереди: {queued}</p>}
  </section>
}
