import { ownFamily, captionBox, contrast, fonts, readableOn, fittedBox, spaceOf, tidy, wordWidth } from '../contracts/looks.mjs'
import { captionBand, icons } from '../contracts/sketch.mjs'
import { besideOf, halfOf, onVideo, panelBox, panelShare } from './stage.mjs'

// Рисует графику и субтитры в стиле ролика для момента времени t. Без React и Remotion внутри: функция h (createElement)
// приходит снаружи, поэтому один и тот же код работает в сборщике (editor) и на экране «Стили и приёмы» (packages/ui).

// Тень под буквами на видео: плотный тёмный край держит белые буквы даже на белой рубашке, широкий ореол — на пёстром фоне.
// Слоёв много намеренно: одна мягкая тень на светлом кадре не видна (проверка 2026-12-24).
export const letterShadow = unit => [[0, 0.03, 0.04, 0.9], [0, 0, 0.07, 0.85], [0, 0, 0.13, 0.7], [0, 0.04, 0.3, 0.6], [0, 0, 0.6, 0.45]]
  .map(([x, y, blur, alpha]) => `${x}px ${(unit * y).toFixed(2)}px ${(unit * blur).toFixed(2)}px rgba(0,0,0,${alpha})`).join(', ')

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value))
const ease = value => 1 - (1 - clamp(value)) ** 3
const inOut = value => { const v = clamp(value); return v < 0.5 ? 4 * v ** 3 : 1 - (-2 * v + 2) ** 3 / 2 }
const back = value => { const v = clamp(value) - 1; return 1 + 2.4 * v ** 3 + 1.4 * v ** 2 }
const speed = { calm: 520, snappy: 200, bouncy: 380, typed: 260 }
// Знака нет в основном шрифте (например ₽) — берётся второй шрифт стиля.
const family = (key, look) => [...new Set([key, look.fonts.body, 'golos'])].map(name => '"' + (name === 'own' ? ownFamily(look.fontFile) : fonts[name].family) + '"').join(', ') + ', Arial, sans-serif'

// Одинаковая «случайность» в каждом кадре.
function seeded(text) {
  let state = 2166136261
  for (const char of String(text)) state = Math.imul(state ^ char.codePointAt(0), 16777619)
  return () => {
    state = Math.imul(state ^ state >>> 15, 2246822519) + 0x6D2B79F5 | 0
    const mixed = Math.imul(state ^ state >>> 13, 3266489917)
    return ((mixed ^ mixed >>> 16) >>> 0) / 4294967296
  }
}
function torn(seed) {
  const random = seeded(seed)
  const points = []
  const steps = 22
  for (let i = 0; i <= steps; i++) points.push([100 * i / steps, random() * 9])
  for (let i = 1; i < 5; i++) points.push([100 - random() * 1.4, 100 * i / 5])
  for (let i = steps; i >= 0; i--) points.push([100 * i / steps, 91 + random() * 9])
  for (let i = 4; i > 0; i--) points.push([random() * 1.4, 100 * i / 5])
  return 'polygon(' + points.map(([x, y]) => x.toFixed(2) + '% ' + y.toFixed(2) + '%').join(',') + ')'
}

const noise = (frequency, alpha, size) => 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size +
  '"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="' + frequency + '" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 ' + alpha +
  '"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>') + '")'
const paperNoise = 'radial-gradient(circle at 50% 42%, rgba(255,255,255,.16), rgba(0,0,0,.07) 100%),' + noise('0.55 0.8', '0.34 -0.16', 320)
const grainNoise = noise('0.9', '0.34 -0.17', 260)

function textureStyle(look, side, ink) {
  const thin = Math.max(1, side * 0.0018)
  const mark = ink + '30'
  if (look.texture === 'grid') {
    const cell = side / 12
    return { backgroundImage: `linear-gradient(${mark} ${thin}px, transparent ${thin}px), linear-gradient(90deg, ${mark} ${thin}px, transparent ${thin}px)`, backgroundSize: cell + 'px ' + cell + 'px' }
  }
  if (look.texture === 'dots') return { backgroundImage: `radial-gradient(${ink}33 ${thin * 1.4}px, transparent ${thin * 1.8}px)`, backgroundSize: side / 20 + 'px ' + side / 20 + 'px' }
  if (look.texture === 'paper') return { backgroundImage: paperNoise, backgroundSize: `100% 100%, ${side * 0.4}px ${side * 0.4}px` }
  if (look.texture === 'grain') return { backgroundImage: grainNoise, backgroundSize: `${side * 0.36}px ${side * 0.36}px` }
  return null
}

