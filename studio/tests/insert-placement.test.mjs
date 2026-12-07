import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Где встаёт быстрая вставка (верх / низ / слева / справа / авто по лицу) — правило живёт в TypeScript-модуле редактора.
const rules = pathToFileURL(fileURLToPath(new URL('../../editor/src/studio/insert-placement.ts', import.meta.url))).href
function run(expression) {
  const script = `const r = await import(${JSON.stringify(rules)}); console.log(JSON.stringify(${expression}))`
  return JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script]).toString())
}
const spot = (preset, text, placement, faces, width, height) =>
  run(`r.quickInsertSpot(${JSON.stringify(preset)}, ${JSON.stringify(text)}, ${JSON.stringify(placement)}, ${JSON.stringify(faces)}, ${width}, ${height})`)

// Лицо в долях кадра после нарезки (cut.mp4) и размер этого кадра — так их отдаёт сборщик.
const portraitFace = { boxes: [[0.3, 0.2, 0.4, 0.2]], frame: [1080, 1920] }

test('without a face the quick inserts stay where they were', () => {
  assert.equal(spot('vox-big-number', '25%', undefined, undefined, 1080, 1920).zone, 'center')
  assert.equal(spot('vox-torn-label', 'Главный вывод', 'auto', { boxes: [], frame: [1080, 1920] }, 1080, 1920).zone, 'center')
})

test('auto in 9:16 puts the insert under a face in the upper half and above it when the face is low', () => {
  for (const preset of ['vox-big-number', 'vox-torn-label']) {
    assert.equal(spot(preset, '25%', 'auto', portraitFace, 1080, 1920).zone, 'bottom', preset)
    assert.equal(spot(preset, '25%', 'auto', { boxes: [[0.3, 0.5, 0.4, 0.18]], frame: [1080, 1920] }, 1080, 1920).zone, 'top', preset)
  }
})

test('auto in 16:9 goes to the side away from the person', () => {
  const left = { boxes: [[0.12, 0.15, 0.18, 0.35]], frame: [1920, 1080] }
  const right = { boxes: [[0.7, 0.15, 0.18, 0.35]], frame: [1920, 1080] }
  assert.equal(spot('vox-big-number', '25%', 'auto', left, 1920, 1080).zone, 'right')
  assert.equal(spot('vox-torn-label', 'Главный вывод', 'auto', right, 1920, 1080).zone, 'left')
})

test('the bottom spot never reaches the caption band', () => {
  const bottom = spot('vox-big-number', '1 500 000 ₽', 'bottom', undefined, 1080, 1920)
  assert.equal(bottom.anchor, 'bottom')
  assert.ok(bottom.y <= 0.67, '9:16: субтитр начинается около 68% высоты')
  const wide = spot('vox-torn-label', 'Главный вывод', 'bottom', undefined, 1920, 1080)
  assert.ok(wide.y <= 0.78, '16:9: субтитр начинается около 80% высоты')
  const top = spot('vox-torn-label', 'Главный вывод', 'top', undefined, 1080, 1920)
  assert.equal(top.anchor, 'top')
  assert.ok(top.y >= 0.115, '9:16: сверху зона кнопок платформы')
})

test('a manual choice wins over the face', () => {
  assert.equal(spot('vox-big-number', '25%', 'top', portraitFace, 1080, 1920).zone, 'top')
  assert.equal(spot('vox-torn-label', 'Главный вывод', 'left', portraitFace, 1080, 1920).zone, 'left')
})

test('faces are mapped through the cover crop and a face cut out of the frame is ignored', () => {
  // Горизонтальный исходник в вертикальном кадре: видна только середина по ширине.
  const offFrame = { boxes: [[0.0, 0.2, 0.08, 0.2]], frame: [1920, 1080] }
  assert.equal(spot('vox-big-number', '25%', 'auto', offFrame, 1080, 1920).zone, 'center')
  const mapped = run(`r.coverBoxes(${JSON.stringify({ boxes: [[0.45, 0.25, 0.1, 0.2]], frame: [1920, 1080] })}, 1080, 1920)`)
  assert.equal(mapped.length, 1)
  const [x, y, w, h] = mapped[0]
  assert.ok(Math.abs(x + w / 2 - 0.5) < 1e-9, 'центр по ширине остаётся в центре')
  assert.ok(Math.abs(y - 0.25) < 1e-9 && Math.abs(h - 0.2) < 1e-9, 'по высоте кадр не обрезан')
  assert.ok(w > 0.1, 'при обрезке по ширине лицо становится шире в долях кадра')
})

test('when every spot touches the face, auto covers the least of the face itself, not of the hair around it', () => {
  const big = { boxes: [[0.35, 0.1, 0.3, 0.6]], frame: [1920, 1080] }
  const chosen = spot('vox-big-number', '25%', 'auto', big, 1920, 1080)
  const covered = zone => run(`r.faceCoverage(r.quickInsertSpot('vox-big-number', '25%', ${JSON.stringify(zone)}, undefined, 1920, 1080), ${JSON.stringify(big)}, 1920, 1080)`)
  const least = Math.min(...['top', 'bottom', 'left', 'right'].map(covered))
  assert.notEqual(chosen.zone, 'center')
  assert.equal(covered(chosen.zone), least)
  // Приёмщик 2026-12-08: лицо слева-сверху в 9:16 — «сверху» задевает лоб, «справа» легло бы на щёку и рот.
  const tight = { boxes: [[0.2, 0.25, 0.45, 0.28]], frame: [1080, 1920] }
  assert.equal(spot('vox-big-number', '25%', 'auto', tight, 1080, 1920).zone, 'top')
})

test('side spots in 9:16 stay out of the platform buttons column on the right', () => {
  for (const preset of ['vox-big-number', 'vox-torn-label']) {
    const [x, , w] = spot(preset, '1 500 000 ₽', 'right', undefined, 1080, 1920).rect
    assert.ok(x + w <= 0.84, preset + ': правый край ' + (x + w))
    assert.ok(spot(preset, '1 500 000 ₽', 'left', undefined, 1080, 1920).rect[0] >= 0.03, preset + ': слева не впритык к краю')
  }
})

test('a zoomed shot under the insert makes the face bigger on screen', () => {
  const edits = [{ presetId: 'vox-f01', startMs: 0, endMs: 2000, parameters: { zoom: 22 } }, { presetId: 'vox-big-number', startMs: 0, endMs: 2000 }]
  const zoom = run(`r.footageZoom(${JSON.stringify(edits)}, 1000)`)
  assert.equal(zoom.scale, 1.22)
  assert.equal(run(`r.footageZoom(${JSON.stringify(edits)}, 2500)`), null)
  const face = { boxes: [[0.4, 0.3, 0.2, 0.2]], frame: [1080, 1920] }
  const [plain] = run(`r.coverBoxes(${JSON.stringify(face)}, 1080, 1920)`)
  const [zoomed] = run(`r.coverBoxes(${JSON.stringify(face)}, 1080, 1920, ${JSON.stringify(zoom)})`)
  assert.ok(Math.abs(zoomed[2] - plain[2] * 1.22) < 1e-9)
})
