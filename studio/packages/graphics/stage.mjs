// Где на экране человек, а где графика. Считают одинаково сборщик (editor) и карточки на экране «Стили и приёмы».
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value))
const inOut = value => { const v = clamp(value); return v < 0.5 ? 4 * v ** 3 : 1 - (-2 * v + 2) ** 3 / 2 }

export const onVideo = background => ['none', 'dim', 'shade'].includes(background)
export const besideOf = sketch => Boolean(sketch) && sketch.place === 'beside' && !onVideo(sketch.background)
// Сколько процентов кадра занимает графика рядом с человеком; 0 — не рядом.
export const halfOf = sketch => besideOf(sketch) ? sketch.half ?? 50 : 0

// Место под графику, в процентах: сверху в вертикальном кадре, слева в остальных.
export const panelBox = (vertical, half = 50) => vertical ? { x: 0, y: 0, w: 100, h: half } : { x: 0, y: 0, w: half, h: 100 }

// Насколько половина открыта в момент t. joined — соседняя вставка стоит встык: половина уже (или ещё) на месте.
// open 'cut' — графика встаёт и уходит склейкой, без выезда.
export function panelShare(t, duration, motion, joined = {}, open = 'slide') {
  if (open === 'cut') return 1
  const ms = motion === 'snappy' ? 220 : 380
  const opened = joined.before ? 1 : inOut(t / ms)
  const closed = joined.after || !duration ? 1 : inOut((duration - t) / (ms * 0.8))
  return Math.min(opened, closed)
}

// Куда сдвинуть видео, чтобы голова вместе с волосами встала в свободную половину. Доли кадра.
export function footageShift(faces, vertical, half = 50) {
  const boxes = faces?.boxes ?? []
  if (vertical) {
    const top = boxes.length ? Math.min(...boxes.map(([, y, , h]) => y - h * 0.38)) : 0.2
    return { x: 0, y: clamp(half / 100 + 0.03 - top, 0, 0.44) }
  }
  const center = boxes.length ? boxes.reduce((sum, [x, , w]) => sum + x + w / 2, 0) / boxes.length : 0.5
  return { x: clamp((1 + half / 100) / 2 - center, 0, half / 100), y: 0 }
}

// Живая камера: на стыках нарезки план чуть меняется (склейка не дёргает), внутри плана — медленный наезд на лицо.
// Планы короче 1,2 с пропускаем, чтобы не мельтешило.
export function cameraScale(joints, now) {
  let [start, close] = [0, false]
  for (const joint of joints) {
    if (joint > now) break
    if (joint - start >= 1200) close = !close
    start = joint
  }
  return (close ? 1.12 : 1) * (1 + 0.035 * clamp((now - start) / 6000))
}

// Быстрый монтаж: план меняется каждые 1–2 секунды — общий, крупно, со сдвигом вбок, резкий наезд.
// joints — стыки нарезки, beats — начала слов, busy — вставки [{ from, to, kind }]: cover (графика занимает кадр или его половину,
// или свой наезд: план не трогаем), text (надпись поверх видео: лицо не увеличиваем, чтобы не залезло под неё) и picture (картинка
// стоит в стороне от лица: можно чуть крупнее).
const plans = [{ scale: 1.04, x: 0 }, { scale: 1.34, x: 0 }, { scale: 1.17, x: -0.05 }, { scale: 1.42, x: 0, snap: true }, { scale: 1, x: 0 }, { scale: 1.24, x: 0.055 }, { scale: 1.06, x: 0 }, { scale: 1.38, x: 0, snap: true }]
const quietPlans = { text: [{ scale: 1.02, x: 0 }, { scale: 1.11, x: 0 }], picture: [{ scale: 1, x: 0 }, { scale: 1.26, x: 0 }] }
export function fastShots({ joints = [], beats = [], busy = [], total }) {
  const at = moment => busy.find(({ from, to }) => from <= moment + 1 && moment + 1 < to)
  const marks = [0, ...busy.flatMap(({ from, to }) => [from, to]).filter(value => value > 0 && value < total), total].sort((a, b) => a - b)
  const shots = []
  let turn = 0
  let quiet = 0
  const add = (moment, kind) => {
    const plan = kind === 'cover' ? { scale: 1, x: 0 } : quietPlans[kind] ? { ...quietPlans[kind][quiet++ % 2], still: true } : plans[turn++ % plans.length]
    shots.push({ at: Math.round(moment), ...plan })
  }
  marks.slice(1).forEach((end, index) => {
    const start = marks[index]
    if (end - start < 1) return
    const kind = at(start)?.kind
    // Полсекунды человека между двумя вставками — не отдельный план.
    add(start, kind)
    if (kind === 'cover') return
    let last = start
    while (end - last > 1900) {
      const latest = Math.min(last + 1800, end - 600)
      const next = joints.find(moment => moment >= last + 600 && moment <= latest) ??
        beats.filter(moment => moment >= last + 900 && moment <= latest).sort((a, b) => Math.abs(a - last - 1300) - Math.abs(b - last - 1300))[0] ?? Math.min(last + 1400, latest)
      add(next, kind)
      last = next
    }
  })
  return shots
}
// План в момент now. Внутри плана — медленный наезд; snap — рывок от прошлого плана за 0,13 с вместо склейки.
export function fastCamera(shots, now, face = { x: 0.5, y: 0.4 }) {
  let index = 0
  while (index + 1 < shots.length && shots[index + 1].at <= now) index++
  const shot = shots[index]
  const before = shots[index - 1]
  const k = shot.snap && before ? 1 - (1 - clamp((now - shot.at) / 130)) ** 3 : 1
  // Человек в полный рост: лицо мелкое, поэтому крупный план берём крупнее, иначе смены не видно.
  const near = clamp(0.3 / (face.size || 0.3), 1, 2)
  const closer = ({ scale, still }) => still ? scale : Math.min(Math.max(scale, 1.65), 1 + (scale - 1) * near)
  const mix = read => before ? read(before) + (read(shot) - read(before)) * k : read(shot)
  const scale = mix(closer) * (1 + 0.035 * clamp((now - shot.at) / 1800))
  // Сдвиг не открывает край кадра.
  return { scale, x: clamp(mix(({ x }) => x), -(1 - face.x) * (scale - 1), face.x * (scale - 1)) }
}

