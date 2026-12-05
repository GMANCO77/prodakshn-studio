import { useId, useImperativeHandle, useState } from 'react'
import { flushSync } from 'react-dom'
import { timecode, versionStatus } from './model.mjs'
import { clock, date, projectHref, StatusBadge, Tabs } from './parts.jsx'

// The right column of the project screen: «Правки» (comments of the selected version and the field for a new one)
// and «Версии» (history of the project). Clicking a comment's timecode calls onSeek(ms); the player moves there.
// `controlRef.current.focusComment()` opens «Правки» and focuses the comment field (the C key); false if there is none.
export function ReviewPanel({ project, versions, selected, titleOf, notes, artifact, playerTime, note, setNote, busy,
  commentRef, controlRef, onComment, onSeek, data }) {
  const [tab, setTab] = useState('notes')
  const [tabProject, setTabProject] = useState(project.id)
  if (tabProject !== project.id) {
    setTabProject(project.id)
    setTab('notes')
  }
  const ids = useId()
  useImperativeHandle(controlRef, () => ({
    focusComment() {
      if (!commentRef.current) return false // the field exists only once the preview is built
      flushSync(() => setTab('notes')) // show the panel now, a hidden field cannot take focus
      commentRef.current.focus()
      return true
    },
  }))
  const tabs = [
    { key: 'notes', label: 'Правки ' + notes.length },
    { key: 'versions', label: 'Версии ' + versions.length },
  ]

  return <aside className="review-panel" aria-label="Правки и версии">
    <Tabs className="review-tabs" id={ids} label="Правки и версии" tabs={tabs} current={tab} onChoose={setTab} />

    <div className="review-tab-panel" id={ids + 'notes-panel'} role="tabpanel" aria-labelledby={ids + 'notes-tab'}
      hidden={tab !== 'notes'}>
      {notes.map(item => <article key={item.id} className="review-note">
        <div className="review-note-head">
          <button type="button" className="note-time" aria-label={'Перейти к ' + clock(item.time_ms)}
            disabled={!Number.isFinite(item.time_ms)} onClick={() => onSeek(item.time_ms)}>{clock(item.time_ms)}</button>
          <b>{item.author_name}</b>
          {item.created_at && <span>{date(item.created_at)}</span>}
        </div>
        <p>{item.text}</p>
      </article>)}
      {artifact ? <form className="review-form" onSubmit={event => { event.preventDefault(); onComment() }}>
        <label>
          <span>Комментарий на <span className="review-form-time">{timecode(playerTime)}</span></span>
          <textarea ref={commentRef} required maxLength={1000} rows={2} value={note}
            onChange={event => setNote(event.target.value)} placeholder="Что нужно поправить?" />
        </label>
        <button className="cream-button" disabled={busy || !note.trim()}>Добавить</button>
      </form> :
        <p className="review-empty">Комментарии откроются после сборки превью.</p>}
    </div>

    <div className="review-tab-panel" id={ids + 'versions-panel'} role="tabpanel" aria-labelledby={ids + 'versions-tab'}
      hidden={tab !== 'versions'}>
      {versions.length === 0 ? <p className="review-empty">Здесь будет история монтажа.</p> :
        <nav className="review-versions" aria-label="Версии проекта">
          {versions.map(item => {
            const chosen = item.id === selected?.id
            return <a key={item.id} href={projectHref(project.id, item.id)} aria-current={chosen ? 'true' : undefined}>
              <span className="review-version-name">
                <b>{titleOf(item)}</b>
                <span>{item.author_name} · {date(item.created_at)}</span>
              </span>
              <StatusBadge status={versionStatus(item.id, data.jobs, data.artifacts)} />
            </a>
          })}
        </nav>}
    </div>
  </aside>
}
