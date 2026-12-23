import { useEffect, useRef, useState } from 'react'
import { loadFrame, savedFrame } from './frames.mjs'
import { filterProjects, nextStep, projectStatus, projectSummary, versionDetails } from './model.mjs'
import { StatusBadge, clock, icon, icons, projectHref } from './parts.jsx'

const filters = [['all', 'Все'], ['waiting', 'Ждут тебя'], ['building', 'Собираются'], ['final', 'Готовы']]

// «Зал»: one reel stands on the stage and lights the room, all the others wait on the shelf below.
// A click on the shelf puts a reel on the stage; a click on the stage opens it.
export function ProjectsHome({ data, sync, busy, desktop, stagedId, onStage, onCreate, onTask, onRetry, readPlayback }) {
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')

  if (data.projects.length === 0) {
    const offline = sync === 'offline'
    return <section className="projects-home">
      {!offline && <TaskForm desktop={desktop} busy={busy} onTask={onTask} />}
      <div className="empty-room">
        <h1>{offline ? 'Проекты недоступны' : 'Начни с первого ролика'}</h1>
        <p>{offline ? 'Проверь подключение к студии и попробуй ещё раз.' :
          'Напиши задачу строкой выше или создай пустой проект. В нём будут исходник, все версии монтажа, правки и финал.'}</p>
        {offline ? <button className="primary-button" disabled={busy} onClick={onRetry}>Повторить</button> :
          <button className="outline-button" disabled={busy} onClick={onCreate}>Новый проект</button>}
      </div>
    </section>
  }

  const summary = projectSummary(data)
  const shown = filterProjects(data.projects, data, filter, query)
  const staged = data.projects.find(item => item.id === stagedId) ?? filterProjects(data.projects, data, 'waiting', '')[0] ?? data.projects[0]
  function step(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    const items = [...event.currentTarget.querySelectorAll('button')]
    const next = items[items.indexOf(document.activeElement) + (event.key === 'ArrowRight' ? 1 : -1)]
    if (!next) return
    event.preventDefault()
    next.focus()
    next.click()
  }

  return <section className="projects-home">
    <TaskForm desktop={desktop} busy={busy} onTask={onTask} />
    <Stage key={staged.id} project={staged} data={data} desktop={desktop} readPlayback={readPlayback} />
    <section className="shelf" aria-label="Все ролики">
      <div className="shelf-head">
        <div className="home-filters" role="group" aria-label="Показать ролики">
          {filters.map(([key, label]) => <button key={key} type="button" className="filter" aria-pressed={filter === key}
            onClick={() => setFilter(key)}>{label}<span>{summary[key]}</span></button>)}
        </div>
        <input type="search" className="shelf-search" value={query} aria-label="Найти ролик" placeholder="Найти ролик"
          onChange={event => setQuery(event.target.value)} />
        <button type="button" className="outline-button" disabled={busy} onClick={onCreate}>{icon(icons.add, 16)}Новый проект</button>
      </div>
      <p className="home-none live-region" role="status">{shown.length > 0 ? '' : !query.trim() ? 'Таких роликов сейчас нет.' :
        (filter === 'all' ? 'Ничего не нашлось' : 'С этим фильтром ничего не нашлось') + ' по запросу «' + query.trim() + '».'}</p>
      {shown.length > 0 && <div className="shelf-row" onKeyDown={step}>{shown.map(project => <ShelfItem key={project.id} project={project}
        data={data} active={project.id === staged.id} readPlayback={readPlayback} onStage={() => onStage(project.id)} />)}</div>}
    </section>
  </section>
}

// A task in plain words starts a reel: the project gets it as «Задание», so nothing has to be typed twice.
function TaskForm({ desktop, busy, onTask }) {
  const [text, setText] = useState('')
  return <form className="task-form" onSubmit={event => {
    event.preventDefault()
    if (!busy && text.trim()) onTask(text.trim())
  }}>
    <input value={text} onChange={event => setText(event.target.value)} required maxLength={4000} aria-label="Задача на новый ролик"
      placeholder="Что смонтировать? Например: рилс для «Зерна» про новый десерт, 15 секунд" />
    <button className="primary-button" disabled={busy}>{desktop ? 'Выбрать видео' : 'Создать ролик'}</button>
  </form>
}

