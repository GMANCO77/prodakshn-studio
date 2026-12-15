import { filterProjects, projectStatus } from './model.mjs'
import { Brand, catalogHref, icon, icons, onlineWorkers } from './parts.jsx'
import { AboutStudio } from './AboutStudio.jsx'

const labOrigin = 'https://library.example.invalid'

// current: { view: 'home' | 'project' | 'trash' | 'presets', projectId, revisionId }
export function Sidebar({ data, current, sync, query, setQuery, busy, onCreate, onSettings, onSignOut, bridge, appInfo }) {
  const projects = filterProjects(data.projects, data, 'all', query)
  const trashCount = (data.trash ?? []).length
  const worker = onlineWorkers(data.workers)[0]
  const queued = data.jobs.filter(job => job.state === 'queued').length
  const machine = sync === 'offline' ? 'Нет связи со студией' : sync === 'loading' ? 'Подключаемся…' :
    worker ? worker.name + ' в сети' : 'Mac не в сети'
  const dot = sync === 'offline' ? 'offline' : worker && sync === 'ready' ? 'live' : ''
  const name = data.displayName ?? 'Студия'
  const section = (view, href, label, iconPath, extra) => <a href={href} className={current.view === view ? 'active' : ''}
    aria-current={current.view === view ? 'page' : undefined}>{icon(iconPath, 17)}<span>{label}</span>{extra}</a>

  return <aside className="sidebar">
    <Brand />
    <label className="sidebar-search">
      <span className="visually-hidden">Поиск проектов</span>
      {icon(icons.search, 16)}
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Поиск проектов" />
    </label>
    <nav aria-label="Разделы" className="sidebar-sections">
      {section('home', '#/', 'Все проекты', icons.grid)}
      {section('presets', catalogHref(current.projectId, current.revisionId), 'Стили и приёмы', icons.film)}
      {bridge?.workshop && section('workshop', '#/workshop', 'Мастерская стилей', icons.film)}
      {section('trash', '#/trash', 'Корзина', icons.trash,
        trashCount > 0 && <span className="sidebar-count">{trashCount}</span>)}
      {data.diagnosticsEnabled && section('diagnostics', '#/diagnostics', 'Диагностика', icons.diagnostics)}
    </nav>
    <div className="sidebar-label" aria-hidden="true">Проекты</div>
    <nav aria-label="Проекты" className="sidebar-projects">
      {projects.map(item => {
        const status = projectStatus(item.id, data)
        const active = current.view === 'project' && item.id === current.projectId
        return <a key={item.id} href={'#/' + item.id} title={item.title} className={active ? 'active' : ''}
          aria-current={active ? 'page' : undefined}>
          <span className="sidebar-project-name">{item.title}</span>
          <span className={'sidebar-project-state state-' + status.key}>{status.label}</span>
        </a>
      })}
    </nav>
    <p className="sidebar-none live-region" role="status">{query.trim() && projects.length === 0 ? 'Ничего не найдено' : ''}</p>
    <button className="sidebar-new" disabled={busy} onClick={onCreate}>{icon(icons.add, 16)}Новый проект</button>
    <div className="sidebar-foot">
      <div className="machine">
        <i className={dot} />
        <span className="machine-name">{machine}</span>
        {sync === 'ready' && <span className="machine-queue">{queued} в очереди</span>}
      </div>
      <div className="identity">
        <span className="avatar" aria-hidden="true">{name.trim().charAt(0).toLocaleUpperCase('ru-RU')}</span>
        <span className="identity-name">{name}</span>
      </div>
      <div className="sidebar-actions">
        {bridge && <button onClick={onSettings}>Настройки</button>}
        <button onClick={onSignOut}>Выйти</button>
      </div>
      <AboutStudio appInfo={appInfo} />
      <a className="lab" target="_blank" rel="noreferrer" href={labOrigin}>Библиотека Production Lab ↗</a>
    </div>
  </aside>
}