// Остаётся ли под надписями место для субтитра: полоса внизу кадра свободна.
export function captionFits(sketch, vertical) {
  const [top, bottom] = vertical ? [63, 74] : [80, 95.5]
  const unit = vertical ? 0.5625 : 1
  return !sketch.elements.some(item => {
    if (!['text', 'number'].includes(item.kind)) return false
    const half = (item.h ?? item.size * unit * (item.kind === 'number' ? 1.1 : 1.9)) / 2
    return item.y + half > top && item.y - half < bottom
  })
}

// Картинка-наклейка встаёт сбоку от лица; не помещается целиком — уменьшается.
export function clearStickers(sketch, faces, vertical) {
  const boxes = faces?.boxes ?? []
  if (!boxes.length || !onVideo(sketch.background)) return sketch
  const [left, right] = [Math.min(...boxes.map(([x, , w]) => x - w * 0.35)) * 100, Math.max(...boxes.map(([x, , w]) => x + w * 1.35)) * 100]
  return { ...sketch, elements: sketch.elements.map(item => {
    if (item.kind !== 'sticker' && !(item.kind === 'image' && item.fit === 'contain')) return item
    const wide = value => item.kind === 'image' ? item.w : value * (vertical ? 1 : 0.5625)
    if (vertical) return item // в вертикальном кадре по бокам места нет: картинка стоит у плеча
    const space = side => side ? 100 - right : left
    const onRight = space(item.x > 50) >= 18 ? item.x > 50 : space(true) > space(false)
    const room = space(onRight) - 3
    const k = Math.max(0.6, Math.min(1, room / wide(item.size)))
    const half = wide(item.size) * k / 2
    return { ...item, ...(item.kind === 'image' ? { w: item.w * k, h: item.h * k } : { size: item.size * k }), x: onRight ? Math.min(98.5 - half, (right + 100) / 2) : Math.max(1.5 + half, left / 2) }
  }) }
}

// Надписи поверх видео не ложатся на лицо. В вертикальном кадре — в полосу под подбородком (до субтитров) или над
// головой, в широком — в колонку сбоку от лица. Не помещаются — вся группа ужимается вместе.
export function clearOfFace(sketch, faces, vertical, bandTop) {
  const boxes = faces?.boxes ?? []
  const written = item => ['text', 'number'].includes(item.kind)
  const texts = sketch.elements.filter(written)
  if (!boxes.length || !texts.length || !['none', 'shade'].includes(sketch.background)) return sketch
  const unit = vertical ? 0.5625 : 1
  const tall = item => item.h ?? item.size * unit * (item.kind === 'number' ? 1.1 : 1.9)
  const top = Math.min(...texts.map(item => item.y - tall(item) / 2))
  const bottom = Math.max(...texts.map(item => item.y + tall(item) / 2))
  // Запас — на волосы, уши и живую камеру: на наезде голова крупнее, чем в замере.
  const [head, chin] = [Math.min(...boxes.map(([, y, , h]) => y - h * 0.46)) * 100, Math.max(...boxes.map(([, y, , h]) => y + h * 1.12)) * 100]
  if (!vertical) {
    const [left, right] = [Math.min(...boxes.map(([x, , w]) => x - w * 0.32)) * 100, Math.max(...boxes.map(([x, , w]) => x + w * 1.32)) * 100]
    let [from, room] = left - 5 >= 95 - right ? [4.5, left - 5.5] : [right + 1, 94.5 - right]
    // Места много — отступаем от волос и шапки: рамка лица их не видит.
    const spare = Math.min(5, Math.max(0, room - 32))
    room -= spare
    if (from > right) from += spare
    return { ...sketch, elements: sketch.elements.map(item => !written(item) ? item : { ...item, align: 'left', w: Math.min(item.w ?? 86, room), x: from + Math.min(item.w ?? 86, room) / 2 }) }
  }
  if (top >= chin || bottom <= head) return sketch
  const below = [chin + 0.5, bandTop], above = [12.5, head - 0.8]
  const fits = ([a, b]) => b - a >= bottom - top
  // Ни под подбородком, ни над головой не хватает места: надпись занимает и полосу субтитра (он на это время прячется),
  // а не мельчает до нечитаемой.
  const roomy = [chin + 0.5, 73]
  const room = ([a, b]) => b - a
  const chosen = fits(below) ? below : fits(above) ? above : room(roomy) > Math.max(room(below), room(above)) ? roomy : room(below) >= room(above) ? below : above
  const [a, b] = chosen
  const k = Math.max(0.5, Math.min(1, (b - a) / (bottom - top)))
  const start = chosen !== above ? a : b - (bottom - top) * k
  return { ...sketch, elements: sketch.elements.map(item => !written(item) ? item : { ...item, y: start + (item.y - top) * k, size: Math.max(4, item.size * k), ...(item.h ? { h: item.h * k } : {}) }) }
}
