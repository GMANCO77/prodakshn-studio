import { useId, useImperativeHandle, useState } from 'react'
import { flushSync } from 'react-dom'
import { versionStatus } from './model.mjs'
import { clock, date, projectHref, StatusBadge, Tabs } from './parts.jsx'
import { Button } from './glass.jsx'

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
  const count = value => value ? ' ' + value : ''
  const tabs = [
    { key: 'notes', label: 'Правки' + count(notes.length) },
    { key: 'versions', label: 'Версии' + count(versions.length) },
  ]
  const ordered = [...notes].sort((a, b) => (a.time_ms ?? 0) - (b.time_ms ?? 0)) // in the order of the reel

  return <aside className="review-panel" aria-label="Правки и версии">
    <Tabs className="tabs" id={ids} label="Правки и версии" tabs={tabs} current={tab} onChoose={setTab} />

    <div className="review-tab-panel" id={ids + 'notes-panel'} role="tabpanel" aria-labelledby={ids + 'notes-tab'}
      hidden={tab !== 'notes'}>
      {artifact && <form className="review-form" onSubmit={event => { event.preventDefault(); onComment() }}>
        <label>
          <span>Правка на <span className="review-form-time">{clock(playerTime)}</span></span>
          <textarea ref={commentRef} required maxLength={1000} rows={2} value={note}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.form.requestSubmit()
            }}
            onChange={event => setNote(event.target.value)} placeholder="Что нужно поправить в этом месте?" />
        </label>
        {note.trim() && <div className="review-form-foot">
          <span>Ctrl + Enter</span>
          <Button main type="submit" data-sound="add" disabled={busy}>Добавить правку</Button>
        </div>}
      </form>}
      {ordered.length > 0 ? <ol className="review-notes">{ordered.map(item => <li key={item.id}>
        <button type="button" className="note-time" data-sound="note" aria-label={'Перейти к ' + clock(item.time_ms)}
          disabled={!Number.isFinite(item.time_ms)} onClick={() => onSeek(item.time_ms)}>{clock(item.time_ms)}</button>
        <div>
          <p>{item.text}</p>
          <span>{item.author_name}{item.created_at && ', ' + date(item.created_at)}</span>
        </div>
      </li>)}</ol> : <p className="review-empty">{artifact ?
        'Правок пока нет. Останови ролик в нужном месте и напиши, что поменять.' :
        'Правки можно оставить, когда соберётся превью.'}</p>}
    </div>

    <div className="review-tab-panel" id={ids + 'versions-panel'} role="tabpanel" aria-labelledby={ids + 'versions-tab'}
      hidden={tab !== 'versions'}>
      {versions.length === 0 ? <p className="review-empty">Здесь будет история монтажа.</p> :
        <nav className="review-versions" aria-label="Версии проекта">
          {versions.map(item => <a key={item.id} href={projectHref(project.id, item.id)}
            aria-current={item.id === selected?.id ? 'true' : undefined}>
            <b>{titleOf(item)}</b>
            <StatusBadge status={versionStatus(item.id, data.jobs, data.artifacts)} />
            <span className="review-version-meta">{item.author_name}, {date(item.created_at)}</span>
          </a>)}
        </nav>}
    </div>
  </aside>
}
