import { useEffect, useState } from 'react'
import { findTechnique } from '../contracts/style-techniques.mjs'

function SourceLink({ href, children }) {
  return <a href={href} target="_blank" rel="noreferrer">{children} ↗</a>
}

function LibraryContent({ library, canApply, onApply }) {
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase('ru-RU')
  const { vox, demo, cases } = library
  const matches = vox.groups.map(group => ({
    ...group,
    entries: group.entries.filter(({ id, title, component }) =>
      [id, title, component].join(' ').toLocaleLowerCase('ru-RU').includes(search))
  }))
  return <div className="style-library-content">
    <h3>VOX</h3>
    <ul className="style-sources">
      <li><SourceLink href={vox.rules}>Правила монтажа</SourceLink></li>
      <li><SourceLink href={vox.library}>Оригинальная библиотека</SourceLink></li>
      <li><SourceLink href={vox.reference}>Референсы и разборы</SourceLink></li>
      <li><SourceLink href={vox.assets}>Исходные материалы</SourceLink></li>
    </ul>
    <details className="style-examples">
      <summary>Оригинальные видео-примеры VOX</summary>
      <p>На общем Google Диске в папке «примеры» → «Стили (1)» → «vox (1)» → «Демо (1)».</p>
      <ul className="style-sources">{vox.demos.map(title => <li key={title}>{title}</li>)}</ul>
    </details>
    <label className="style-search">Найти приём
      <input type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder="Карта, переход или V08" />
    </label>
    <p className="live-region" role="status">{matches.every(group => !group.entries.length) ? 'Приёмов по этому запросу нет.' : ''}</p>
    {matches.map(group => group.entries.length > 0 && <section key={group.title}>
      <h4>{group.title}</h4>
      <ul className="style-techniques">{group.entries.map(entry => {
        const technique = findTechnique('vox-' + entry.id.toLowerCase())
        return <li key={entry.id}>
          <div><strong>{entry.title}</strong><span>{entry.id} · {entry.component}</span></div>
          {entry.frame && <SourceLink href={entry.frame}>Кадр</SourceLink>}
          {technique && <button type="button" disabled={!canApply} aria-label={'Добавить ' + entry.title}
            onClick={() => onApply(technique)}>Добавить</button>}
        </li>
      })}</ul>
    </section>)}
    <p>В той же папке с демо есть кадр до и после обработки исторического фото (`HistoricPhoto`).</p>
    <h3>Demo (1.4)</h3>
    <ul className="style-sources">
      <li><SourceLink href={demo.rules}>Правила</SourceLink></li>
      <li><SourceLink href={demo.storyboard}>Сториборд 1.4</SourceLink></li>
    </ul>
    <h3>Примеры монтажа</h3>
    <p>На Drive в папке «примеры» → «Клиенты (1)» → «test (1)» → «Экспорт (1)».</p>
    <ul className="style-sources">{cases.map(item => <li key={item.title}>{item.title} · {item.description}</li>)}</ul>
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
    <button type="button" onClick={() => { setFailed(false); setAttempt(value => value + 1) }}>Повторить</button>
  </div>
  return <p className="style-library-content" role="status">Загружаем библиотеку…</p>
}

export function StyleLibrary({ readLibrary, canApply, onApply }) {
  const [opened, setOpened] = useState(false)
  return <details className="style-library" onToggle={event => { if (event.currentTarget.open) setOpened(true) }}>
    <summary>Библиотека стилей редактора</summary>
    {opened && <LibraryLoader readLibrary={readLibrary} canApply={canApply} onApply={onApply} />}
  </details>
}
