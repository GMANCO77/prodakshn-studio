import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const [, , input] = process.argv
assert.ok(input, 'Pass the synthetic preview MP4')

function yellowPixels(seconds) {
  const pixels = execFileSync(process.env.FFMPEG ?? 'ffmpeg', [
    '-v', 'error', '-ss', String(seconds), '-i', input, '-frames:v', '1',
    '-vf', 'scale=320:180', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'
  ])
  assert.equal(pixels.length, 320 * 180 * 3)
  let count = 0
  for (let i = 0; i < pixels.length; i += 3) {
    if (pixels[i] > 175 && pixels[i + 1] > 125 && pixels[i + 2] < 85) count++
  }
  return count
}

for (const seconds of [0.5, 2.7, 5.8]) {
  assert.ok(yellowPixels(seconds) < 10, 'Expected no overlay at ' + seconds + 's')
}
for (const seconds of [1.5, 4.5]) {
  assert.ok(yellowPixels(seconds) > 100, 'Expected the VOX overlay at ' + seconds + 's')
}
console.info('Both preset overlays are visible only in their scheduled intervals.')
