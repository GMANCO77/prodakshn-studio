import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { analyzeWorkshopVideo } from '../apps/desktop/workshop-video.mjs'

const [resources] = process.argv.slice(2)
assert.ok(resources && isAbsolute(resources), 'Pass the installed app resources directory')
const sandbox = await mkdtemp(join(tmpdir(), 'studio-installed-workshop-'))
try {
  const input = join(sandbox, 'Тест %06d & файл.mp4')
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=160x90:r=25:d=4',
    '-f', 'lavfi', '-i', 'color=white:s=160x90:r=25:d=4',
    '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=25:d=4',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]', '-map', '[v]', '-c:v', 'mpeg4', input,
  ], { windowsHide: true, timeout: 20_000 })
  for (const name of Object.keys(process.env)) {
    if (name.toUpperCase() === 'PATH') delete process.env[name]
  }
  process.env.PATH = process.platform === 'win32' ? dirname(process.env.ComSpec) : ''
  process.env.STUDIO_FFPROBE_PATH = join(sandbox, 'missing-ffprobe')
  process.env.STUDIO_WORKSHOP_FFMPEG_PATH = join(sandbox, 'missing-ffmpeg')
  const report = await analyzeWorkshopVideo(input, {
    packaged: true, resources, decodeJpeg: bytes => bytes, signal: AbortSignal.timeout(30_000),
  })
  assert.equal(report.media.durationMs, 12_000)
  assert.equal(report.media.hasAudio, false)
  assert.deepEqual(report.cutCandidatesMs, [4000, 8000])
  assert.deepEqual(report.frames.map(frame => frame.timeMs), [0, 2000, 4000, 6000, 8000, 10000])
  console.log('Installed FFmpeg and FFprobe analyzed a 12-second MP4 without system FFmpeg or FFprobe.')
} finally {
  await rm(sandbox, { recursive: true, force: true })
}
