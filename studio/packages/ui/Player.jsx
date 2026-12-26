import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { loadFrame, savedFrame } from './frames.mjs'
import { commentMarkers, hotkey, jobLabel, timecode, timelineLanes } from './model.mjs'
import { BuildBar, clock, icon, icons } from './parts.jsx'
import { Button, GlassButtonGroup, GlassButtonGroupItem, OnVideo } from './glass.jsx'
import { LayerList, LayerSheets } from './Layers.jsx'
import { play as sound } from './sounds.mjs'

const frame = 1 / 30 // seconds: one step of the position slider
const keys = [['Пробел', 'пауза'], ['← →', 'кадр'], ['Shift + ← →', 'секунда'], ['C', 'правка'], ['F', 'весь экран'], ['M', 'звук']]
const lanePosition = item => ({ left: item.left + '%', width: item.width + '%' })

// The preview of the selected version: video with its own controls, comment markers, the cut at a glance,
// and keyboard shortcuts. Without a preview it shows the build state; what to press is in the next-step line above.
// `layered` takes the reel apart: sheets of graphics, captions and sound stand in front of the same video.
// `controlRef.current.seek(ms)` moves the video from outside (the comment cards of the review panel).
export function Player({ playback, artifact, preview, selected, revisionMap, notes, onTime, controlRef, onCommentKey, onVideoError,
  layered = false, busy, onLayerNote }) {
  const root = useRef(null)
  const frameRef = useRef(null)
  const playerRef = useRef(null)
  // Стеклу над роликом нужен разрешённый кадр (crossOrigin). Хранилище не разрешило — ролик играет без этого, стекло просто темнее.
  const [plain, setPlain] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [muted, setMuted] = useState(false)
  const [time, setTime] = useState(0)
  const [videoDuration, setVideoDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [ratio, setRatio] = useState(null) // the video's own proportions: reels are vertical, interviews are not
  const [layer, setLayer] = useState(null)
  const lanesRef = useRef(null)
  const [source, setSource] = useState(playback)
  if (source !== playback) {
    setSource(playback)
    setTime(0)
    setVideoDuration(0)
    setPlaying(false)
    setRatio(null)
  }

  const durationMs = videoDuration || artifact?.duration_ms || 0
  const lanes = timelineLanes(revisionMap)
  const markers = commentMarkers(notes, durationMs)
  const progress = durationMs ? Math.min(100, time / durationMs * 100) : 0

  function report(video) {
    const ms = video.currentTime * 1000
    setTime(ms)
    onTime(Math.floor(ms))
  }
  function seek(ms) {
    const video = playerRef.current
    if (!video || !Number.isFinite(ms)) return // a comment without time_ms must not throw
    const end = Number.isFinite(video.duration) ? video.duration * 1000 : (durationMs || Infinity)
    video.currentTime = Math.min(Math.max(0, ms), end) / 1000
    report(video)
  }
  // Moving by hand: a light tick, like the wheel of an editing desk.
  function scrub(ms) { sound('tick'); seek(ms) }
  function scrubLanes(event) {
    const box = lanesRef.current.getBoundingClientRect()
    scrub(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * durationMs)
  }
  // Called from outside (a comment's timecode): when the review panel sits under the player, bring the player into view.
  useImperativeHandle(controlRef, () => ({
    seek(ms) {
      frameRef.current?.scrollIntoView({ block: 'nearest' })
      seek(ms)
    },
  }))
  function toggle() {
    const video = playerRef.current
    if (!video) return
    if (video.paused || video.ended) video.play().catch(() => {})
    else video.pause()
  }
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    else frameRef.current?.requestFullscreen().catch(() => {})
  }
  function toggleMute() {
    const video = playerRef.current
    if (video) video.muted = !video.muted
  }
  useEffect(() => {
    const change = () => setFullscreen(Boolean(frameRef.current) && document.fullscreenElement === frameRef.current)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])

  // The window listener always calls the latest handler, so it sees current props.
  const keydown = useRef(null)
  keydown.current = event => {
    // Tabs handle their own arrows; a hidden panel (the «Задание» tab) gets no shortcuts.
    if (event.defaultPrevented || root.current?.closest('[hidden]')) return
    const target = event.target
    const action = hotkey({ key: event.key, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
      altKey: event.altKey, targetTag: target?.tagName ?? '', editable: Boolean(target?.isContentEditable),
      dialogOpen: Boolean(document.querySelector('dialog[open]')) })
    if (!action) return
    if (action.type === 'comment') {
      // onCommentKey opens the comment field and says whether there was one; without it (no preview) the key stays.
      if (onCommentKey?.()) event.preventDefault()
      return
    }
    const video = playerRef.current
    if (!video) return
    event.preventDefault()
    if (action.type === 'toggle') { if (!event.repeat) { sound(playing ? 'pause' : 'play'); toggle() } }
    else if (action.type === 'fullscreen') { if (!event.repeat) toggleFullscreen() }
    else if (action.type === 'mute') { if (!event.repeat) toggleMute() }
    else scrub(video.currentTime * 1000 + action.deltaMs)
  }
  useEffect(() => {
    const listener = event => keydown.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  // timeupdate fires about four times a second; follow the frame while playing so the timecode runs smoothly.
  useEffect(() => {
    if (!playing) return
    let request
    const tick = () => {
      if (playerRef.current) setTime(playerRef.current.currentTime * 1000)
      request = requestAnimationFrame(tick)
    }
    request = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(request)
  }, [playing])

  // Taken apart at a moment without graphics, the reel would show an empty sheet: move to the nearest insert.
  useEffect(() => {
    if (!layered) { setLayer(null); return }
    playerRef.current?.pause()
    const inserts = (revisionMap?.inserts ?? []).filter(item => item.anchor !== 'source')
    if (inserts.length && (!time || !inserts.some(item => item.startMs <= time && time < item.endMs))) {
      const near = item => Math.min(Math.abs(item.startMs - time), Math.abs(item.endMs - time))
      const { startMs, endMs } = inserts.reduce((best, item) => near(item) < near(best) ? item : best)
      seek(startMs + (endMs - startMs) * 0.8)
    }
  }, [layered])

  // The room is lit by the reel itself, as on the home page.
  const [light, setLight] = useState(null)
  useEffect(() => {
    let current = true
    setLight(artifact ? savedFrame(artifact.id) : null)
    if (artifact && playback) loadFrame(artifact.id, async () => playback).then(value => { if (current && value) setLight(value) })
    return () => { current = false }
  }, [artifact?.id, playback])

  const readDuration = event => {
    const seconds = event.currentTarget.duration
    setVideoDuration(Number.isFinite(seconds) ? seconds * 1000 : 0)
    const { videoWidth, videoHeight } = event.currentTarget
    if (videoWidth && videoHeight) setRatio(videoWidth / videoHeight)
  }

  const tools = Item => <>
    <Item type="button" aria-label="Горячие клавиши" title="Горячие клавиши" aria-expanded={showKeys} aria-controls="player-keys"
      onClick={() => setShowKeys(value => !value)}>{icon(icons.keyboard, 18)}</Item>
    <Item type="button" aria-label="Без звука" title="Без звука" aria-pressed={muted}
      onClick={() => toggleMute()}>{icon(muted ? icons.soundOff : icons.sound, 18)}</Item>
    <Item type="button" aria-label={fullscreen ? 'Выйти из полноэкранного режима' : 'Во весь экран'}
      title={fullscreen ? 'Выйти из полноэкранного режима' : 'Во весь экран'}
      onClick={() => toggleFullscreen()}>{icon(fullscreen ? icons.shrink : icons.expand, 18)}</Item>
  </>
  const vertical = ratio ? ratio < 1 : revisionMap?.format !== '16:9'
  return <section className={'player' + (playing ? ' playing' : '')} aria-label="Плеер" ref={root}>
    <div className={'player-stage' + (layered ? ' apart' : '')} style={{ '--ratio': ratio ?? (vertical ? 9 / 16 : 16 / 9) }}>
    {layered && <LayerList lanes={lanes} chosen={layer} onChoose={setLayer} time={clock(time)} busy={busy} onNote={artifact && onLayerNote} />}
    <div className="player-space">{light && <img className="stage-light" src={light} alt="" aria-hidden="true" />}<div className="player-solid">
    <div className={(playback ? 'player-frame has-video' : 'player-frame') + (layer ? layer === 'video' ? ' chosen' : ' faded' : '')} ref={frameRef}>
      {playback ? <video ref={playerRef} src={playback} crossOrigin={plain ? undefined : 'anonymous'} preload="metadata" playsInline onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={event => { setPlaying(false); report(event.currentTarget) }}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={event => report(event.currentTarget)}
        onSeeked={event => report(event.currentTarget)}
        onLoadedMetadata={readDuration} onDurationChange={readDuration}
        onVolumeChange={event => setMuted(event.currentTarget.muted)}
        onError={event => plain ? onVideoError(event) : setPlain(true)} /> :
        <div className="monitor-empty">{icon(icons.film, 30)}
          <strong>{artifact ? 'Загружаем превью…' : preview && preview.state !== 'succeeded' ?
            jobLabel(preview) : 'Здесь появится превью'}</strong>
          {['queued', 'running'].includes(preview?.state) && <BuildBar percent={preview.percent} />}
        </div>}
      {playback && !layered && <OnVideo className="video-tools" role="group" aria-label="Плеер">{tools('button')}</OnVideo>}
    </div>
    {layered && <LayerSheets revisionMap={revisionMap} time={time} vertical={vertical} chosen={layer} onChoose={setLayer} />}
    </div></div>
    </div>

    {(playback || lanes.durationMs > 0) && <div className={playback ? 'player-body' : 'player-body silent'}>
      {playback && <>
        <div className="player-bar">
          <Button main square size="lg" className="play-button" aria-label={playing ? 'Пауза' : 'Воспроизвести'}
            data-sound={playing ? 'pause' : 'play'} onClick={() => toggle()} icon={icon(playing ? icons.pause : icons.play, 20)} />
          <span className="player-time">{timecode(time)} <span>/ {timecode(durationMs)}</span></span>
          {layered && <GlassButtonGroup size="sm" className="player-tools" aria-label="Плеер">{tools(GlassButtonGroupItem)}</GlassButtonGroup>}
        </div>
        <div className="player-scrub">
          <div className="player-markers">
            {markers.map(marker => <button type="button" key={marker.id} className="player-marker"
              style={{ left: marker.left + '%' }} title={(marker.author ?? '') + ', ' + clock(marker.timeMs)}
              aria-label={['Правка', marker.author, clock(marker.timeMs)].filter(Boolean).join(' ')}
              data-sound="note" onClick={() => seek(marker.timeMs)}><span aria-hidden="true">{marker.initial}</span></button>)}
          </div>
          <input type="range" className="player-range" aria-label="Позиция" aria-valuetext={timecode(time)}
            min={0} max={durationMs / 1000} step={frame}
            value={Math.min(time, durationMs) / 1000} style={{ '--progress': progress + '%' }}
            onChange={event => scrub(Number(event.currentTarget.value) * 1000)} />
        </div>
      </>}

      {lanes.durationMs > 0 && <div className="mini-timeline" role="group" aria-label="Монтаж версии">
        <div className="lane-names"><span>Видео</span><span>Графика</span><span>Субтитры</span><span>Звук</span></div>
        <div className={'lanes' + (playback ? ' can-seek' : '')} ref={lanesRef} onPointerDown={event => {
          if (!playback || event.button) return
          event.currentTarget.setPointerCapture(event.pointerId)
          scrubLanes(event)
        }} onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrubLanes(event) }}>
          <div className="lane layer-video">{lanes.cuts.map((item, index) => <span key={index} style={lanePosition(item)} />)}</div>
          <div className="lane layer-graphics">{lanes.inserts.map((item, index) =>
            <span key={index} style={lanePosition(item)} title={item.label}>{item.label}</span>)}</div>
          <div className="lane layer-captions">{lanes.captions.map((item, index) => <span key={index} style={lanePosition(item)}>
            {item.automatic && 'По словам говорящего'}</span>)}</div>
          <div className="lane layer-sound"><span style={{ left: 0, width: '100%' }}>{lanes.sound.music ? 'Голос и музыка' : 'Голос'}</span></div>
          {playback && <i className="playhead" style={{ left: progress + '%' }} aria-hidden="true" />}
        </div>
      </div>}

      {playback && showKeys && <dl className="player-keys" id="player-keys">{keys.map(([key, what]) =>
        <div key={key}><dt><kbd>{key}</kbd></dt><dd>{what}</dd></div>)}</dl>}
    </div>}
  </section>
}
