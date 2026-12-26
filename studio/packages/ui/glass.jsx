// Стеклянные детали студии. Вид и движение — из liquid-glass/ (файлы там не править), здесь только наши размеры и цвета.
// Правило: стекло — то, что нажимают. Панели, правки, слои и большие поля остаются обычными.
import { useEffect, useRef, useState } from 'react'
import { announceGlass, getGlassEngine } from './liquid-glass/engine'
import { GlassButton } from './liquid-glass/glass-button'
import { GlassButtonGroup, GlassButtonGroupItem } from './liquid-glass/glass-button-group'
import { GlassCard } from './liquid-glass/glass-card'
import { GlassInput } from './liquid-glass/glass-input'
import { GlassLayer } from './liquid-glass/glass-layer'
import { GlassLens } from './liquid-glass/glass-lens'
import { GlassPopover, GlassPopoverContent, GlassPopoverTrigger } from './liquid-glass/glass-popover'
import { GlassSlideToConfirm } from './liquid-glass/glass-slide-to-confirm'
import { GlassTabs } from './liquid-glass/glass-tabs'

export { GlassButtonGroup, GlassButtonGroupItem }

const blue = 'bg-[var(--acc)] text-white'
const lens = 'bg-white/25'
const still = { pointerLight: false }

// Видеокарта готовит стекло один раз, на новом компьютере это несколько секунд. Начинаем, пока крутится «Кольцо».
export function prepareGlass() {
  if (getGlassEngine()) announceGlass('frame', 'bend', 'pass')
}

// Первый запуск: под «Кольцом» по одному разу рисуется каждое стекло студии, чтобы потом ни одно нажатие не ждало видеокарту.
// Готово — onReady. Не дождались за 40 секунд — тоже: без стекла детали остаются обычными и работают.
export function WarmUp({ onReady }) {
  const root = useRef(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!getGlassEngine()) return onReady()
    const started = performance.now()
    const drawn = () => [...root.current.querySelectorAll('[data-glass-host]')].every(host => host.hasAttribute('data-glass-ready'))
    let timer
    const check = () => {
      if (performance.now() - started > 40000) return onReady()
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
    <GlassPopover open={open}>
      <GlassPopoverTrigger>1</GlassPopoverTrigger>
      <GlassPopoverContent over="edge" align="end" className="!pointer-events-none !opacity-0">1</GlassPopoverContent>
    </GlassPopover>
  </div>
}

// main — единственное главное действие места, синее. Остальные прозрачные.
export function Button({ main, wide, square, className = '', ...rest }) {
  return <GlassButton material={main ? 'tinted' : 'clear'} data-sound={main ? 'main' : undefined}
    className={[main && blue, wide && 'w-full', square && (rest.size === 'lg' ? 'w-12 !px-0' : 'w-10 !px-0'), className].filter(Boolean).join(' ')} {...rest} />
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

// Один выбор из нескольких.
export function Choice({ label, options, value, onChoose }) {
  return <GlassTabs aria-label={label} options={options} value={value} onValueChange={onChoose} highlightClassName={lens} surface="hybrid" />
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
export function Slide({ children, pending, done, onConfirm, disabled, size = 'md' }) {
  const [sending, setSending] = useState(false)
  return <GlassSlideToConfirm size={size} className="!text-[var(--text)]" disabled={disabled && !sending} pendingLabel={pending} successLabel={done}
    errorLabel="Не вышло, ещё раз" fillClassName={blue} hint={false} shimmer={false} onConfirm={async () => {
      setSending(true)
      try { if (await onConfirm() === false) throw new Error('not confirmed') } finally { setSending(false) }
    }}>{children}</GlassSlideToConfirm>
}

export function Field({ onChange, className = '', ...rest }) {
  return <GlassInput clearLabel="Очистить" shake={false} onValueChange={value => onChange(String(value ?? ''))} className={className} {...rest} />
}

// Прозрачное стекло поверх играющего видео: читает его кадр за кадром.
export function OnVideo({ children, className = '', ...rest }) {
  return <GlassCard surface="clear" live className={'!rounded-full !p-1 flex ' + className} {...rest}>{children}</GlassCard>
}
