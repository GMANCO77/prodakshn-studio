import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { layoutPlan, planText, wantsFast } from '../packages/contracts/plan.mjs'
import { graphics, graphicSketch } from '../packages/contracts/graphics.mjs'
import { looks } from '../packages/contracts/looks.mjs'
import { revision } from '../packages/contracts/revision.mjs'
import { sketchValue, stickers } from '../packages/contracts/sketch.mjs'
import { captionFits, clearStickers, fastCamera, fastShots } from '../packages/graphics/stage.mjs'
import { phrasesOf } from '../packages/contracts/transcript.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const look = looks[0].look
// Речь с паузами 0,3–0,4 с внутри одной фразы.
const words = [['today', 0, 0.7], ['we', 1, 1.2], ['will', 1.2, 1.5], ['see', 1.5, 1.9], ['shorts', 2.3, 2.9], ['about', 2.9, 3.3], ['self-defense', 3.3, 4.2], ['remember', 4.6, 5.2], ['every', 5.2, 5.6], ['move', 5.6, 6.1]]
  .map(([word, start, end]) => ({ word, start, end }))
const lay = (plan, more) => layoutPlan(plan, { phrases: phrasesOf(words), sourceSeconds: 7, vertical: false, look, ...more })

test('the fast pace cuts pauses inside a phrase; the calm one leaves the phrase whole', () => {
  assert.equal(lay({ keep: [1] }).segments.length, 1)
  assert.deepEqual(lay({ keep: [1], pace: 'calm' }), lay({ keep: [1] }))
  const fast = lay({ keep: [1], pace: 'fast' })
  assert.equal(fast.segments.length, 4)
  assert.ok(fast.totalMs < lay({ keep: [1] }).totalMs - 600)
  // Ни одно слово не задето, отрезки идут по порядку.
  for (const { start, end } of words) assert.ok(fast.segments.some(piece => piece.start <= start && piece.end >= end), start)
  fast.segments.slice(1).forEach((piece, index) => assert.ok(piece.start >= fast.segments[index].end))
  assert.throws(() => lay({ keep: [1], pace: 'turbo' }), /pace/)
})

test('inserts stay on their words after the pauses are gone', () => {
  const { segments, inserts } = lay({ keep: [1], pace: 'fast', show: [{ phrase: 1, word: 'remember', picture: 'brain' }, { phrase: 1, word: 'shorts', zoom: true }] })
  let edge = 0
  const at = second => { edge = 0; for (const { start, end } of segments) { if (second <= end) return (edge + second - start) * 1000; edge += end - start } }
  assert.ok(Math.abs(inserts.find(item => item.presetId === 'sketch').startMs - (at(4.6) - 120)) <= 15)
  assert.ok(Math.abs(inserts.find(item => item.presetId === 'vox-f01').startMs - (at(2.3) - 100)) <= 15)
})

test('optional sticker pack contains every registered sticker', { skip: !existsSync(root + 'editor/public/looks/stickers/') && 'Optional sticker pack' }, () => {
  for (const name of Object.keys(stickers)) {
    assert.ok(existsSync(root + 'editor/public/looks/stickers/' + name + '.png'), name)
  }
})

test('a picture is a ready sticker or an own file; unknown names list what exists', () => {
  const { inserts: [first, second] } = lay({ keep: [1], show: [{ phrase: 1, word: 'today', picture: 'eyes' }, { phrase: 1, word: 'remember', picture: 'brain' }] })
  assert.ok(first.sketch.elements[0].x < 50 && second.sketch.elements[0].x > 50, 'стороны чередуются')
  assert.ok(first.sketch.elements[0].sound)
  const id = '11111111-1111-4111-8111-111111111111'
  assert.equal(lay({ keep: [1], show: [{ phrase: 1, picture: id }] }).inserts[0].sketch.elements[0].asset, id)
  assert.throws(() => lay({ keep: [1], show: [{ phrase: 1, picture: 'cat' }] }), /cat.*boom/s)
  for (const name of Object.keys(stickers)) {
    assert.ok(planText().includes(name))
  }
  assert.throws(() => sketchValue({ background: 'none', elements: [{ kind: 'sticker', name: 'cat', x: 1, y: 1, size: 30 }] }), /name/)
})

test('the pace is read from the task, not from every "быстро"', () => {
  for (const text of ['Нужна высокая динамика', 'динамичный монтаж', 'Быстрый монтаж, мемы', 'частые смены картинки', 'сделай монтаж побыстрее и динамично']) assert.ok(wantsFast(text), text)
  for (const text of ['', undefined, 'Сделай быстро, к вечеру', 'спокойный темп, без динамики', 'не слишком динамично', 'Тёплый ролик для кофейни']) assert.ok(!wantsFast(text), text)
})

