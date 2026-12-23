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
    const [from, room] = left - 5 >= 95 - right ? [4.5, left - 5.5] : [right + 1, 94.5 - right]
    return { ...sketch, elements: sketch.elements.map(item => !written(item) ? item : { ...item, align: 'left', w: Math.min(item.w ?? 86, room), x: from + Math.min(item.w ?? 86, room) / 2 }) }
  }
  if (top >= chin || bottom <= head) return sketch
  const below = [chin + 0.5, bandTop], above = [12.5, head - 0.8]
  const fits = ([a, b]) => b - a >= bottom - top
  const [a, b] = fits(below) ? below : fits(above) ? above : below[1] - below[0] >= above[1] - above[0] ? below : above
  const k = Math.max(0.5, Math.min(1, (b - a) / (bottom - top)))
  const start = b === bandTop ? a : b - (bottom - top) * k
  return { ...sketch, elements: sketch.elements.map(item => !written(item) ? item : { ...item, y: start + (item.y - top) * k, size: Math.max(4, item.size * k), ...(item.h ? { h: item.h * k } : {}) }) }
}
