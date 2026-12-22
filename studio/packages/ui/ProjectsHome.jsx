import { useEffect, useRef, useState } from 'react'
import { loadFrame, savedFrame } from './frames.mjs'
import { filterProjects, plural, projectStatus, projectSummary, versionDetails } from './model.mjs'
import { StatusBadge, date, icon, icons } from './parts.jsx'

const filters = [['all', 'Все'], ['review', 'Ждут правок'], ['building', 'В сборке'], ['final', 'Финал готов']]

export function ProjectsHome({ data, query, sync, busy, onCreate, onRetry, readPlayback }) {
  const [filter, setFilter] = useState('all')

  if (data.projects.length === 0) {
    const offline = sync === 'offline'
    return <section className="empty-room">
      <h1>{offline ? 'Проекты недоступны' : 'Начни с первого проекта'}</h1>
      <p>{offline ? 'Проверь подключение к студии и попробуй ещё раз.' :
        'Проект — это один ролик: исходник, все версии монтажа, правки и финал.'}</p>
      {offline ? <button className="primary-button" disabled={busy} onClick={onRetry}>Повторить</button> :
        <button className="primary-button" onClick={onCreate}>Создать проект</button>}
    </section>
  }

  const summary = projectSummary(data)
  const shown = filterProjects(data.projects, data, filter, query)
  return <section className="projects-home">
    <header className="page-head">
      <h1>Проекты</h1>
      <button className="primary-button" disabled={busy} onClick={onCreate}>{icon(icons.add, 16)}Новый проект</button>
    </header>
    <div className="home-filters" role="group" aria-label="Показать проекты">
      {filters.map(([key, label]) => <button key={key} type="button" className="filter" aria-pressed={filter === key}
        onClick={() => setFilter(key)}>{label}<span>{summary[key]}</span></button>)}
    </div>
    <p className="home-none live-region" role="status">{shown.length > 0 ? '' : !query.trim() ? 'Таких проектов сейчас нет.' :
      (filter === 'all' ? 'Ничего не нашлось' : 'С этим фильтром ничего не нашлось') +
      ' по запросу «' + query.trim() + '».'}</p>
    {shown.length > 0 && <div className="project-grid">{shown.map(project =>
      <ProjectCard key={project.id} project={project} data={data} readPlayback={readPlayback} />)}</div>}
  </section>
}

function ProjectCard({ project, data, readPlayback }) {
  const versions = data.revisions.filter(item => item.project_id === project.id)
  // The newest version that has a preview: while a new one is building, the card keeps the last picture.
  const artifact = versions.map(item => versionDetails(data, item.id).artifact).find(Boolean)
  return <a className="project-card" href={'#/' + project.id}>
    <Frame artifactId={artifact?.id} readPlayback={readPlayback} />
    <span className="project-card-body">
      <b className="project-card-title" title={project.title}>{project.title}</b>
      <StatusBadge status={projectStatus(project.id, data)} />
      <span className="project-card-meta">{versions.length ? versions.length + ' ' +
        plural(versions.length, 'версия', 'версии', 'версий') + ', ' + date(versions[0].created_at) : 'Добавь исходник, чтобы начать'}</span>
    </span>
  </a>
}

function Frame({ artifactId, readPlayback }) {
  const box = useRef(null)
  const [frame, setFrame] = useState({ id: artifactId, src: artifactId ? savedFrame(artifactId) : null })
  const src = frame.id === artifactId ? frame.src : null
  useEffect(() => {
    if (!artifactId || src) return
    let current = true
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      loadFrame(artifactId, () => readPlayback(artifactId)).then(value => {
        if (current && value) setFrame({ id: artifactId, src: value })
      })
    }, { rootMargin: '200px' })
    observer.observe(box.current)
    return () => { current = false; observer.disconnect() }
  }, [artifactId])
  // A vertical reel is shown whole, over its own blurred copy.
  return <span className="project-frame" ref={box} aria-hidden="true">
    {src ? <><img className="project-frame-back" src={src} alt="" /><img src={src} alt="" /></> : icon(icons.film, 26)}
  </span>
}
