import { createElement, useEffect, useId, useRef, useState } from 'react'
import { sketchOf } from '../contracts/graphics.mjs'
import { lookOf } from '../contracts/looks.mjs'
import { createScene } from '../graphics/scene.mjs'
import { onVideo } from '../graphics/stage.mjs'
import { plural } from './model.mjs'
import { useLookFonts } from './ScenePreview.jsx'
import { Button } from './glass.jsx'

const scene = createScene(createElement)
export const layerNames = { video: 'Видео', graphics: 'Графика', captions: 'Субтитры', sound: 'Звук' }
const examples = { video: 'Паузу в начале убрать', graphics: 'Цифру крупнее', captions: 'Поднять выше', sound: 'Музыку тише' }

const count = (n, one, few, many) => n + ' ' + plural(n, one, few, many)
function about(layer, lanes) {
  if (layer === 'video') return count(lanes.cuts.length, 'кусок', 'куска', 'кусков')
  if (layer === 'graphics') return lanes.inserts.length ? count(lanes.inserts.length, 'вставка', 'вставки', 'вставок') : 'пока нет'
  if (layer === 'captions') return !lanes.captions.length ? 'пока нет' : lanes.captions[0].automatic ? 'по словам говорящего' : count(lanes.captions.length, 'строка', 'строки', 'строк')
  return lanes.sound?.music ? 'голос и музыка' : 'голос'
}

// The list of layers and the field for a wish about the chosen one. The wish becomes an ordinary note with a timecode,
// so the neural network and the team see it in the same place as all the others.
export function LayerList({ lanes, chosen, onChoose, time, busy, onNote }) {
  const [drafts, setDrafts] = useState({})
  const id = useId()
  const text = drafts[chosen] ?? ''
  return <div className="layer-side">
    <div className="layer-list" role="group" aria-label="Слои ролика">
      {['sound', 'captions', 'graphics', 'video'].map(layer => <button key={layer} type="button" className={'layer-button layer-' + layer}
        aria-pressed={chosen === layer} data-sound="note" onClick={() => onChoose(chosen === layer ? null : layer)}>
        <i aria-hidden="true" /><span><b>{layerNames[layer]}</b>{about(layer, lanes)}</span></button>)}
    </div>
    {chosen && onNote && <form className={'layer-form layer-' + chosen} onSubmit={async event => {
      event.preventDefault()
      if (busy || !text.trim()) return
      if (await onNote(layerNames[chosen] + ': ' + text.trim())) setDrafts(current => ({ ...current, [chosen]: '' }))
    }}>
      <label htmlFor={id}>{layerNames[chosen]} на {time}</label>
      <textarea id={id} rows={2} maxLength={900} required value={text} placeholder={examples[chosen]}
        onChange={event => setDrafts(current => ({ ...current, [chosen]: event.target.value }))} />
      <Button main type="submit" data-sound="add" disabled={busy}>Добавить правку</Button>
    </form>}
  </div>
}

// The glass sheets over the video. Graphics are drawn by the same module that draws them in the finished reel.
export function LayerSheets({ revisionMap, time, vertical, chosen, onChoose }) {
  const look = lookOf(revisionMap)
  useLookFonts(look)
  const insert = (revisionMap.inserts ?? []).find(item => item.anchor !== 'source' && item.startMs <= time && time < item.endMs)
  const caption = (revisionMap.captions ?? []).find(item => item.anchor !== 'source' && item.startMs <= time && time < item.endMs)
  let sketch = null
  try { sketch = insert ? sketchOf(insert, vertical, look) : null } catch {} // a preset of a newer version: its name is shown instead
  const sheet = (layer, z, children) => <div className={'sheet layer-' + layer + (chosen ? chosen === layer ? ' chosen' : ' faded' : '')}
    style={{ '--z': z }} aria-hidden="true" onClick={() => onChoose(layer)}><span className="sheet-name">{layerNames[layer]}</span>{children}</div>
  return <>
    <span className="sheet-name back layer-video" aria-hidden="true">{layerNames.video}</span>
    {sheet('graphics', 1, <Canvas vertical={vertical}>{(width, height) => sketch ?
      <scene.Sketch sketch={onVideo(sketch.background) ? { ...sketch, background: 'none' } : sketch} look={look} width={width} height={height}
        t={time - insert.startMs} /> : insert && <span className="sheet-label">{insert.text}</span>}</Canvas>)}
    {sheet('captions', 2, <Canvas vertical={vertical}>{(width, height) => (caption || !revisionMap.captions?.length && revisionMap.transcriptAssetId) &&
      <scene.Caption text={caption?.text ?? 'слова из речи'} look={look} width={width} height={height} t={2000} />}</Canvas>)}
    {sheet('sound', 3, <span className="sheet-wave">{[...Array(28)].map((_, index) =>
      <i key={index} style={{ height: 16 + Math.abs(Math.sin(index * 1.7) * Math.cos(index * 0.6)) * 84 + '%' }} />)}</span>)}
  </>
}

// Children are laid out in the renderer's own units and scaled down to the sheet.
function Canvas({ vertical, children }) {
  const box = useRef(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [])
  const [w, h] = vertical ? [360, 640] : [640, 360]
  return <div className="sheet-canvas" ref={box}>{width > 0 &&
    <div style={{ position: 'absolute', left: 0, top: 0, width: w, height: h, transformOrigin: '0 0', transform: `scale(${width / w})` }}>{children(w, h)}</div>}</div>
}
