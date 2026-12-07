import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Правила живут в TypeScript-модуле редактора; Node 22 читает его, отбросив типы.
const rules = pathToFileURL(fileURLToPath(new URL('../../editor/src/studio/caption-rules.ts', import.meta.url))).href
function run(expression) {
  const script = `const r = await import(${JSON.stringify(rules)}); console.log(JSON.stringify(${expression}))`
  return JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script]).toString())
}

test('VOX captions sit where the style says: 71.5% in 9:16, 85% in 16:9, sized by width', () => {
  assert.deepEqual(run('r.voxCaptionLayout(1080, 1920)'), { centerY: 1372.8, fontSize: 60 })
  const wide = run('r.voxCaptionLayout(1920, 1080)')
  assert.equal(wide.centerY, 918)
  assert.equal(wide.fontSize, 54)
})

test('captions turn dark on paper techniques and hide under the question card and a title with the same words', () => {
  const inserts = JSON.stringify([
    { presetId: 'vox-v06', startMs: 0, endMs: 1000 },
    { presetId: 'vox-v07', startMs: 1000, endMs: 2000 },
    { presetId: 'vox-v10', parameters: { text: 'Как всё началось' }, startMs: 2000, endMs: 3000 },
    { presetId: 'vox-big-number', startMs: 3000, endMs: 4000 }
  ])
  assert.equal(run(`r.captionMode('Это было в 1939', 500, ${inserts})`), 'dark')
  assert.equal(run(`r.captionMode('Почему он так поступил', 1500, ${inserts})`), 'hidden')
  assert.equal(run(`r.captionMode('и как все началось', 2500, ${inserts})`), 'hidden')
  assert.equal(run(`r.captionMode('совсем другая фраза тут', 2500, ${inserts})`), 'dark')
  assert.equal(run(`r.captionMode('на лице', 3500, ${inserts})`), 'light')
  assert.equal(run(`r.captionMode('без вставок', 9000, ${inserts})`), 'light')
  const person = JSON.stringify([{ presetId: 'vox-v01', startMs: 0, endMs: 1000 }])
  assert.equal(run(`r.captionMode('о человеке', 500, ${person})`), 'light', 'в 16:9 фото человека под субтитром')
  assert.equal(run(`r.captionMode('о человеке', 500, ${person}, true)`), 'dark')
})

test('bar shares survive empty lists, zeros and junk instead of dividing by zero', () => {
  assert.deepEqual(run('r.barShares([10, 25, 40])'), { shares: [0.25, 0.625, 1], accentIndex: 2 })
  assert.deepEqual(run('r.barShares([0, 0])'), { shares: [0, 0], accentIndex: -1 })
  assert.deepEqual(run('r.barShares([])'), { shares: [], accentIndex: -1 })
  assert.deepEqual(run('r.barShares([-5, "x", 5])'), { shares: [0, 0, 1], accentIndex: 2 })
})