test('the fast camera changes the shot every one or two seconds and never opens the edge', () => {
  const beats = Array.from({ length: 40 }, (_, index) => index * 330)
  const busy = [{ from: 4000, to: 6500, kind: 'cover' }, { from: 8000, to: 9300, kind: 'text' }]
  const shots = fastShots({ joints: [1100, 3000, 7100], beats, busy, total: 13000 })
  const times = [...shots.map(({ at }) => at), 13000]
  times.slice(1).forEach((next, index) => {
    assert.ok(next > times[index])
    if (times[index] !== 4000) assert.ok(next - times[index] <= 1900, times[index] + '–' + next)
  })
  assert.ok(!shots.some(({ at }) => at > 4000 && at < 6500), 'под графикой план не дёргается')
  assert.ok(shots.filter(({ at }) => at >= 8000 && at < 9300).every(({ scale, x }) => scale <= 1.12 && x === 0), 'рядом с надписью лицо не растёт')
  for (let now = 0; now < 13000; now += 40) {
    for (const face of [{ x: 0.5, y: 0.4 }, { x: 0.05, y: 0.4 }]) {
      const { scale, x } = fastCamera(shots, now, face)
      assert.ok(scale >= 1 && scale < 1.5)
      assert.ok(face.x * (1 - scale) + x <= 1e-9 && face.x + (1 - face.x) * scale + x >= 1 - 1e-9)
    }
  }
  assert.equal(revision({ ...card, camera: 'fast' }).camera, 'fast')
})
const card = { schemaVersion: 1, projectId: '11111111-1111-4111-8111-111111111111', engineReleaseId: 'a'.repeat(40), compositionId: 'studio-demo', sourceAssetId: '22222222-2222-4222-8222-222222222222',
  assets: [{ id: '22222222-2222-4222-8222-222222222222', path: 'a.mp4', sha256: 'b'.repeat(64), size: 1 }], cut: { segments: [{ start: 0, end: 5 }] } }

test('captions stay under a headline when the band is free; stickers keep off the face', () => {
  const title = graphics.find(({ id }) => id === 'g-title')
  assert.equal(captionFits(graphicSketch(title, false, look), false), true)
  assert.equal(captionFits(graphicSketch(title, true, look), true), false)
  const sketch = x => ({ background: 'none', elements: [{ kind: 'sticker', name: 'eyes', x, y: 44, size: 56 }] })
  for (const [face, x] of [[[0.4, 0.2, 0.2, 0.4], 18], [[0.4, 0.2, 0.2, 0.4], 82], [[0.1, 0.2, 0.2, 0.4], 18], [[0.75, 0.2, 0.2, 0.4], 82]]) {
    const { elements: [item] } = clearStickers(sketch(x), { boxes: [face] }, false)
    const half = item.size * 0.5625 / 2
    assert.ok(item.x - half >= 0 && item.x + half <= 100)
    assert.ok(item.x + half <= face[0] * 100 || item.x - half >= (face[0] + face[2]) * 100, JSON.stringify([face, item]))
  }
})

const python = process.env.STUDIO_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
const numpy = spawnSync(python, ['-c', 'import numpy']).status === 0
test('subtitles break by sense and by pauses; word edges leave the silence', { skip: !numpy && 'нет numpy' }, () => {
  const run = spawnSync(python, ['-c', `
import json, sys
sys.path.insert(0, "tools")
import numpy as np, cutlib, speech_edges
rate = 16000
sound = np.sin(np.arange(rate * 3) * 0.2) * 0.3
sound[int(rate * 0.8):int(rate * 1.2)] = 0
sound[int(rate * 2.0):int(rate * 2.4)] = 0
spans = speech_edges.quiet_spans(sound, rate)
words = [{"word": "today", "start": 0, "end": 1.3}, {"word": "we", "start": 1.3, "end": 1.9}, {"word": "remember", "start": 1.9, "end": 3.0}]
tight = speech_edges.tighten(words, spans)
line = lambda text, per, pauses={}: [c["text"] for c in cutlib.build_captions({"words_per_caption": per}, [
    {"word": w, "start": i * 0.3, "end": i * 0.3 + 0.3, **({"pause": pauses[i]} if i in pauses else {})} for i, w in enumerate(text.split())], 60)]
print(json.dumps({"spans": spans, "tight": tight, "life": line("important skill in your life so you should remember", 3, {4: 0.3}),
    "ru": line("мы увеличили выручку в три раза за год", 3), "one": line("раз два три", 1), "calm": speech_edges.tighten(words, [])}))
`], { cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } })
  assert.equal(run.status, 0, run.stderr)
  const got = JSON.parse(run.stdout)
  assert.equal(got.spans.length, 2)
  assert.ok(Math.abs(got.tight[0].end - 0.8) < 0.03 && Math.abs(got.tight[1].start - 1.2) < 0.03, JSON.stringify(got.tight))
  assert.ok(got.life.includes('in your life'), got.life.join(' | '))
  assert.ok(got.ru.every(text => !/(^| )(в|за|три)$/.test(text)), got.ru.join(' | '))
  assert.equal(got.one.length, 3)
  assert.equal(got.calm[0].end, 1.3)
})
