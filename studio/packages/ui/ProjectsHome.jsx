import { useState } from 'react'
import { filterProjects, projectStatus, projectSummary, splitTitle } from './model.mjs'
import { StatusBadge, date, icon, icons } from './parts.jsx'

const filters = [['all', 'Все'], ['review', 'Ждут правок'], ['building', 'В сборке'], ['final', 'Финал готов']]
const counters = [['review', 'ждут правок'], ['building', 'в сборке'], ['final', 'финал готов']]

export function ProjectsHome({ data, query, sync, busy, onCreate, onRetry }) {
  const [filter, setFilter] = useState('all')

  if (data.projects.length === 0) {
    const offline = sync === 'offline'
    return <section className="empty-room">{icon(icons.project, 40)}
      <h1>{offline ? 'Проекты недоступны' : 'Здесь будут твои проекты'}</h1>
      <p>{offline ? 'Проверь подключение к студии и попробуй ещё раз.' :
        'Сохраняй версии монтажа и согласовывай превью в одном проекте.'}</p>
      {offline ? <button className="accent-button" disabled={busy} onClick={onRetry}>Повторить</button> :
        <button className="accent-button" onClick={onCreate}>Создать проект</button>}
    </section>
  }

  const summary = projectSummary(data)
  const shown = filterProjects(data.projects, data, filter, query)
  return <section className="projects-home">
    <header className="home-head">
      <div className="home-title">
        <p className="eyebrow">Рабочее пространство</p>
        <h1>Проекты <em>в работе</em></h1>
      </div>
      <div className="home-counters">
        {counters.map(([key, label]) => <p key={key}><b>{summary[key]}</b><span>{label}</span></p>)}
      </div>
    </header>
    <div className="home-tools">
      {filters.map(([key, label]) => <button key={key} className="filter-pill" aria-pressed={filter === key}
        onClick={() => setFilter(key)}>{label} · {summary[key]}</button>)}
      <button className="accent-button" disabled={busy} onClick={onCreate}>{icon(icons.add, 16)}Новый проект</button>
    </div>
    <p className="home-none live-region" role="status">{shown.length > 0 ? '' : !query.trim() ? 'Таких проектов сейчас нет.' :
      (filter === 'all' ? 'Ничего не нашлось' : 'С этим фильтром ничего не нашлось') +
      ' по запросу «' + query.trim() + '».'}</p>
    {shown.length > 0 &&
      <div className="project-grid">{shown.map(project => <ProjectCard key={project.id} project={project} data={data} />)}</div>}
  </section>
}

function ProjectCard({ project, data }) {
  const status = projectStatus(project.id, data)
  const versions = data.revisions.filter(item => item.project_id === project.id)
  const [head, tail] = splitTitle(project.title)
  return <a className="project-card" href={'#/' + project.id}>
    <div className="project-thumb">
      <span className="project-thumb-word" aria-hidden="true">{tail || head}</span>
      <StatusBadge status={status} />
    </div>
    <div className="project-card-body">
      <b className="project-card-title" title={project.title}>{project.title}</b>
      <span className="project-card-meta">{versions.length ?
        'версия ' + versions.length + ' · ' + date(versions[0].created_at) : 'Версий пока нет'}</span>
    </div>
  </a>
}
