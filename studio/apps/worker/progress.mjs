// Сколько примерно сделано. Считаем настоящие кадры двух долгих шагов: нарезки исходника и рисования ролика.
// Доли шагов взяты из замеров на Windows 2026-12-24 (нарезка около трети времени, рисование около половины).
const cutting = [5, 40], drawing = [45, 95], uploading = 97

export function buildProgress() {
  let percent = 1
  let frames = 0
  const reach = value => { percent = Math.max(percent, Math.min(99, Math.floor(value))) } // назад проценты не идут
  const part = ([from, to], done, all) => reach(from + (to - from) * done / all)
  return {
    get percent() { return percent },
    stage({ event, attributes }) {
      if (event === 'render.cut.started') reach(cutting[0])
      else if (event === 'render.cut.completed') reach(cutting[1])
      else if (event === 'render.remotion.started') { reach(drawing[0]); frames = Number.isSafeInteger(attributes?.frame_count) ? attributes.frame_count : 0 }
      else if (event === 'render.remotion.completed') { reach(drawing[1]); frames = 0 }
    },
    output(line) {
      const text = line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trim()
      const cut = /^Нарезано кадров (\d{1,8})\/(\d{1,8})$/.exec(text)
      if (cut && Number(cut[2]) > 0 && Number(cut[1]) <= Number(cut[2])) part(cutting, Number(cut[1]), Number(cut[2]))
      const drawn = /^Rendered (\d{1,8})\/(\d{1,8})(?:,|$)/.exec(text)
      if (drawn && frames && Number(drawn[2]) === frames && Number(drawn[1]) <= frames) part(drawing, Number(drawn[1]), frames)
      return Boolean(cut)
    },
    uploading() { reach(uploading) }
  }
}
