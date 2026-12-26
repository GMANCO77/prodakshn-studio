import { useId, useRef, useState } from 'react'
import { nextStep, projectSteps } from './model.mjs'
import { catalogHref, icon, icons, projectHref, Tabs } from './parts.jsx'
import { Button, LinkButton, Slide } from './glass.jsx'
import { play } from './sounds.mjs'

const tabs = [{ key: 'review', label: 'Смотреть' }, { key: 'layers', label: 'По слоям', panel: 'review' }, { key: 'brief', label: 'Задание' }]
const briefLimit = 4000
const namesLimit = 400 // maxSpeechNames in contracts/source-media.mjs

// The project screen: title, the path of the reel, the one next step, and the tabs «Смотреть», «По слоям», «Задание».
// `children(layered)` is the reel itself: the first two tabs show the same player, whole or taken apart; `actions` are the Studio handlers, already wrapped in run();
// `names` is the saved list of names for speech recognition, or null while there is no source to listen to;
// `details` is versionDetails() of the selected version; `source` is the line about the source file.
export function ProjectView({ project, versions, selected, titleOf, details, bridge, sharedDraftEnabled, busy, actions,
  hasSource, names, wrongEngine, previewHint, finalHint, source, canLayer, children }) {
  const [tab, setTab] = useState('review')
  const [tabProject, setTabProject] = useState(project.id)
  if (tabProject !== project.id) {
    setTabProject(project.id)
    setTab('review')
  }
  const reviewPanel = useRef(null)
  const ids = useId()
  const { artifact, final, finalJob, notes } = details
  const steps = projectSteps({ project, selected, preview: artifact, final, finalJob, notes })
  const next = nextStep({ desktop: Boolean(bridge), hasSource, selected, details, wrongEngine, previewHint, finalHint })
  const layered = tab === 'layers' && canLayer
  const shownTabs = canLayer ? tabs : tabs.filter(item => item.key !== 'layers')
  const current = tab === 'layers' && !canLayer ? 'review' : tab
  const older = selected && versions.indexOf(selected) > 0

  function choose(name) {
    // Both panels stay mounted (the brief keeps its draft), so stop the preview from playing out of sight.
    if (name === 'brief') reviewPanel.current?.querySelectorAll('video').forEach(video => video.pause())
    setTab(name)
  }

  return <section className={'project-view' + (layered ? ' layered' : '')}>
    <header className="project-header">
      <h1 title={project.title}>{project.title}</h1>
      <div className="project-meta">
        <span>{selected ? titleOf(selected) + ', ' + selected.author_name : 'Версий пока нет'}</span>
        {older && <a href={projectHref(project.id)}>Открыть последнюю</a>}
        {selected && <a className="quiet" href={catalogHref(project.id, selected.id)}>{icon(icons.wand, 15)}Добавить приём</a>}
        {!bridge && selected && <ImportMap className="quiet" label="Импортировать карту" busy={busy} onFile={actions.importMap} />}
        <button type="button" className="quiet" disabled={busy} onClick={actions.openSettings}>
          {icon(icons.settings, 15)}Настройки проекта</button>
      </div>
    </header>

    <div className="project-nav">
      <Tabs className="tabs" id={ids} label="Разделы проекта" tabs={shownTabs} current={current} onChoose={choose} />
      <ol className="project-steps" aria-label="Этапы ролика">
        {steps.map(step => <li key={step.key} className={'step-' + step.state}
          aria-current={step.state === 'current' ? 'step' : undefined}>
          <i aria-hidden="true">{step.state === 'done' && icon(icons.check, 11)}</i>{step.label}
          {step.state === 'done' && <span className="visually-hidden">, готово</span>}
        </li>)}
      </ol>
    </div>

    <NextStep next={next} selected={selected} details={details} bridge={bridge} busy={busy} actions={actions} />
    {source}

    <div className="project-panel" id={ids + 'review-panel'} role="tabpanel" aria-labelledby={ids + current + '-tab'}
      hidden={tab === 'brief'} ref={reviewPanel}>{children(layered)}</div>
    <div className="project-panel brief-panel" id={ids + 'brief-panel'} role="tabpanel" aria-labelledby={ids + 'brief-tab'}
      hidden={tab !== 'brief'}>
      <BriefForm key={project.id} initial={project.brief ?? ''} busy={busy} onSave={actions.saveBrief} />
      <NamesForm key={project.id + '/' + names} initial={names} busy={busy} onSave={actions.saveNames} />
      {sharedDraftEnabled && bridge?.syncDraft && <div className="shared-draft" aria-label="Общий черновик">
        <Button disabled={busy} onClick={() => actions.saveSharedDraft()}>Сохранить общий черновик</Button>
        <Button disabled={busy} onClick={() => actions.openSharedDraft()}>Открыть общий в Claude Code</Button>
      </div>}
    </div>
  </section>
}

