import { useEffect, useState } from 'react'
import { findTechnique } from '../contracts/style-techniques.mjs'
import { Button, Field, More } from './glass.jsx'

function SourceLink({ href, children }) {
  return <a href={href} target="_blank" rel="noreferrer">{children} ↗</a>
}

function LibraryContent({ library, canApply, onApply }) {
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase('ru-RU')
  const { vox } = library
  const matches = vox.groups.map(group => ({
    ...group,
    entries: group.entries.filter(({ id, title, component }) =>
      [id, title, component].join(' ').toLocaleLowerCase('ru-RU').includes(search))
  }))
  return <div className="style-library-content">
    <p>Карты, фото в рваных рамках и переходы в журнальном стиле. Для части приёмов нужны фото.</p>
    <label className="style-search">Найти приём
      <Field type="search" className="w-full" value={query} onChange={setQuery}
        placeholder="Карта, переход или V08" />
    </label>
    <p className="live-region" role="status">{matches.every(group => !group.entries.length) ? 'Приёмов по этому запросу нет.' : ''}</p>
    {matches.map(group => group.entries.length > 0 && <section key={group.title}>
      <h3>{group.title}</h3>
      <div className="technique-grid">{group.entries.map(entry => {
        const technique = findTechnique('vox-' + entry.id.toLowerCase())
        const photos = technique?.fields.filter(field => field.type === 'image' && field.required).length
        return <article className="graphic-card" key={entry.id}>
          <h4>{entry.title}</h4>
          <p>{technique?.use}</p>
          {photos > 0 && <p className="needs-photo">{photos > 1 ? 'Нужны фото: ' + photos : 'Нужно фото'}</p>}
          {technique && <Button disabled={!canApply} aria-label={'Добавить ' + entry.title}
            onClick={() => onApply(technique)}>Добавить в ролик</Button>}
        </article>
      })}</div>
    </section>)}
    <SourceLink href={vox.rules}>Как выбрать приём</SourceLink>
  </div>
}

function LibraryLoader({ readLibrary, canApply, onApply }) {
  const [library, setLibrary] = useState(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    readLibrary().then(value => { if (current) setLibrary(value) })
      .catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [attempt])
  if (library) return <LibraryContent library={library} canApply={canApply} onApply={onApply} />
  if (failed) return <div className="style-library-content">
    <p role="status">Библиотека не загрузилась.</p>
    <Button onClick={() => { setFailed(false); setAttempt(value => value + 1) }}>Повторить</Button>
  </div>
  return <p className="style-library-content" role="status">Загружаем библиотеку…</p>
}

export function StyleLibrary({ readLibrary, canApply, onApply }) {
  return <More label="Приёмы журнального стиля VOX: карты, фото, переходы" className="style-library">
    <LibraryLoader readLibrary={readLibrary} canApply={canApply} onApply={onApply} />
  </More>
}
