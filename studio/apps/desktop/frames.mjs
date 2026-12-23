import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
export const frameLimit = 9
const columns = 3

// Времена кадров: середины равных долей отрезка, чтобы не попасть за последний кадр.
export function frameTimes(from, to, limit = frameLimit) {
  const count = Math.max(1, Math.min(limit, Math.ceil((to - from) / 0.5)))
  return Array.from({ length: count }, (_, index) => Math.round((from + (to - from) * (index + 0.5) / count) * 100) / 100)
}

// Один лист: кадры слева направо, сверху вниз. Каждый кадр ищется отдельно, поэтому длинное видео целиком не читается.
export function sheetArguments(file, times, output) {
  const size = 'scale=w=480:h=480:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,format=yuvj420p'
  const cells = times.map((_, index) => '[' + index + ':v:0]trim=end_frame=1,setpts=0,' + size + '[f' + index + ']')
  const place = (index, axis) => index === 0 ? '0' : Array(index).fill(axis + '0').join('+')
  const layout = times.map((_, index) => place(index % columns, 'w') + '_' + place(Math.floor(index / columns), 'h')).join('|')
  const stack = times.length === 1 ? '[f0]null[out]' :
    times.map((_, index) => '[f' + index + ']').join('') + 'xstack=inputs=' + times.length + ':layout=' + layout + ':fill=black[out]'
  return ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file', ...times.flatMap(time => ['-ss', String(time), '-i', file]),
    '-filter_complex', [...cells, stack].join(';'), '-map', '[out]', '-frames:v', '1', '-q:v', '4', '-y', output]
}

export async function frameSheet(ffmpeg, file, times, folder, name) {
  await mkdir(folder, { recursive: true })
  const output = join(folder, name)
  await run(ffmpeg, sheetArguments(file, times, output), { windowsHide: true, timeout: 90_000 })
  return output
}

export function describeSheet(times) {
  const rows = []
  for (let index = 0; index < times.length; index += columns) {
    rows.push('ряд ' + (index / columns + 1) + ': ' + times.slice(index, index + columns).map(time => String(time).replace('.', ',') + ' с').join(' · '))
  }
  return rows.join('\n')
}
