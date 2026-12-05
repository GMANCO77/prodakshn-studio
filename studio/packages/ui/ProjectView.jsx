import { useId, useRef, useState } from 'react'
import { projectSteps, splitTitle } from './model.mjs'
import { catalogHref, clock, icon, icons } from './parts.jsx'

const tabs = [['review', 'Превью и правки'], ['brief', 'Задание']]
const briefLimit = 4000
const longTitle = 60 // characters; longer titles get a smaller heading so the header stays compact

// The project screen: header, the five-step path, and the «Превью и правки» / «Задание» tabs.
// `children` is the content of «Превью и правки»; `actions` are the Studio handlers, already wrapped in run().
export function ProjectView({ project, versions, selected, titleOf, data, bridge, busy, actions, revisionMap, children }) {
  const [tab, setTab] = useState('review')
  const [tabProject, setTabProject] = useState(project.id)
  if (tabProject !== project.id) {
    setTabProject(project.id)
    setTab('review')
  }
  const reviewPanel = useRef(null)
  const ids = useId()

  const own = item => item.revision_id === selected?.id
  const artifact = data.artifacts.find(item => own(item) && item.profile === 'preview')
  const final = data.artifacts.find(item => own(item) && item.profile === 'final')
  const finalJob = data.jobs.find(item => own(item) && item.profile === 'final')
  const notes = data.comments.filter(own)
  const steps = projectSteps({ project, selected, preview: artifact, final, finalJob, notes })
  const [head, tail] = splitTitle(project.title)
  const eyebrow = (revisionMap?.styleId ?? 'без стиля') + ' · ' + (artifact ? clock(artifact.duration_ms) : 'нет превью')

  function choose(name) {
    // Both panels stay mounted (the brief keeps its draft), so stop the preview from playing out of sight.
    if (name !== 'review') reviewPanel.current?.querySelectorAll('video').forEach(video => video.pause())
    setTab(name)
  }

  return <section className="project-view">
    <header className="project-header">
      <div className="project-title">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className={project.title.length > longTitle ? 'long' : undefined}>{head}{tail && <em>{tail}</em>}</h1>
        <div className="project-meta">
          <span>{selected ? titleOf(selected) + ' · ' + selected.author_name : 'Версий пока нет'}</span>
          <button className="project-settings" disabled={busy} onClick={actions.openSettings}>
            {icon(icons.settings, 15)}Настройки проекта</button>
        </div>
      </div>
      <div className="project-actions">
        {selected && <a className="outline-button" href={catalogHref(project.id, selected.id)}>Добавить пресет</a>}
        {bridge ? <>
          {versions.length === 0 &&
            <button className="outline-button" disabled={busy} onClick={actions.addSource}>Добавить исходник</button>}
          <button className="outline-button" disabled={busy} onClick={actions.openClaude}>Открыть в Claude Code</button>
          <button className="cream-button" disabled={busy} onClick={actions.saveVersion}>Сохранить версию и собрать</button>
        </> : <label className="outline-button upload">Импортировать карту<input type="file" accept=".json,application/json"
          onChange={event => {
            const file = event.currentTarget.files[0]
            event.currentTarget.value = ''
            if (file) actions.importMap(file)
          }} /></label>}
      </div>
    </header>

    <ol className="project-steps" aria-label="Этапы ролика">
      {steps.map((step, index) => <li key={step.key} className={'step-' + step.state}
        aria-current={step.state === 'current' ? 'step' : undefined}>
        <span className="step-number">{String(index + 1).padStart(2, '0')}</span>
        {step.label}{step.key === 'review' && step.count > 0 && ' · ' + step.count}
        {step.state === 'done' && <>{icon(icons.check, 14)}<span className="visually-hidden">, готово</span></>}
      </li>)}
    </ol>

    <div className="project-tabs" role="tablist" aria-label="Разделы проекта">
      {tabs.map(([key, label]) => <button key={key} id={ids + key + '-tab'} role="tab" aria-selected={tab === key}
        aria-controls={ids + key + '-panel'} onClick={() => choose(key)}>{label}</button>)}
    </div>
    <div className="project-panel" id={ids + 'review-panel'} role="tabpanel" aria-labelledby={ids + 'review-tab'}
      hidden={tab !== 'review'} ref={reviewPanel}>{children}</div>
    <div className="project-panel" id={ids + 'brief-panel'} role="tabpanel" aria-labelledby={ids + 'brief-tab'}
      hidden={tab !== 'brief'}>
      <BriefForm key={project.id} initial={project.brief ?? ''} busy={busy} onSave={actions.saveBrief} />
    </div>
  </section>
}

function BriefForm({ initial, busy, onSave }) {
  const [text, setText] = useState(initial)
  const hint = useId()
  return <form className="brief-form" onSubmit={event => { event.preventDefault(); onSave(text) }}>
    <label>Задание для Claude<textarea rows={14} maxLength={briefLimit} value={text} aria-describedby={hint}
      onChange={event => setText(event.target.value)}
      placeholder="Что хочет клиент: стиль, где титры, какие приёмы и на каких секундах." /></label>
    <div className="brief-foot">
      <p id={hint}>Метки пиши так: 00:12 — крупная цифра ×3. Claude их не двигает.</p>
      <span className="brief-count">{text.length} / {briefLimit}</span>
    </div>
    <button className="outline-button" disabled={busy || text === initial}>Сохранить задание</button>
  </form>
}
