// Стеклянные детали студии. Вид и движение — из liquid-glass/ (файлы там не править), здесь только наши размеры и цвета.
// Правило: стекло — то, что нажимают. Панели, правки, слои и большие поля остаются обычными.
import { useEffect, useId, useRef, useState } from 'react'
import { getGlassEngine } from './liquid-glass/engine'
import { GlassButton } from './liquid-glass/glass-button'
import { GlassButtonGroup, GlassButtonGroupItem } from './liquid-glass/glass-button-group'
import { GlassCard } from './liquid-glass/glass-card'
import { GlassCounter } from './liquid-glass/glass-counter'
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogTitle } from './liquid-glass/glass-dialog'
import { GlassInput } from './liquid-glass/glass-input'
import { GlassLayer } from './liquid-glass/glass-layer'
import { GlassLens } from './liquid-glass/glass-lens'
import { GlassPopover, GlassPopoverContent, GlassPopoverTrigger } from './liquid-glass/glass-popover'
import { GlassSelect } from './liquid-glass/glass-select'
import { GlassSlideToConfirm } from './liquid-glass/glass-slide-to-confirm'
import { GlassTabs } from './liquid-glass/glass-tabs'

export { GlassButtonGroup, GlassButtonGroupItem }

const blue = 'bg-[var(--acc)] text-white'
const red = 'bg-[#C9302A] text-white'
const lens = 'bg-white/25'
const still = { pointerLight: false }

// Видеокарта готовит стекло один раз, на новом компьютере это до минуты. Начинаем, пока крутится «Кольцо».
// Обычно стекло готовит много мелких заготовок рядом со страницей. Часть из них браузер между запусками не сохраняет:
// стекло появлялось через 10 секунд, а процессор был занят минутами после каждого запуска. Без этого расширения
// заготовок две, на всё сразу, и они сохраняются. Прячем его только на время создания: файлы стекла не трогаем.
export function prepareGlass() {
  const gl = globalThis.WebGL2RenderingContext?.prototype
  if (!gl) return
  const get = gl.getExtension
  gl.getExtension = function (name) { return name === 'KHR_parallel_shader_compile' ? null : get.call(this, name) }
  try { getGlassEngine() } finally { gl.getExtension = get }
}

// Первый запуск: под «Кольцом» по одному разу рисуется каждое стекло студии, чтобы потом ни одно нажатие не ждало видеокарту.
// Готово — onReady. Не дождались за полторы минуты — тоже: без стекла детали остаются обычными и работают.
export function WarmUp({ onReady }) {
  const root = useRef(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!getGlassEngine()) return onReady()
    const started = performance.now()
    const drawn = () => [...root.current.querySelectorAll('[data-glass-host]')].every(host => host.hasAttribute('data-glass-ready'))
    let timer
    const check = () => {
      if (!root.current) return // «Кольцо» уже убрали
      if (performance.now() - started > 90000) return onReady()
      if (!drawn()) return timer = setTimeout(check, 200)
      setOpen(true)
      // Панель рисуется первым же кадром: он и ждёт видеокарту. Через миг после него всё готово.
      timer = setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => { timer = setTimeout(onReady, 300) })), 300)
    }
    check()
    return () => clearTimeout(timer)
  }, [])
  return <div className="warm-up" ref={root} inert aria-hidden="true">
    <Button>1</Button><Button main>1</Button>
    <OnVideo><i /></OnVideo>
    <GlassCard surface="liquid"><i /></GlassCard>
    <GlassPopover open={open}>
      <GlassPopoverTrigger>1</GlassPopoverTrigger>
      <GlassPopoverContent over="edge" align="end" className="!pointer-events-none !opacity-0">1</GlassPopoverContent>
    </GlassPopover>
  </div>
}

// main — единственное главное действие места, синее. Остальные прозрачные.
export function Button({ main, wide, square, danger, className = '', ...rest }) {
  return <GlassButton material={main ? 'tinted' : 'clear'} data-sound={main ? 'main' : undefined}
    className={[main && blue, danger && '!text-[var(--bad)]', wide && 'w-full', square && (rest.size === 'lg' ? 'w-12 !px-0' : 'w-10 !px-0'), className].filter(Boolean).join(' ')} {...rest} />
}

export function LinkButton({ main, className = '', children, ...rest }) {
  return <GlassButton asChild material={main ? 'tinted' : 'clear'} className={(main ? blue + ' ' : '') + className} size={rest.size}>
    <a {...rest} size={undefined}>{children}</a></GlassButton>
}

// Линза, которая переезжает к выбранному. items — кнопки или ссылки со своими ролями; в выбранной лежит <LensMark />.
export function LensBar({ as: Bar = 'div', value, children, className = '', ...rest }) {
  return <Bar data-glass-host="" className={'relative isolate inline-flex w-fit items-center gap-1 rounded-full bg-white/10 p-1 ' + className} {...rest}>
    <GlassLayer surface="hybrid" swell={false} optics={still} />
    <GlassLens value={value} surface="hybrid" />
    {children}
  </Bar>
}
export const lensItem = 'relative inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--link)]'
export function LensMark() {
  return <span aria-hidden="true" data-glass-highlight="" className={'absolute inset-0 rounded-full [[data-glass-moving]_&]:opacity-0 ' + lens} />
}
export function LensLabel({ children }) {
  return <span className="relative z-20 inline-flex items-center gap-1.5">{children}</span>
}

// Один выбор из нескольких, в одну строку.
export function Choice({ label, options, value, onChoose, disabled }) {
  return <GlassTabs aria-label={label} options={disabled ? options.map(option => ({ ...option, disabled: true })) : options} value={value} onValueChange={onChoose}
    className="justify-self-start" highlightClassName={lens} surface="hybrid" />
}

