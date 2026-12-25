import { useEffect, useRef, useState } from 'react'
import { findTechnique } from '../contracts/style-techniques.mjs'

function SourceLink({ href, children }) {
  return <a href={href} target="_blank" rel="noreferrer">{children} ↗</a>
}

// Кадр приёма; при наведении или касании показывает движение. Ролик грузится только тогда.
function TechniqueClip({ id, title }) {
  const video = useRef(null)
  const base = import.meta.env.BASE_URL + 'techniques/' + id
  const play = () => {
    const player = video.current
    if (!player || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    player.currentTime = 0
    player.play().catch(() => {})
  }
  // load() возвращает кадр-обложку: на первом кадре ролика приём обычно ещё не виден.
  return <video ref={video} src={base + '.mp4'} poster={base + '.jpg'} muted playsInline preload="none" role="img" aria-label={'Пример приёма «' + title + '»'}
    onPointerEnter={play} onClick={play} onPointerLeave={() => video.current?.load()} onEnded={() => video.current?.load()} />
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
    <p>Карты, фото в рваных рамках и переходы в журнальном стиле. Для части приёмов нужны фото. Наведи на карточку, чтобы посмотреть движение.</p>
    <label className="style-search">Найти приём
      <input type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder="Карта, переход или V08" />
    </label>
    <p className="live-region" role="status">{matches.every(group => !group.entries.length) ? 'Приёмов по этому запросу нет.' : ''}</p>
    {matches.map(group => group.entries.length > 0 && <section key={group.title}>
      <h3>{group.title}</h3>
      <div className="technique-grid">{group.entries.map(entry => {
        const technique = findTechnique('vox-' + entry.id.toLowerCase())
        const photos = technique?.fields.filter(field => field.type === 'image' && field.required).length
        return <article className="graphic-card" key={entry.id}>
          <TechniqueClip id={entry.id} title={entry.title} />
          <h4>{entry.title}</h4>
          <p>{technique?.use}</p>
          {photos > 0 && <p className="needs-photo">{photos > 1 ? 'Нужны фото: ' + photos : 'Нужно фото'}</p>}
          {technique && <button type="button" className="outline-button" disabled={!canApply} aria-label={'Добавить ' + entry.title}
            onClick={() => onApply(technique)}>Добавить в ролик</button>}
        </article>
      })}</div>
    </section>)}
    <details className="style-examples">
      <summary>Правила и исходники стилей</summary>
      <ul className="style-sources">
        <li><SourceLink href={vox.rules}>Правила монтажа VOX</SourceLink></li>
        <li><SourceLink href={vox.library}>Библиотека VOX</SourceLink></li>
        <li><SourceLink href={vox.reference}>Референсы и разборы</SourceLink></li>
        <li><SourceLink href={vox.assets}>Исходные материалы</SourceLink></li>
        <li><SourceLink href={demo.rules}>Правила Demo</SourceLink></li>
        <li><SourceLink href={demo.storyboard}>Сториборд 1.4</SourceLink></li>
      </ul>
      <p>Видео-примеры — на общем Google Диске, «Стили (1)» → «vox (1)» → «Демо (1)»: {vox.demos.join(', ')}.</p>
      <p>Примеры монтажа — «Клиенты (1)» → «test (1)» → «Экспорт (1)»: {cases.map(item => item.title).join(', ')}.</p>
    </details>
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
    <summary>Приёмы журнального стиля VOX: карты, фото, переходы</summary>
    {opened && <LibraryLoader readLibrary={readLibrary} canApply={canApply} onApply={onApply} />}
  </details>
}
