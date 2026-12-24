import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const tool = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tools', 'render_cut.py')
const available = (command, args) => spawnSync(command, args, { stdio: 'ignore' }).status === 0
const python = ['python3', 'python'].find(name => available(name, ['-c', 'import sys; sys.exit(sys.version_info < (3, 10))']))
const ready = python && available('ffmpeg', ['-version']) && available('ffprobe', ['-version'])

// Яркость кадра — его номер: видно, какой именно кадр исходника попал в нарезку.
async function cut(t, segments, { size = '320x180', rate = '30000/1001', fit, rotate, levels = [] } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-cut-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const source = join(directory, 'source.mp4'), out = join(directory, 'cut.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=black:s=${size}:r=${rate}:d=3,format=yuv420p,geq=lum='20+2*N':cb=128:cr=128`,
    '-f', 'lavfi', '-i', 'sine=440:d=3', '-c:v', 'libx264', '-crf', '4', '-c:a', 'aac', '-shortest', source])
  let input = source
  if (rotate) {
    input = join(directory, 'phone.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', source, '-c', 'copy', input])
  }
  await writeFile(join(directory, 'cut.json'), JSON.stringify({ name: 'проба', source: input, segments }))
  execFileSync(python, [tool, join(directory, 'cut.json'), '--out', out, ...(fit ? ['--fit', fit] : [])], { env: { ...process.env, PYTHONUTF8: '1' }, stdio: 'pipe' })
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,duration', '-of', 'json', out]))
  const video = streams.find(item => item.codec_type === 'video'), audio = streams.find(item => item.codec_type === 'audio')
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-map', '0:v:0', '-vf', 'extractplanes=y,crop=16:16', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'])
  const loud = levels.map(([from, to]) => Number(/mean_volume: (\S+)/.exec(spawnSync('ffmpeg', ['-ss', String(from), '-t', String(to - from), '-i', out, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr)?.[1].replace('-inf', '-Infinity')))
  return { loud, frames: [...pixels].filter((_, index) => index % 256 === 0).map(level => (level - 20) / 2), video, audio }
}

test('pieces put in another order keep every frame, and the sound keeps the same length', { skip: !ready }, async t => {
  const at = frame => frame * 1001 / 30000
  const { frames, video, audio } = await cut(t, [{ start: at(40), end: at(50) }, { start: at(10), end: at(25) }, { start: at(60), end: at(67) }])
  const run = (from, to) => Array.from({ length: to - from }, (_, index) => from + index)
  assert.deepEqual(frames, [...run(40, 50), ...run(10, 25), ...run(60, 67)])
  assert.ok(Math.abs(video.duration - audio.duration) < 0.03)
})

test('a phone video gets only as large as the reel needs, a small one is not stretched', { skip: !ready }, async t => {
  const whole = [{ start: 0, end: 0.5 }]
  const phone = await cut(t, whole, { size: '1920x1080', fit: '450x800', rotate: true })
  assert.deepEqual([phone.video.width, phone.video.height], [450, 800])
  const small = await cut(t, whole, { fit: '900x1600' })
  assert.deepEqual([small.video.width, small.video.height], [320, 180])
})

test('a silent screen keeps its length and loses the voice', { skip: !ready }, async t => {
  const { frames, video, audio, loud } = await cut(t, [{ start: 0, end: 1 }, { start: 1, end: 2, mute: true }], { rate: '25', levels: [[0.2, 0.8], [1.2, 1.8]] })
  assert.equal(frames.length, 50)
  assert.ok(Math.abs(video.duration - audio.duration) < 0.03)
  assert.ok(loud[0] > -30 && loud[1] < -70, loud.join())
})
