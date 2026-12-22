// A still from a project's preview for its card. The browser reads the frame from the video itself, so the server
// needs nothing new. Frames are kept only until the tab or the program closes and are dropped on sign-out:
// they are clients' footage. One video at a time, and each preview is read once per session.
const prefix = 'studio-frame-'
const width = 480
let queue = Promise.resolve()
const pending = new Map()
let generation = 0

export function savedFrame(id) {
  try { return sessionStorage.getItem(prefix + id) } catch { return null }
}
export function clearFrames() {
  generation++
  pending.clear()
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(prefix)) sessionStorage.removeItem(key)
  } catch {}
}

function once(video, name) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 15000)
    video.addEventListener(name, () => { clearTimeout(timer); resolve() }, { once: true })
    video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('video')) }, { once: true })
  })
}

async function readFrame(url) {
  const video = document.createElement('video')
  video.crossOrigin = 'anonymous' // otherwise the canvas refuses to give the picture back
  video.muted = true
  video.preload = 'metadata'
  try {
    const loaded = once(video, 'loadeddata')
    video.src = url
    await loaded
    const sought = once(video, 'seeked')
    video.currentTime = Math.min(1, (video.duration || 0) / 2)
    await sought
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = Math.round(width * video.videoHeight / video.videoWidth)
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', .72)
  } finally {
    video.removeAttribute('src')
    video.load() // stops the download
  }
}

// readUrl() gives the address of the preview. Resolves to null when the frame could not be read.
export function loadFrame(id, readUrl) {
  const saved = savedFrame(id)
  if (saved) return Promise.resolve(saved)
  if (pending.has(id)) return pending.get(id)
  const started = generation
  const task = queue.then(async () => {
    if (started !== generation) return null
    const frame = await readFrame(await readUrl())
    if (started !== generation) return null
    try { sessionStorage.setItem(prefix + id, frame) } catch {} // storage is full: the card still shows the frame
    return frame
  }).catch(() => null)
  pending.set(id, task)
  queue = task
  return task
}
