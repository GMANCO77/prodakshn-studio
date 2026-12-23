// Где на экране человек, а где графика. Считают одинаково сборщик (editor) и карточки на экране «Стили и приёмы».
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value))
const inOut = value => { const v = clamp(value); return v < 0.5 ? 4 * v ** 3 : 1 - (-2 * v + 2) ** 3 / 2 }

export const besideOf = sketch => Boolean(sketch) && sketch.place === 'beside' && !['none', 'dim'].includes(sketch.background)

// Половина экрана под графику, в процентах: сверху в вертикальном кадре, слева в остальных.
export const panelBox = vertical => vertical ? { x: 0, y: 0, w: 100, h: 50 } : { x: 0, y: 0, w: 50, h: 100 }

// Насколько половина открыта в момент t. joined — соседняя вставка стоит встык: половина уже (или ещё) на месте.
export function panelShare(t, duration, motion, joined = {}) {
  const ms = motion === 'snappy' ? 220 : 380
  const opened = joined.before ? 1 : inOut(t / ms)
  const closed = joined.after || !duration ? 1 : inOut((duration - t) / (ms * 0.8))
  return Math.min(opened, closed)
}

// Куда сдвинуть видео, чтобы голова вместе с волосами встала в свободную половину. Доли кадра.
export function footageShift(faces, vertical) {
  const boxes = faces?.boxes ?? []
  if (vertical) {
    const top = boxes.length ? Math.min(...boxes.map(([, y, , h]) => y - h * 0.38)) : 0.2
    return { x: 0, y: clamp(0.53 - top, 0, 0.44) }
  }
  const center = boxes.length ? boxes.reduce((sum, [x, , w]) => sum + x + w / 2, 0) / boxes.length : 0.5
  return { x: clamp(0.75 - center, 0, 0.5), y: 0 }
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

// Надпись поверх видео не ложится на лицо: под подбородок, над головой или под верхний край.
export function clearOfFace(sketch, faces, vertical, bandTop) {
  const boxes = faces?.boxes ?? []
  const texts = sketch.elements.filter(item => item.kind === 'text')
  if (!boxes.length || !texts.length || sketch.background !== 'none') return sketch
  const unit = vertical ? 0.5625 : 1
  const top = Math.min(...texts.map(item => item.y - item.size * unit * 0.95))
  const bottom = Math.max(...texts.map(item => item.y + item.size * unit * 0.95))
  const [head, chin] = [Math.min(...boxes.map(([, y, , h]) => y - h * 0.38)) * 100, Math.max(...boxes.map(([, y, , h]) => y + h * 1.06)) * 100]
  const height = bottom - top
  // Надпись сбоку от лица (широкий кадр) остаётся на месте. Ширина букв — с запасом.
  const span = item => {
    const width = Math.min(item.w ?? 86, item.text.length * item.size * 0.62 * (vertical ? 1 : 0.5625))
    const left = item.align === 'left' ? item.x - (item.w ?? 86) / 2 : item.x - width / 2
    return [left, left + width]
  }
  const [from, to] = [Math.min(...boxes.map(([x]) => x)) * 100, Math.max(...boxes.map(([x, , w]) => x + w)) * 100]
  const beside = texts.every(item => { const [left, right] = span(item); return right <= from || left >= to })
  if (beside || top >= chin || bottom <= head) return sketch
  const place = chin + height + 1 <= bandTop ? chin + 0.5 : head - height - 1 >= (vertical ? 12 : 4) ? head - height - 1 : vertical ? 12 : 5
  return { ...sketch, elements: sketch.elements.map(item => ({ ...item, y: item.y + place - top })) }
}
