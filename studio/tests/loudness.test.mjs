import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const tools = fileURLToPath(new URL('../../tools/', import.meta.url))
const works = (command, args) => spawnSync(command, args, { cwd: tools, stdio: 'ignore' }).status === 0
const python = [process.env.STUDIO_TEST_PYTHON, 'python3', 'python'].filter(Boolean).find(command => works(command, ['-c', 'import studio_render']))
const skip = !python ? 'нужен Python 3.11+' : !works('ffmpeg', ['-version']) ? 'нужен ffmpeg' : false

// Тихая речь с резкими пиками: усиление упирается в ограничитель. На таком loudnorm и зависал.
test('leveling finishes on quiet speech with sharp peaks and hits the target', { skip }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'studio-level-'))
  try {
    const script = `
import subprocess, sys
from pathlib import Path
import studio_render as r
work = Path(sys.argv[1]); clip = work / "clip.mp4"
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=s=64x64:r=30:d=8", "-f", "lavfi", "-i",
  "aevalsrc='0.07*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*3*t))+0.4*sin(2*PI*900*t)*lt(mod(t,1.7),0.01)':s=48000:d=8",
  "-c:v", "libx264", "-c:a", "aac", "-shortest", str(clip)], check=True)
assert r.level_audio(clip, r.VOICE_LUFS, work, clean=True) and r.level_audio(clip, r.FINAL_LUFS, work)
print(*r.loudness(clip))
`
    const run = spawnSync(python, ['-c', script, folder], { cwd: tools, encoding: 'utf8', timeout: 60_000 })
    assert.equal(run.status, 0, run.stderr)
    const [level, peak] = run.stdout.trim().split('\n').at(-1).split(' ').map(Number)
    assert.ok(Math.abs(level + 14) <= 2, 'громкость ' + level)
    assert.ok(peak <= -1, 'пик ' + peak)
  } finally { await rm(folder, { recursive: true, force: true }) }
})

// Хранилище не принимает превью тяжелее 50 МБ: раньше длинный ролик падал после всей сборки.
test('a heavy preview is squeezed under the limit and keeps size, frames and sound; a light one is untouched', { skip }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'studio-fit-'))
  try {
    const script = `
import json, subprocess, sys
from pathlib import Path
import cutlib, studio_render as r
work = Path(sys.argv[1]); clip = work / "result.mp4"
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=30:d=8,noise=alls=40:allf=t", "-f", "lavfi", "-i", "sine=f=220:d=8",
  "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(clip)], check=True)
before = cutlib.probe_media(clip); heavy = clip.stat().st_size; data = clip.read_bytes()
assert not r.fit_preview(clip, 8, work, limit=heavy) and clip.read_bytes() == data
assert r.fit_preview(clip, 8, work, limit=2_000_000)
after = cutlib.probe_media(clip)
print(json.dumps({"heavy": heavy, "size": clip.stat().st_size, "same": [before[k] == after[k] for k in ("width", "height", "rate")],
  "delta": abs(before["duration"] - after["duration"]), "sound": bool(r.loudness(clip)), "limit": r.PREVIEW_BYTES}))
`
    const run = spawnSync(python, ['-c', script, folder], { cwd: tools, encoding: 'utf8', timeout: 60_000 })
    assert.equal(run.status, 0, run.stderr)
    const got = JSON.parse(run.stdout.trim().split('\n').at(-1))
    assert.ok(got.heavy > 4_000_000 && got.size <= 2_000_000 && got.size > 1_000_000, JSON.stringify(got))
    assert.deepEqual(got.same, [true, true, true])
    assert.ok(got.delta < 0.1 && got.sound && got.limit < 50_000_000)
  } finally { await rm(folder, { recursive: true, force: true }) }
})

// Обычный режим кодировщика AAC (twoloop) в ffmpeg 9.1 на части записей не заканчивается никогда: сборка падала по времени.
test('every AAC encode in the renderer uses the coder that finishes', async () => {
  for (const name of ['studio_render.py', 'render_cut.py', 'sfx_check.py']) {
    const code = await readFile(join(tools, name), 'utf8')
    const encodes = code.match(/"-c:a", (?:"aac"|audio_codec)[^\n]*/g) ?? []
    assert.ok(encodes.length, name)
    for (const line of encodes) assert.match(line, /"-aac_coder", "fast"/, name + ': ' + line)
  }
})