// One line that says where the reel is and what to press. The main button follows the stage, the rest stay quiet beside it.
function NextStep({ next, selected, details, bridge, busy, actions }) {
  const { artifact, final, finalJob } = details
  const can = {
    openClaude: Boolean(bridge),
    saveVersion: Boolean(bridge),
    buildFinal: Boolean(artifact && !final && !finalJob),
  }
  const labels = { openClaude: 'Открыть в Claude Code', saveVersion: 'Сохранить версию и собрать', buildFinal: 'Собрать финал' }
  const button = (key, label, main) => key === 'importMap' ?
    <ImportMap key={key} className={main ? 'primary-button' : 'outline-button'} label={label} busy={busy} onFile={actions.importMap} /> :
    key === 'openFinal' ? <LinkButton key={key} main className="w-full" href={'https://drive.google.com/file/d/' + final.drive_id + '/view'}
      target="_blank" rel="noreferrer">{label}</LinkButton> :
    // Финал собирается долго, поэтому его не нажимают, а сдвигают: случайно не запустишь.
    key === 'buildFinal' ? <Slide key={key} size={main ? 'md' : 'sm'} pending="Отправляем" done="В очереди" disabled={busy}
      onConfirm={() => { play('final'); return actions.buildFinal() }}>{label}</Slide> :
    <Button key={key} main={main} wide disabled={busy} onClick={() => actions[key]()}>{label}</Button>
  return <div className={'next-step next-' + next.tone}>
    <div className="next-text">
      <b>{next.title}</b>
      {next.text && <p role={next.tone === 'bad' ? 'alert' : undefined}>{next.text}</p>}
    </div>
    <div className="next-actions">
      {Object.keys(can).filter(key => can[key] && key !== next.action && (selected || key !== 'buildFinal'))
        .map(key => button(key, labels[key], false))}
      {next.action && button(next.action, next.label, true)}
    </div>
  </div>
}

// The site has no Claude Code: a finished edit map comes as a file.
function ImportMap({ className, label, busy, onFile }) {
  return <label className={className + ' upload'} aria-disabled={busy || undefined}>{label}<input type="file" accept=".json,application/json"
    disabled={busy} onChange={event => {
      const file = event.currentTarget.files[0]
      event.currentTarget.value = ''
      if (file) onFile(file)
    }} /></label>
}

function BriefForm({ initial, busy, onSave }) {
  const [text, setText] = useState(initial)
  const hint = useId()
  const changed = text !== initial
  return <form className="brief-form" onSubmit={event => { event.preventDefault(); onSave(text) }}>
    <label>Задание для Claude<textarea rows={14} maxLength={briefLimit} value={text} aria-describedby={hint}
      onChange={event => setText(event.target.value)}
      placeholder="Что хочет клиент: стиль, где титры, какие приёмы и на каких секундах." /></label>
    <div className="brief-foot">
      <p id={hint}>Моменты отмечай временем, например «00:12 крупная цифра ×3». Claude их не двигает.</p>
      <span className="brief-count">{text.length} из {briefLimit}</span>
    </div>
    <div className="brief-save">
      <Button main type="submit" disabled={busy || !changed}>Сохранить задание</Button>
      {changed && <span>Есть несохранённые изменения</span>}
    </div>
  </form>
}

// The builder whispers these to speech recognition, so subtitles spell them right from the start.
function NamesForm({ initial, busy, onSave }) {
  const [text, setText] = useState(initial ?? '')
  const hint = useId()
  const changed = text !== (initial ?? '')
  return <form className="brief-form names-form" onSubmit={event => { event.preventDefault(); onSave(text) }}>
    <label>Имена и названия<textarea rows={3} maxLength={namesLimit} value={text} aria-describedby={hint} disabled={initial === null}
      onChange={event => setText(event.target.value)} placeholder="Редактор Вершинин, Патонг, Банг Тао, эскроу-счёт" /></label>
    <div className="brief-foot">
      <p id={hint}>{initial === null ? 'Сначала добавь исходник.' :
        'Как писать их в субтитрах, через запятую. После сохранения сборщик расшифрует речь заново.'}</p>
      <span className="brief-count">{text.length} из {namesLimit}</span>
    </div>
    <div className="brief-save">
      <Button type="submit" disabled={busy || !changed}>Сохранить имена</Button>
      {changed && <span>Есть несохранённые изменения</span>}
    </div>
  </form>
}
