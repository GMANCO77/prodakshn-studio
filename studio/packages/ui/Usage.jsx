import { dollars, spendingDays, usageTiles } from './model.mjs'
import { icon, icons, Tabs } from './parts.jsx'

const day = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' })
const shortDay = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short' })
const time = value => new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(value)

// «Диагностика» has two halves: money and space for people, events for looking into a failure.
export function DiagnosticsPage({ tab, usageEnabled, children }) {
  const tabs = [{ key: 'diagnostics', label: 'Состояние' }, { key: 'usage', label: 'Расходы и место' }]
  return <section className="page diagnostic-center">
    <h1>Диагностика</h1>
    {usageEnabled && <Tabs id="diagnostics-" className="tabs" label="Разделы диагностики" tabs={tabs} current={tab}
      onChoose={key => { location.hash = '#/' + key }} />}
    <div className="diagnostic-panel" id={'diagnostics-' + tab + '-panel'} role={usageEnabled ? 'tabpanel' : undefined}
      aria-labelledby={usageEnabled ? 'diagnostics-' + tab + '-tab' : undefined}>{children}</div>
  </section>
}

// usage: { value, at, error, busy }
export function Usage({ usage, onReload }) {
  const { value, at, error, busy } = usage
  if (!value) return error ? <><p role="alert" className="error">{error}</p>
    <button type="button" className="outline-button" disabled={busy} onClick={onReload}>Повторить</button></> :
    <p role="status">Считаем расходы и место…</p>
  return <>
    <ul className="usage-tiles">{usageTiles(value).map(tile => <li key={tile.key} className={'usage-tile usage-' + tile.key}>
      <h2>{icon(icons[tile.key], 24)}{tile.name}</h2>
      <strong>{tile.value}</strong>
      <p>{tile.about}</p>
      <div className="usage-tube" aria-hidden="true"><i style={{ width: 'max(' + (tile.share > 0 ? 14 : 0) + 'px, ' + tile.share * 100 + '%)' }} /></div>
      {tile.warning && <p className="usage-warning">{tile.warning} {tile.key === 'files' && <a href="#/trash">Открыть корзину</a>}</p>}
    </li>)}</ul>
    <Spending points={value.spending} />
    <p className="usage-updated">{error ? <span role="alert" className="error">Не обновилось: {error}</span> : 'Обновлено в ' + time(at) + '.'}
      <button type="button" className="text-button" disabled={busy} onClick={onReload}>Обновить</button></p>
  </>
}

function Spending({ points }) {
  const month = spendingDays(points, 30)
  const week = month.slice(-7)
  const total = list => list.reduce((sum, item) => sum + (item.spent ?? 0), 0)
  const known = month.find(item => item.spent !== null)
  const top = Math.max(...week.map(item => item.spent ?? 0))
  return <section className="usage-days" aria-label="Расходы на нейросеть по дням">
    <h2>Нейросеть по дням</h2>
    {!known ? <p>Дни появятся, когда Vercel ответит в первый раз.</p> : <>
      <p>За 7 дней {dollars(total(week))}, за 30 дней {dollars(total(month))}.
        {month[0].spent === null && ' Считаем с ' + day.format(known.date) + ': прошлые дни Vercel на нашем тарифе не отдаёт.'}</p>
      <ol>{week.map(({ date, spent }) => <li key={date.getTime()}>
        <span>{spent === null ? <span className="visually-hidden">нет данных</span> : spent ? dollars(spent) : '0'}</span>
        <i aria-hidden="true" style={{ height: spent ? Math.max(4, spent / top * 100) : spent === null ? 0 : 2 }} />
        <time dateTime={date.toLocaleDateString('sv')}>{shortDay.format(date).replace('.', '')}</time>
      </li>)}</ol></>}
  </section>
}
