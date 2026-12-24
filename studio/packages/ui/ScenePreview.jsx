import { createElement, useEffect, useMemo, useRef, useState } from 'react'
import { fonts } from '../contracts/looks.mjs'
import { createScene } from '../graphics/scene.mjs'
import { clientImages } from '../contracts/client-files.mjs'
import { useClientFiles, useClientFonts } from './client-files.mjs'
import { clearOfFace, clearStickers, footageShift, halfOf, onVideo, panelShare } from '../graphics/stage.mjs'

// Живой пример: тот же модуль рисует графику и в готовом ролике, поэтому карточка не расходится с результатом.
const scene = createScene(createElement)
const urls = import.meta.glob(['../../../editor/public/looks/fonts/*.woff2', '../../../editor/public/fonts/Montserrat.ttf',
  '../../../editor/public/styles/vox/fonts/{Oswald,PlayfairDisplay,PlayfairDisplay-Italic,Caveat,OldStandard-Regular,OldStandard-Bold,OldStandard-Italic}.ttf'], { eager: true, query: '?url', import: 'default' })
const pictures = import.meta.glob('../../../editor/public/looks/stickers/*.png', { eager: true, query: '?url', import: 'default' })
const sticker = name => pictures['../../../editor/public/looks/stickers/' + name + '.png'] ?? null
const requested = new Set()
export function useFonts(keys) {
  useEffect(() => {
    for (const key of keys) {
      if (requested.has(key)) continue
      requested.add(key)
      for (const { file, weight, style, unicodeRange } of fonts[key].files) {
        const url = urls['../../../editor/public/' + file]
        if (url) document.fonts.add(new FontFace(fonts[key].family, 'url("' + url + '")', { weight, style: style ?? 'normal', unicodeRange: unicodeRange ?? 'U+0-10FFFF', display: 'swap' }))
      }
    }
  }, [keys.join()])
}
export function useLookFonts(look) {
  useFonts([look.fonts.head, look.fonts.body])
  useClientFonts(look.fontFile ? [look.fontFile] : [])
}

const quiet = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// sketch — рисунок; caption — субтитр под ним; без полного фона под рисунком условный кадр с человеком.
export function ScenePreview({ look, sketch, caption, duration, format = '9:16', label }) {
  const box = useRef(null)
  const [width, setWidth] = useState(0)
  const rest = Math.round(duration * 0.86)
  const [time, setTime] = useState(rest)
  const [run, setRun] = useState(0)
  useLookFonts(look)
  const image = useClientFiles(clientImages(sketch))
  useEffect(() => {
    const element = box.current
    const size = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    size.observe(element)
    // Один показ, когда карточка появилась на экране; дальше — при наведении.
    const seen = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { seen.disconnect(); setRun(1) } }, { threshold: 0.6 })
    seen.observe(element)
    return () => { size.disconnect(); seen.disconnect() }
  }, [])
  useEffect(() => {
    if (!run || quiet()) return
    let frame
    const started = performance.now()
    const tick = now => {
      const at = now - started
      setTime(Math.min(at, rest))
      if (at < rest) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame); setTime(rest) }
  }, [run, rest])
  const [w, h] = format.split(':').map(Number)
  const [stageW, stageH] = w < h ? [360, 360 * h / w] : [360 * w / h, 360]
  const words = useMemo(() => {
    const parts = caption?.split(' ') ?? []
    return parts.map((text, index) => ({ text, startMs: 300 + index * 380, endMs: 640 + index * 380 }))
  }, [caption])
  // Человек на примере уступает место графике так же, как в ролике.
  const half = halfOf(sketch)
  const beside = half > 0
  const faces = { boxes: [[0.37, 0.21, 0.26, 0.24]] }
  // Рисунок с именем стоит там, где его поставили: в ролике от лица отходят только наклейки.
  if (sketch?.name) sketch = clearStickers(sketch, faces, h > w)
  else if (sketch && onVideo(sketch.background)) sketch = clearOfFace(sketch, faces, h > w, h > w ? sketch.background === 'shade' ? 73 : 62 : 78)
  const share = beside ? panelShare(time, duration, look.motion, {}, sketch.open) : 0
  const shift = footageShift(faces, h > w, half)
  const open = beside || !sketch || onVideo(sketch.background)
  return <div className="scene-preview" ref={box} role="img" aria-label={label} style={{ aspectRatio: w + ' / ' + h }}
    onPointerEnter={() => setRun(value => value + 1)}>
    {width > 0 && <div aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, width: stageW, height: stageH, transformOrigin: '0 0', transform: `scale(${width / stageW})` }}>
      {open && <div className="scene-person" style={beside ? { transform: `translate(${shift.x * share * 100}%, ${shift.y * share * 100}%)` } : undefined}><i /><b /></div>}
      {sketch && <scene.Sketch sketch={sketch} look={look} sticker={sticker} image={image} width={stageW} height={stageH} t={time} duration={beside ? duration : undefined} />}
      <scene.Frame look={look} width={stageW} height={stageH} />
      {caption && <scene.Caption text={caption} words={words} look={look} width={stageW} height={stageH} t={time}
        ground={open && !(beside && h > w) ? null : sketch.background} half={half} share={share} />}
    </div>}
  </div>
}