// The newest version that has a preview: while a new one is building, the last picture stays.
function newestPreview(project, data) {
  const versions = data.revisions.filter(item => item.project_id === project.id)
  return { versions, artifact: versions.map(item => versionDetails(data, item.id).artifact).find(Boolean) }
}

function Stage({ project, data, desktop, readPlayback }) {
  const { versions, artifact } = newestPreview(project, data)
  const details = versionDetails(data, versions[0]?.id)
  const { ref, src } = useFrame(artifact?.id, readPlayback)
  const next = nextStep({ desktop, selected: versions[0], details, hasSource: (data.sources ?? []).some(item => item.project_id === project.id),
    wrongEngine: false, previewHint: 'Сборка начнётся, как только сборщик освободится.', finalHint: 'Сборка начнётся, как только сборщик освободится.' })
  const notes = [...details.notes].sort((a, b) => (a.time_ms ?? 0) - (b.time_ms ?? 0))
  const scene = useRef(null)
  function tilt(event) {
    const box = scene.current.getBoundingClientRect()
    scene.current.style.setProperty('--tx', ((event.clientX - box.left) / box.width * 2 - 1).toFixed(2))
    scene.current.style.setProperty('--ty', ((event.clientY - box.top) / box.height * 2 - 1).toFixed(2))
  }
  const depth = Math.min(3, Math.max(1, versions.length))
  return <section className="stage" aria-label={'На сцене: ' + project.title} ref={ref}>
    {src && <img className="stage-light" src={src} alt="" aria-hidden="true" />}
    <div className="stage-scene" ref={scene} onPointerMove={tilt}>
      <a className="stage-pile" href={projectHref(project.id)} data-sound="open" aria-label={'Открыть ролик «' + project.title + '»'}>
        {[...Array(depth).keys()].reverse().map(index => <span key={index} className="stage-card" style={{ '--k': index }}>
          {src ? <img src={src} alt="" /> : <span className="stage-empty">{icon(icons.film, 34)}</span>}</span>)}
      </a>
    </div>
    <div className="stage-info">
      <h1 title={project.title}>{project.title}</h1>
      <p className="stage-state"><StatusBadge status={projectStatus(project.id, data)} />
        {versions.length > 0 && <span>Версия {versions.length}</span>}</p>
      {notes.length > 0 ? <ul className="stage-notes">{notes.slice(0, 2).map(item => <li key={item.id}>
        <p><b>{clock(item.time_ms)}</b> {item.author_name}</p>{item.text}</li>)}
        {notes.length > 2 && <li className="stage-more">Ещё правок: {notes.length - 2}</li>}</ul> :
        <div className="stage-next"><b>{next.title}</b>{next.text && <p>{next.text}</p>}</div>}
      <a className="primary-button" href={projectHref(project.id)} data-sound="open">Открыть ролик</a>
    </div>
  </section>
}

function ShelfItem({ project, data, active, readPlayback, onStage }) {
  const { artifact } = newestPreview(project, data)
  const { ref, src } = useFrame(artifact?.id, readPlayback)
  return <button type="button" className="shelf-item" ref={ref} aria-pressed={active} title={project.title} data-sound="open" onClick={onStage}
    onDoubleClick={() => { location.hash = projectHref(project.id) }}>
    <span className="shelf-frame" aria-hidden="true">{src ? <img src={src} alt="" /> : icon(icons.film, 20)}</span>
    <span className="shelf-text"><b>{project.title}</b><StatusBadge status={projectStatus(project.id, data)} /></span>
  </button>
}

// The still of a preview, read when its place comes into view.
function useFrame(artifactId, readPlayback) {
  const ref = useRef(null)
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
    observer.observe(ref.current)
    return () => { current = false; observer.disconnect() }
  }, [artifactId])
  return { ref, src }
}