// Ширина числа в кеглях: пробелы между разрядами уже цифр.
const wideAs = (text, font) => [...text].reduce((sum, letter) => sum + (/\s/.test(letter) ? spaceOf(font) : fonts[font].glyph[0] * 0.98), 0)

export function createScene(h) {
  const colorOf = (look, value) => value === 'onaccent' ? readableOn(look.colors.accent, look.colors) :
    value === 'onaccent2' ? readableOn(look.colors.accent2, look.colors) : look.colors[value] ?? value

  // Акцент без коробки: маркер или черта под словами, как принято в стиле.
  const accentMark = look => look.plate === 'marker' ? 'marker' : look.plate === 'none' ? 'none' : 'underline'

  function plateStyle(look, kind, fill, size, seed, side) {
    const on = readableOn(fill, look.colors)
    const pad = { padding: '0.2em 0.48em 0.24em' }
    const round = look.radius * side / 100
    if (kind === 'solid') return { ...pad, backgroundColor: fill, color: on, borderRadius: round }
    if (kind === 'pill') return { ...pad, padding: '0.28em 0.8em 0.32em', backgroundColor: fill, color: on, borderRadius: size * 1.2 }
    if (kind === 'outline') return { ...pad, backgroundColor: look.colors.paper + 'E6', color: look.colors.ink, border: `${Math.max(2, look.line * side / 100)}px solid ${fill}`, borderRadius: round }
    if (kind === 'torn') return { padding: '0.34em 0.56em 0.4em', backgroundColor: fill, color: on, clipPath: torn(seed) }
    return null
  }
  // Маркер и подчёркивание — фоном строки, поэтому ложатся под каждую строку длинного текста.
  function lineMark(look, kind, fill, share) {
    const width = clamp(share) * 100
    if (kind === 'marker') return { backgroundImage: `linear-gradient(${fill}, ${fill})`, backgroundRepeat: 'no-repeat', backgroundSize: width + '% 78%', backgroundPosition: '0 62%', color: readableOn(fill, look.colors), padding: '0 0.18em', borderRadius: '0.3em 0.12em 0.34em 0.1em' }
    if (kind === 'underline') return { backgroundImage: `linear-gradient(${fill}, ${fill})`, backgroundRepeat: 'no-repeat', backgroundSize: width + '% 0.07em', backgroundPosition: '0 96%', paddingBottom: '0.08em' }
    return null
  }

  const fallback = look => look.motion === 'bouncy' ? 'pop' : look.motion === 'snappy' ? 'left' : look.motion === 'typed' ? 'fade' : 'rise'
  function enterOf(item, look) {
    if (item.enter && item.enter !== 'auto') return item.enter
    if (['line', 'path', 'icon', 'ring'].includes(item.kind)) return 'draw'
    if (item.kind === 'sticker') return 'throw'
    if (item.kind === 'text' && look.motion === 'typed') return 'type'
    if (item.kind === 'number' || item.kind === 'bars') return 'fade'
    return fallback(look)
  }

  function movement(item, look, t, side) {
    const enter = enterOf(item, look)
    const lasts = item.enterMs ?? (enter === 'throw' ? 420 : enter === 'draw' ? Math.max(420, speed[look.motion]) : speed[look.motion])
    const raw = (t - (item.at ?? 0)) / lasts
    const p = look.motion === 'bouncy' ? back(raw) : ease(raw)
    const state = { x: 0, y: 0, scale: 1, rotate: item.rotate ?? 0, opacity: item.opacity ?? 1, progress: clamp(raw), eased: inOut(raw) }
    const quick = clamp(raw * 2.4)
    if (enter === 'fade') state.opacity *= clamp(raw)
    else if (enter === 'pop') { state.scale = 0.35 + 0.65 * (look.motion === 'bouncy' ? p : back(raw)); state.opacity *= quick }
    else if (enter === 'grow') state.scale = Math.max(0.001, p)
    else if (enter === 'throw') {
      // Картинку выкидывают снизу: вылетает с поворотом, проскакивает место и садится.
      const k = back(raw)
      state.y = side * 0.55 * (1 - k)
      state.scale = 0.55 + 0.45 * k
      state.rotate += (item.x > 50 ? 26 : -26) * (1 - k)
      state.opacity *= clamp(raw * 5)
    }
    else if (['rise', 'drop', 'left', 'right'].includes(enter)) {
      const far = side * (look.motion === 'calm' ? 0.045 : 0.16) * (1 - p)
      if (enter === 'rise') state.y = far
      if (enter === 'drop') state.y = -far
      if (enter === 'left') state.x = -far
      if (enter === 'right') state.x = far
      state.opacity *= quick
    }
    if (item.to) {
      const { at = (item.at ?? 0) + lasts, ms = 700, x, y, scale, rotate, opacity } = item.to
      const k = inOut((t - at) / ms)
      if (x !== undefined) state.shiftX = (x - item.x) * k
      if (y !== undefined) state.shiftY = (y - item.y) * k
      if (scale !== undefined) state.scale *= 1 + (scale - 1) * k
      if (rotate !== undefined) state.rotate += (rotate - (item.rotate ?? 0)) * k
      if (opacity !== undefined) state.opacity *= 1 + (opacity / (item.opacity ?? 1) - 1) * k
    }
    const wave = Math.sin(t / 1000 * Math.PI * 2 / 2.4)
    if (item.loop === 'float') state.y += wave * side * 0.008
    if (item.loop === 'pulse') state.scale *= 1 + wave * 0.025
    if (item.loop === 'spin') state.rotate += t / 1000 * 60
    if (item.loop === 'shake') state.rotate += Math.sin(t / 1000 * Math.PI * 2 * 5) * 1.6
    const leave = item.out ?? null
    if (leave !== null) state.opacity *= 1 - clamp((t - leave) / 180)
    return { ...state, enter }
  }

  function curveOf(points) {
    if (points.length < 3) return 'M' + points.map(point => point.join(' ')).join(' L')
    let d = 'M' + points[0].join(' ')
    for (let i = 0; i < points.length - 1; i++) {
      const [a, b, c, e] = [points[i - 1] ?? points[i], points[i], points[i + 1], points[i + 2] ?? points[i + 1]]
      d += ' C' + [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6, c[0], c[1]].map(v => v.toFixed(2)).join(' ')
    }
    return d
  }
  // Линия рисуется от начала к концу; pathLength=1 избавляет от измерения длины.
  const drawn = (progress, dashed) => progress >= 1 ? dashed ? { strokeDasharray: dashed } : {} : { pathLength: 1, strokeDasharray: '1 1', strokeDashoffset: 1 - progress }

  function body(item, context, move) {
    const { look, width, height, side, image, onDark, t } = context
    const px = value => value * side / 100
    const thick = value => Math.max(1.5, px(value ?? look.line))
    const base = onDark ? 'text' : 'ink'
    const rough = look.rough ? { filter: 'url(#studio-rough)' } : {}
    const progress = move.enter === 'draw' ? move.eased : 1

    if (item.kind === 'text' || item.kind === 'number') {
      const font = item.font === 'body' ? look.fonts.body : look.fonts.head
      const head = item.font !== 'body'
      const upper = item.upper ?? (head && look.headCase === 'upper')
      const maxWidth = (item.w ?? 86) * width / 100
      let shown = item.kind === 'text' ? tidy(item.text) : item.text
      if (item.kind === 'number') {
        // Число встаёт на место. Набегает, только если задано, откуда.
        const from = item.from ?? item.value
        const k = ease((t - (item.at ?? 0)) / (item.countMs ?? 900))
        const digits = Number.isInteger(item.value) && Number.isInteger(from) ? 0 : 1
        const say = value => (item.prefix ?? '') + value.toFixed(digits).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (item.suffix ?? '')
        shown = say(from + (item.value - from) * k)
        // Ширина считается по итоговому числу, чтобы кегль не прыгал, пока цифры набегают.
        item = { ...item, size: Math.min(item.size, maxWidth / side * 100 / wideAs(say(item.value), font)) }
      }
      const kind = item.kind === 'number' ? 'none' : !item.plate ? 'none' : item.plate === 'auto' ? look.plate : item.plate === 'accent' ? accentMark(look) : item.plate
      const size = item.kind === 'number' ? px(item.size) : fittedBox(shown, px(item.size), maxWidth * (['none', 'underline'].includes(kind) ? 1 : kind === 'marker' ? 0.93 : 0.84), item.h ? item.h * height / 100 : 0, font, upper, kind === 'underline' ? 1.24 : head ? 1.08 : 1.2)
      const fill = colorOf(look, item.plateColor ?? 'accent')
      const plate = plateStyle(look, kind, fill, size, shown, side)
      // markMs — маркер идёт по строкам вслед за голосом, а не разом под всем текстом.
      const slow = item.markMs !== undefined
      const mark = lineMark(look, kind, fill, slow ? clamp((t - (item.at ?? 0) - 160) / item.markMs) : ease((t - (item.at ?? 0) - 160) / 420))
      const align = item.align ?? 'center'
      const letters = move.enter === 'type' && item.kind === 'text' ? Math.ceil(shown.length * clamp((t - (item.at ?? 0)) / (item.enterMs ?? Math.min(1100, shown.length * 34)))) : null
      const struck = item.strikeAt === undefined ? 0 : ease((t - item.strikeAt) / 320)
      const inner = letters === null ? shown : [h('span', { key: 'on' }, shown.slice(0, letters)), h('span', { key: 'off', style: { opacity: 0 } }, shown.slice(letters))]
      return h('div', { style: {
        position: 'relative', width: 'max-content', maxWidth, boxSizing: 'border-box', textAlign: align, fontFamily: family(font, look), fontSize: size,
        fontWeight: item.weight ?? (head ? look.headWeight : 600), fontStyle: (item.italic ?? (head && look.headItalic)) ? 'italic' : 'normal',
        textTransform: upper ? 'uppercase' : 'none', lineHeight: kind === 'underline' ? 1.24 : head ? 1.08 : 1.2, letterSpacing: head && size > side * 0.09 ? '-0.015em' : 0,
        color: colorOf(look, item.color ?? base), textWrap: 'balance', whiteSpace: item.kind === 'number' ? 'nowrap' : 'pre-line',
        fontVariantNumeric: 'lining-nums tabular-nums',
        ...(onDark && !plate && kind !== 'marker' && contrast(colorOf(look, item.color ?? base), '#000000') > 7 ? { textShadow: letterShadow(size) } : {}),
        ...plate, ...(plate && item.color && contrast(colorOf(look, item.color), fill) >= 3 ? { color: colorOf(look, item.color) } : {}), ...(plate && look.tilt ? { rotate: -look.tilt + 'deg' } : {})
      } }, mark ? h('span', { style: { ...mark, ...(slow ? { padding: 0 } : { boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' }), ...(item.color ? { color: colorOf(look, item.color) } : {}) } }, inner) : inner,
      // Зачёркивание: та же строка поверх, но видна только черта, поэтому она точно ложится на каждую строку.
      struck > 0 && h('div', { key: 'strike', style: { position: 'absolute', inset: 0, padding: 'inherit' } }, h('span', { style: { color: 'transparent', textShadow: 'none', backgroundImage: `linear-gradient(${colorOf(look, 'accent')}, ${colorOf(look, 'accent')})`,
        backgroundRepeat: 'no-repeat', backgroundSize: struck * 100 + '% 0.09em', backgroundPosition: '0 56%', boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' } }, shown)))
    }
    if (item.kind === 'box') {
      const stroke = item.stroke ?? (item.fill ? null : base)
      return h('div', { style: { width: item.w * width / 100, height: item.h * height / 100, boxSizing: 'border-box', borderRadius: px(item.radius ?? look.radius),
        ...(item.fill ? { backgroundColor: colorOf(look, item.fill) } : {}), ...(stroke ? { border: thick(item.line) + 'px solid ' + colorOf(look, stroke) } : {}), ...rough } })
    }
    if (item.kind === 'circle') {
      const stroke = item.stroke ?? (item.fill ? null : base)
      return h('div', { style: { width: px(item.size), height: px(item.size), boxSizing: 'border-box', borderRadius: '50%',
        ...(item.fill ? { backgroundColor: colorOf(look, item.fill) } : {}), ...(stroke ? { border: thick(item.line) + 'px solid ' + colorOf(look, stroke) } : {}), ...rough } })
    }
    if (item.kind === 'sticker') {
      const src = context.sticker(item.name)
      return src ? h(context.Image, { src, style: { display: 'block', width: px(item.size), height: px(item.size), objectFit: 'contain', filter: `drop-shadow(0 ${px(0.8)}px ${px(1.2)}px rgba(0,0,0,.35))` } }) : null
    }
    if (item.kind === 'image') {
      const src = image(item.asset)
      return src ? h(context.Image, { src, style: { display: 'block', width: item.w * width / 100, height: item.h * height / 100, objectFit: item.fit ?? 'cover', borderRadius: px(item.radius ?? look.radius),
        ...(item.border ? { border: thick(look.line * 1.6) + 'px solid ' + colorOf(look, item.border), boxSizing: 'border-box' } : {}) } }) : null
    }
    if (item.kind === 'bars') {
      const max = Math.max(...item.values)
      const label = px(item.size ?? 4.6)
      // Остальные столбики не спорят с главным: второй цвет стиля, а если он занят или не виден — бледный тёмный.
      const second = look.colors.accent2 !== colorOf(look, item.color ?? 'accent') && contrast(look.colors.accent2, look.colors.paper) > 1.35 ? 'accent2' : 'ink'
      return h('div', { style: { width: item.w * width / 100, height: item.h * height / 100, display: 'flex', gap: '4%', alignItems: 'stretch' } }, item.values.map((value, index) => {
        const grown = ease((t - (item.at ?? 0) - index * 130) / 620)
        const strong = index === (item.accentIndex ?? item.values.indexOf(max))
        const say = Number.isInteger(value) ? String(value) : value.toFixed(1).replace('.', ',')
        return h('div', { key: index, style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', fontFamily: family(look.fonts.body, look), color: colorOf(look, base), fontVariantNumeric: 'lining-nums tabular-nums' } },
          h('div', { style: { flex: 1, width: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' } },
            h('div', { style: { fontSize: label * 1.35, fontWeight: 700, opacity: clamp(grown * 2), lineHeight: 1.3 } }, say.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')),
            h('div', { style: { width: '100%', height: 78 * value / max * grown + '%', borderRadius: px(Math.min(look.radius, 2.4)), backgroundColor: colorOf(look, strong ? item.color ?? 'accent' : second), ...(second === 'ink' && !strong ? { opacity: 0.28 } : {}), ...rough } })),
          item.labels && h('div', { style: { fontSize: Math.min(label, item.w * width / 100 / item.values.length * 0.92 / Math.max(...item.labels.map(text => wordWidth(text, look.fonts.body, false)))), fontWeight: 600, lineHeight: 1.2, marginTop: label * 0.4, whiteSpace: 'nowrap' } }, item.labels[index]))
      }))
    }
    const vector = (box, sizePx, children) => h('svg', { width: sizePx, height: sizePx, viewBox: box, style: { display: 'block', overflow: 'visible', ...rough } }, children)
    const round = { strokeLinecap: look.radius ? 'round' : 'butt', strokeLinejoin: 'round' }
    if (item.kind === 'icon') {
      return vector('0 0 24 24', px(item.size), h('path', { d: icons[item.name], fill: 'none', stroke: colorOf(look, item.color ?? base),
        strokeWidth: thick(item.line ?? Math.max(0.8, look.line)) * 24 / px(item.size), strokeLinecap: 'round', strokeLinejoin: 'round', ...drawn(progress) }))
    }
    if (item.kind === 'path') {
      return vector('0 0 100 100', px(item.size), h('path', { d: item.d, fill: item.fill ? colorOf(look, item.fill) : 'none', ...(item.fill && progress < 1 ? { fillOpacity: progress } : {}),
        ...(item.stroke || !item.fill ? { stroke: colorOf(look, item.stroke ?? base), strokeWidth: thick(item.line) * 100 / px(item.size), ...round, ...drawn(progress) } : {}) }))
    }
    if (item.kind === 'ring') {
      const stroke = px(item.line ?? 5)
      const sizePx = px(item.size)
      const ring = { cx: sizePx / 2, cy: sizePx / 2, r: (sizePx - stroke) / 2, fill: 'none', strokeWidth: stroke }
      return h('svg', { width: sizePx, height: sizePx, style: { display: 'block', overflow: 'visible', transform: 'rotate(-90deg)', ...rough } },
        h('circle', { key: 'track', ...ring, stroke: colorOf(look, item.track ?? base), opacity: item.track ? 1 : 0.16 }),
        h('circle', { key: 'value', ...ring, stroke: colorOf(look, item.color ?? 'accent'), strokeLinecap: look.radius ? 'round' : 'butt', pathLength: 100,
          strokeDasharray: Math.max(0.001, item.value * ease((t - (item.at ?? 0)) / (item.enterMs ?? 1100))) + ' 100' }))
    }
    return null
  }

  function lineOf(item, context, move, key) {
    const { look, width, height, side, onDark } = context
    const points = item.points.map(([x, y]) => [x * width / 100, y * height / 100])
    const stroke = Math.max(1.5, (item.line ?? look.line) * side / 100)
    const color = colorOf(look, item.color ?? (onDark ? 'text' : 'ink'))
    const progress = move.enter === 'draw' ? move.eased : 1
    const [from, to] = [points.at(-2), points.at(-1)]
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0])
    const head = Math.max(stroke * 4, side * 0.03)
    const tip = side => [to[0] - head * Math.cos(angle + side * 0.5), to[1] - head * Math.sin(angle + side * 0.5)].map(v => v.toFixed(1)).join(' ')
    const paint = { fill: 'none', stroke: color, strokeWidth: stroke, strokeLinecap: look.radius || item.arrow ? 'round' : 'butt', strokeLinejoin: 'round' }
    return h('svg', { key, width, height, style: { position: 'absolute', inset: 0, overflow: 'visible', opacity: move.opacity, transform: `translate(${move.x}px, ${move.y}px)`, ...(look.rough ? { filter: 'url(#studio-rough)' } : {}) } },
      h('path', { key: 'line', d: item.curve ? curveOf(points) : 'M' + points.map(point => point.join(' ')).join(' L'), ...paint, ...drawn(progress, item.dashed ? stroke * 2.5 + ' ' + stroke * 2.2 : null) }),
      item.arrow && progress > 0.86 && h('path', { key: 'tip', d: 'M' + tip(1) + ' L' + to.join(' ') + ' L' + tip(-1), ...paint, opacity: clamp((progress - 0.86) / 0.14) }))
  }

  // Рисунок целиком. t — миллисекунды от начала вставки, duration — её длина.
  // joined — соседняя вставка стоит встык и держит ту же половину экрана.
  function Sketch({ sketch, look, width, height, t, duration, joined, image = () => null, sticker = () => null, Image = 'img' }) {
    const side = Math.min(width, height)
    const { background } = sketch
    const full = !onVideo(background)
    const fill = full ? colorOf(look, background) : null
    // Буквы на цветном фоне: если свой цвет стиля там не читается, берётся читаемый.
    const ground = full && background !== 'paper' ? { ...look, colors: { ...look.colors, ink: contrast(look.colors.ink, fill) >= 4.5 ? look.colors.ink : readableOn(fill, look.colors) } } : look
    const opening = full ? look.motion === 'snappy' ? 160 : look.motion === 'bouncy' ? 300 : 260 : 200
    const p = ease(t / opening)
    const beside = besideOf(sketch)
    const panel = panelBox(height > width, halfOf(sketch) || 50)
    const share = beside ? panelShare(t, duration, look.motion, joined, sketch.open) : 1
    // Цветной фон уходит склейкой: растворяясь, он просвечивал бы лицом.
    const gone = duration && !full ? clamp((duration - t) / 160) : 1
    // Полный экран не стоит мёртво: едва заметный наезд за всю вставку.
    const drift = full && !beside && duration ? 1 + 0.03 * clamp(t / duration) : 1
    const reveal = !full ? {} : beside ? { left: panel.x + '%', top: panel.y + '%', width: panel.w + '%', height: panel.h + '%', right: 'auto', bottom: 'auto', overflow: 'hidden',
      transform: height > width ? `translateY(${(share - 1) * 100}%)` : `translateX(${(share - 1) * 100}%)` } : look.motion === 'snappy' ? { clipPath: `inset(0 ${(1 - p) * 100}% 0 0)` } :
      look.motion === 'bouncy' ? { clipPath: `circle(${p * 75}% at 50% 50%)` } : { clipPath: `inset(0 0 ${(1 - p) * 100}% 0)` }
    const context = { look: ground, width, height, side, t, image, sticker, Image, onDark: !full }
    return h('div', { style: { position: 'absolute', inset: 0, overflow: 'hidden', opacity: gone } },
      h('div', { style: { position: 'absolute', inset: 0, ...reveal } },
        look.rough && h('svg', { key: 'filter', width: 0, height: 0, style: { position: 'absolute' } }, h('filter', { id: 'studio-rough', x: '-10%', y: '-10%', width: '120%', height: '120%' },
          h('feTurbulence', { type: 'fractalNoise', baseFrequency: 14 / side, numOctaves: 2, seed: 3, result: 'n' }), h('feDisplacementMap', { in: 'SourceGraphic', in2: 'n', scale: side * 0.011 }))),
        full && h('div', { key: 'ground', style: { position: 'absolute', inset: 0, backgroundColor: fill } }),
        full && look.texture !== 'none' && h('div', { key: 'texture', style: { position: 'absolute', inset: 0, ...textureStyle(look, side, ground.colors.ink) } }),
        background === 'dim' && h('div', { key: 'dim', style: { position: 'absolute', inset: 0, backgroundColor: `rgba(0,0,0,${0.58 * p})` } }),
        background === 'shade' && h('div', { key: 'shade', style: { position: 'absolute', inset: 0, opacity: p, background: shadeUnder(sketch, height > width) } }),
        h('div', { key: 'content', style: { position: 'absolute', left: 0, top: 0, width, height, ...(drift === 1 ? {} : { transform: `scale(${drift.toFixed(5)})`, transformOrigin: '50% 42%' }) } }, sketch.elements.map((item, index) => {
          // Склейка: первые надписи стоят уже в её кадре, иначе половина мигает пустой.
          const ready = beside && sketch.open === 'cut' && !['line', 'bars'].includes(item.kind) && (item.at ?? 0) <= 180
          if (t < (item.at ?? 0) && !ready) return null
          const move = movement(ready ? { ...item, enter: 'none' } : item, ground, t, side)
          if (move.opacity <= 0.001) return null
          if (item.kind === 'line') return lineOf(item, context, move, index)
          const align = item.align ?? 'center'
          const half = (item.w ?? 86) / 2
          const x = item.x + (move.shiftX ?? 0) + (align === 'left' ? -half : align === 'right' ? half : 0)
          return h('div', { key: index, style: { position: 'absolute', left: x * width / 100, top: (item.y + (move.shiftY ?? 0)) * height / 100, opacity: move.opacity,
            transform: `translate(${align === 'left' ? 0 : align === 'right' ? -100 : -50}%, ${item.valign === 'top' ? 0 : item.valign === 'bottom' ? -100 : -50}%) translate(${move.x.toFixed(2)}px, ${move.y.toFixed(2)}px) rotate(${move.rotate.toFixed(3)}deg) scale(${move.scale.toFixed(4)})`,
            transformOrigin: '50% 50%' } }, body(item, context, move))
        }))))
  }

  // Затемнение только там, где стоят надписи: лицо остаётся светлым.
  function shadeUnder(sketch, vertical) {
    const texts = sketch.elements.filter(item => ['text', 'number'].includes(item.kind)).map(item => ({ ...item, h: item.h ?? (item.kind === 'number' ? item.size * (vertical ? 0.62 : 1.1) : 8) }))
    if (!texts.length) return 'none'
    if (!vertical) {
      const right = Math.max(...texts.map(item => item.x + (item.w ?? 86) / 2))
      const [from, to] = [Math.min(...texts.map(item => item.x - (item.w ?? 86) / 2)), right]
      return from + to > 100 ? `linear-gradient(270deg, rgba(0,0,0,.72) ${100 - to}%, rgba(0,0,0,.6) ${100 - from - 6}%, rgba(0,0,0,0) ${100 - from + 14}%)` :
        `linear-gradient(90deg, rgba(0,0,0,.72) ${from}%, rgba(0,0,0,.6) ${to - 6}%, rgba(0,0,0,0) ${to + 14}%)`
    }
    const [from, to] = [Math.min(...texts.map(item => item.y - (item.h ?? 8) / 2)), Math.max(...texts.map(item => item.y + (item.h ?? 8) / 2))]
    return to < 40 ? `linear-gradient(180deg, rgba(0,0,0,.7) 0%, rgba(0,0,0,.6) ${to - 2}%, rgba(0,0,0,0) ${to + 12}%)` :
      `linear-gradient(180deg, rgba(0,0,0,0) ${from - 12}%, rgba(0,0,0,.56) ${from + 2}%, rgba(0,0,0,.62) 100%)`
  }

  // Субтитр. words — [{ text, startMs, endMs }] от начала титра; paper — под титром светлая или цветная графика.
  // share — насколько половина открыта: титр выезжает вместе с ней.
  // half — сколько процентов экрана заняла графика рядом с человеком: титр уходит к ней в вертикальном кадре и к человеку в широком.
  function Caption({ text, words, look, width, height, t, ground = null, half = 0, share = 1 }) {
    const beside = half > 0
    const { captions } = look
    const vertical = height > width
    const side = Math.min(width, height)
    const font = look.fonts[captions.font]
    const upper = captions.case === 'upper'
    // Правее 86% ниже 40% высоты — кнопки соцсетей, поэтому строка в вертикальном кадре уже.
    const maxWidth = width * (vertical ? beside ? 0.78 : 0.74 : beside ? (94 - half) / 100 : 0.76)
    const [top, bottom] = captionBand(vertical, half)
    const size = fittedBox(text, (beside ? Math.max(Math.min(captions.size, 4.8), captions.size * 0.8) : captions.size * (vertical ? 1 : 0.92)) * side / 100,
      // Рядом с графикой строки обязаны поместиться в свою полосу.
      maxWidth, beside && vertical ? (bottom - top) / 100 * height : 0, font, upper, 1.21)
    const under = ground ? colorOf(look, ground) : null
    // На самой графике плашка не нужна: фон ровный, а тёмный прямоугольник спорит с рисунком и теснит подписи.
    const box = captions.back === 'box' && !under
    let color = look.colors[captions.color]
    if (under && !box && contrast(color, under) < 4.5) color = readableOn(under, look.colors)
    const active = look.colors[captions.activeColor]
    const p = clamp(t / (look.motion === 'snappy' ? 90 : 150))
    const enter = captions.enter === 'fade' ? { opacity: p } : captions.enter === 'pop' ? { transform: `scale(${0.82 + 0.18 * back(p)})` } :
      captions.enter === 'rise' ? { opacity: p, transform: `translateY(${(1 - ease(p)) * side * 0.02}px)` } : {}
    const outline = size * 0.13
    const effect = under || box || captions.back === 'none' ? {} : captions.back === 'outline' ?
      { WebkitTextStroke: outline + 'px #000', paintOrder: 'stroke fill', textShadow: `0 ${size * 0.07}px ${size * 0.12}px rgba(0,0,0,.5)` } :
      { textShadow: letterShadow(size) }
    const list = words?.length ? words : text.split(/\s+/).map(word => ({ text: word }))
    return h('div', { style: { position: 'absolute', left: beside && !vertical ? half + '%' : 0, right: 0,
      // В широком кадре строки растут вверх от нижнего края: вторая строка не должна доставать до подбородка.
      ...(vertical ? { top: (top + bottom) / 2 - (beside ? (1 - share) * half : 0) + '%', transform: 'translateY(-50%)' } : { bottom: (look.frame === 'cinema' ? 11.5 : 100 - bottom) + '%' }), display: 'flex', ...(beside && vertical && look.align === 'left' ? { justifyContent: 'flex-start', paddingLeft: '8%' } : { justifyContent: 'center' }) } },
      h('div', { style: { maxWidth, boxSizing: 'border-box', textAlign: beside && vertical && look.align === 'left' ? 'left' : 'center', textWrap: 'balance', fontFamily: family(font, look), fontSize: size, fontWeight: captions.weight, lineHeight: captions.active === 'box' ? 1.42 : 1.18, color,
        textTransform: upper ? 'uppercase' : 'none', fontVariantNumeric: 'lining-nums', ...effect, ...enter,
        ...(box ? { backgroundColor: captionBox(look) + 'F0', padding: '0.26em 0.6em 0.32em', borderRadius: look.radius * side / 100 } : {}) } },
        list.flatMap((word, index) => {
          const said = word.startMs !== undefined && t >= word.startMs && t < (list[index + 1]?.startMs ?? word.endMs + 400)
          const style = !said || captions.active === 'none' ? {} : captions.active === 'color' ? (under && contrast(active, under) < 3 ? {} : { color: active }) :
            captions.active === 'scale' ? { display: 'inline-block', transform: 'scale(1.1)' } :
            captions.active === 'underline' ? { backgroundImage: `linear-gradient(${active}, ${active})`, backgroundRepeat: 'no-repeat', backgroundSize: '100% .13em', backgroundPosition: '0 100%', paddingBottom: '.06em' } :
              { backgroundColor: active, color: readableOn(active, look.colors), boxShadow: `${size * 0.13}px 0 0 ${active}, ${-size * 0.13}px 0 0 ${active}`, borderRadius: Math.min(look.radius * side / 100, size * 0.2) }
          return [index ? ' ' : null, h('span', { key: index, style }, word.text)]
        })))
  }

  // Кадр стиля поверх всего ролика: полосы кино.
  function Frame({ look, width, height }) {
    if (look.frame !== 'cinema') return null
    const bar = { position: 'absolute', left: 0, right: 0, height: height > width ? '7%' : '9%', backgroundColor: '#000' }
    return h('div', { style: { position: 'absolute', inset: 0 } }, h('div', { key: 'top', style: { ...bar, top: 0 } }), h('div', { key: 'bottom', style: { ...bar, bottom: 0 } }))
  }

  return { Sketch, Caption, Frame }
}
