// Small pieces shared by the studio screens.
import { LensBar, LensLabel, LensMark, lensItem } from './glass.jsx'

export const icon = (path, size = 20) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>

export const icons = {
  project: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9H3z',
  add: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5',
  film: 'M3 5h18v14H3zM7 5v14m10-14v14M3 10h4m-4 4h4m10-4h4m-4 4h4',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  diagnostics: 'M3 13h4l3-8 4 14 3-6h4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  check: 'M5 12.5l4.5 4.5L19 7',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 5v4M9 15v4',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M7 5h3v14H7zM14 5h3v14h-3z',
  sound: 'M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12',
  soundOff: 'M4 9h4l5-4v14l-5-4H4zM17 9.5l5 5M22 9.5l-5 5',
  expand: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  menu: 'M4 7h16M4 12h16M4 17h16',
  money: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM14.8 9.2C14.300 8.200 13.300 7.800 12 7.800c-1.700 0-2.900.8-2.900 2.100 0 3 6 1.300 6 4.300 0 1.300-1.300 2.100-3.100 2.100-1.500 0-2.600-.6-3-1.700M12 6v12',
  database: 'M4 6c0-1.700 3.600-3 8-3s8 1.300 8 3-3.600 3-8 3-8-1.300-8-3zM4 6v12c0 1.700 3.600 3 8 3s8-1.300 8-3V6M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3',
  files: 'M4 4h10l6 6v10H4zM14 4v6h6M8 14h8M8 17h5',
  links: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  close: 'M6 6l12 12M18 6L6 18',
  down: 'M6 9l6 6 6-6',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M18 10h.01M8 14h8',
  wand: 'M5 19L15 9M17 3v4M15 5h4M19 11v3M17.500 12.500h3M8 4v3M6.500 5.500h3',
  shrink: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5'
}

export const clock = ms => {
  const s = Math.floor((ms ?? 0) / 1000)
  return [Math.floor(s / 60), s % 60].map(v => String(v).padStart(2, '0')).join(':')
}
export const date = value => new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))

// A builder counts as online if it reported in the last 35 seconds.
export const onlineWorkers = workers => workers.filter(worker => Date.now() - Date.parse(worker.lastSeen) < 35000)

export const catalogHref = (projectId, revisionId) =>
  '#/presets' + (projectId ? '/' + projectId : '') + (projectId && revisionId ? '/' + revisionId : '')
export const projectHref = (projectId, revisionId) => '#/' + projectId + (revisionId ? '/' + revisionId : '')

// A tab list: only the chosen tab is in the Tab order, ←/→ move between tabs.
// preventDefault() tells the player's shortcuts to leave the arrow alone.
// Tab `key` gets the id `<id><key>-tab` and controls the panel `<id><key>-panel`; two tabs can share one: `panel`.
export function Tabs({ id, label, tabs, current, onChoose, className }) {
  function keyDown(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const index = tabs.findIndex(tab => tab.key === current)
    const { key } = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
    onChoose(key)
    document.getElementById(id + key + '-tab')?.focus()
  }
  return <LensBar value={current} className={className} role="tablist" aria-label={label}>
    {tabs.map(tab => <button key={tab.key} type="button" id={id + tab.key + '-tab'} role="tab" className={lensItem}
      aria-selected={current === tab.key} aria-controls={id + (tab.panel ?? tab.key) + '-panel'} tabIndex={current === tab.key ? 0 : -1}
      onKeyDown={keyDown} onClick={() => onChoose(tab.key)}>{current === tab.key && <LensMark />}<LensLabel>{tab.label}</LensLabel></button>)}
  </LensBar>
}

// Полоса сборки. Пока процентов нет, она просто движется.
export function BuildBar({ percent }) {
  return Number.isFinite(percent) ? <i className="working known" role="progressbar" aria-label="Готово" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}
    style={{ '--done': percent + '%' }} /> : <i className="working" aria-hidden="true" />
}

export function Brand() {
  return <div className="brand">Production <span>Studio</span></div>
}

export function StatusBadge({ status }) {
  return <span className={'status status-' + status.key}>{status.label}</span>
}
