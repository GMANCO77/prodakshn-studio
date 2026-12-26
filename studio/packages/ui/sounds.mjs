// Звуки кнопок. Чем важнее действие, тем заметнее звук; частые почти не слышны и записаны в нескольких вариантах.
// Один файл sounds.mp3, ниже — где в нём какой кусок: [начало, длина] в секундах. Откуда звуки — sounds-LICENSE.txt.
const pieces = {
  nav: [[0.0, 0.182], [0.242, 0.182], [0.484, 0.182], [0.726, 0.182], [0.968, 0.182]],
  key: [[1.21, 0.202], [1.472, 0.202], [1.734, 0.202], [1.996, 0.202], [2.258, 0.202]],
  main: [[2.52, 0.242], [2.822, 0.242], [3.124, 0.242], [3.426, 0.242]],
  final: [[3.728, 0.36], [4.148, 0.36], [4.568, 0.36], [4.988, 0.36]],
  play: [[5.408, 0.205]],
  pause: [[5.673, 0.19]],
  open: [[5.923, 0.2]],
  note: [[6.183, 0.17]],
  add: [[6.413, 0.202]],
  tick: [[6.675, 0.062], [6.797, 0.062], [6.919, 0.062], [7.041, 0.062], [7.163, 0.062], [7.285, 0.062], [7.407, 0.062], [7.529, 0.062]],
  done: [[7.651, 0.505]],
  stop: [[8.216, 0.35]],
  on: [[8.626, 0.175]],
  off: [[8.861, 0.17]]
}
export const roles = Object.keys(pieces)
const setting = 'prodakshn-studio-sound'
const read = () => { try { return localStorage.getItem(setting) !== 'off' } catch { return true } }

let on = read()
let context, output, buffer, loading
let last = 0
let current
const previous = {}

// Файл едет внутри программы строкой: из папки (file://) браузер его по адресу не отдаст.
function prepare() {
  loading ??= import('./sounds.mp3?inline').then(async ({ default: data }) => {
    context = new AudioContext()
    output = context.createGain()
    output.gain.value = 0.6
    output.connect(context.destination)
    buffer = await context.decodeAudioData(Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0)).buffer)
  }).catch(() => {}) // без звука студия работает так же
  return loading
}

function strike(role) {
  if (!buffer) return
  const options = pieces[role]
  if (context.state === 'suspended') context.resume().catch(() => {})
  let index = Math.floor(Math.random() * options.length)
  if (options.length > 1 && index === previous[role]) index = (index + 1) % options.length
  previous[role] = index
  if (role === 'stop') current?.stop() // отказ заменяет звук нажатия, а не ложится поверх
  const source = current = context.createBufferSource()
  source.buffer = buffer
  if (options.length > 1) source.playbackRate.value = 0.985 + Math.random() * 0.03
  source.connect(output)
  source.start(0, ...options[index])
}

export function play(role) {
  if (!on || !pieces[role]) return
  const now = performance.now()
  if (role === 'tick' && now - last < 40) return
  last = now
  strike(role)
}
export const soundOn = () => on
export function switchSound() {
  strike(on ? 'off' : 'on')
  on = !on
  try { localStorage.setItem(setting, on ? 'on' : 'off') } catch {}
  return on
}

// Роль видна по самой кнопке: data-sound главнее, иначе по тому, как она выглядит и где стоит.
export function roleOf(target) {
  const element = target?.closest?.('button, a, summary, .upload, input[type="checkbox"]')
  if (!element || element.disabled || element.getAttribute('aria-disabled') === 'true') return null
  if (element.dataset.sound) return element.dataset.sound === 'none' ? null : element.dataset.sound
  if (element.matches('.primary-button')) return 'main'
  return element.closest('nav, [role="tablist"], [role="radiogroup"], [role="group"]') ? 'nav' : 'key'
}

export function listenForClicks() {
  prepare()
  const click = event => { const role = roleOf(event.target); if (role) play(role) }
  const invalid = () => play('stop') // обязательное поле пустое
  document.addEventListener('click', click, true)
  document.addEventListener('invalid', invalid, true)
  return () => { document.removeEventListener('click', click, true); document.removeEventListener('invalid', invalid, true) }
}