// То же с подписью сверху, вариантов сколько угодно: не влезли — переносятся. options: [значение, слова].
export function Options({ label, options, value, onChoose }) {
  const id = useId()
  const at = options.findIndex(([option]) => option === value)
  const keyDown = event => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const next = (at + step + options.length) % options.length
    onChoose(options[next][0])
    event.currentTarget.querySelectorAll('[role="radio"]')[next].focus()
  }
  return <div className="options"><span id={id}>{label}</span>
    <LensBar value={String(value)} role="radiogroup" aria-labelledby={id} className="max-w-full flex-wrap !rounded-[20px]" onKeyDown={keyDown}>
      {options.map(([option, title], index) => <button key={String(option)} type="button" role="radio" className={lensItem} aria-checked={option === value}
        tabIndex={index === Math.max(at, 0) ? 0 : -1} onClick={() => onChoose(option)}>{option === value && <LensMark />}<LensLabel>{title}</LensLabel></button>)}
    </LensBar>
  </div>
}

// Список, который вытекает из кнопки. options: [значение, слова]; пустое значение — «все».
export function Select({ label, options, value, onChoose, disabled }) {
  return <GlassSelect label={label} className="select !w-full" disabled={disabled} value={value || '*'} onValueChange={next => onChoose(!next || next === '*' ? '' : next)}
    options={options.map(([option, title]) => ({ value: option || '*', label: title }))} />
}

// Редкое — под кнопкой: нажал, и оно раскрылось ниже.
export function More({ label, className = '', children }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return <div className={'more ' + className}>
    <Button aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
      icon={<svg className="more-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>}>{label}</Button>
    <div id={id} className="more-content" hidden={!open}>{open && children}</div>
  </div>
}

// Число, цифры которого прокручиваются до нового значения.
export function Counter({ value }) {
  return <GlassCounter value={value} follow locales="ru-RU" format={twoDigits} />
}
const twoDigits = { maximumFractionDigits: 2 }

// Окно поверх студии. busy — закрыть нельзя, идёт работа. Фокус — на [data-window-focus], если он есть.
// what — что в окне. Открыли другое, пока прежнее тает, — окно остаётся, а прежнее закрытие отменяется.
export function Window({ title, busy, what, onClose, className = '', children }) {
  const [open, setOpen] = useState(true)
  const body = useRef(null)
  const closing = useRef(0)
  useEffect(() => { setOpen(true); return () => clearTimeout(closing.current) }, [what])
  useEffect(() => {
    const frame = requestAnimationFrame(() => body.current?.querySelector('[data-window-focus]')?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  return <GlassDialog open={open} onOpenChange={next => {
    if (next || busy) return
    setOpen(false)
    closing.current = setTimeout(onClose, 160) // окно успевает растаять
  }}>
    <GlassDialogContent dim={0.5} tint={0.86} className="window-pane !w-[min(32rem,calc(100%-2rem))]">
      <GlassDialogTitle>{title}</GlassDialogTitle>
      <div className={'window ' + className} ref={body}>{children}</div>
    </GlassDialogContent>
  </GlassDialog>
}
export function WindowClose({ children, ...rest }) {
  return <GlassDialogClose className="!h-10 !px-4 !text-sm" {...rest}>{children}</GlassDialogClose>
}

// Сообщение в углу. Обычное — стекло, ошибка — красная плашка: её нельзя пропустить.
export function Toast({ bad, onClose, children, ...rest }) {
  const close = onClose && <button type="button" className="icon-button" aria-label="Закрыть сообщение" onClick={onClose}>
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
  return bad ? <p className="toast bad" {...rest}><span>{children}</span>{close}</p> :
    <GlassCard surface="liquid" className="toast !rounded-[20px]" {...rest}><span>{children}</span>{close}</GlassCard>
}

// Кнопка вырастает в панель. place меняется — открыт другой экран, панель закрывается.
export function Popover({ title, label, place, children, className = '' }) {
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [place.view, place.projectId, place.revisionId])
  return <GlassPopover open={open} onOpenChange={setOpen}>
    <GlassPopoverTrigger title={title} className={'!h-10 !gap-2 !px-3.5 !text-sm ' + className}>{label}</GlassPopoverTrigger>
    <GlassPopoverContent over="edge" align="end" aria-label={title} className="!w-80">{children}</GlassPopoverContent>
  </GlassPopover>
}

// Для действий, которые нельзя сделать случайным нажатием. onConfirm возвращает false, если не получилось.
export function Slide({ children, pending, done, onConfirm, disabled, danger, size = 'md' }) {
  const [sending, setSending] = useState(false)
  return <GlassSlideToConfirm size={size} className={danger ? '!text-[var(--bad)]' : '!text-[var(--text)]'} disabled={disabled && !sending} pendingLabel={pending} successLabel={done}
    errorLabel="Не вышло, ещё раз" fillClassName={danger ? red : blue} hint={false} shimmer={false} onConfirm={async () => {
      setSending(true)
      try { if (await onConfirm() === false) throw new Error('not confirmed') } finally { setSending(false) }
    }}>{children}</GlassSlideToConfirm>
}

export function Field({ onChange, className = '', ...rest }) {
  return <GlassInput clearLabel="Очистить" shake={false} onValueChange={value => onChange?.(String(value ?? ''))} className={className} {...rest} />
}

// Прозрачное стекло поверх играющего видео: читает его кадр за кадром.
export function OnVideo({ children, className = '', ...rest }) {
  return <GlassCard surface="clear" live className={'!rounded-full !p-1 flex ' + className} {...rest}>{children}</GlassCard>
}
