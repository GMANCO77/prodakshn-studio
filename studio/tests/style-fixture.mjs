import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { revision } from '../packages/contracts/revision.mjs'
import { styleTechniques } from '../packages/contracts/style-techniques.mjs'

const [directory, release, orientation = 'wide'] = process.argv.slice(2)
if (!directory || !['wide', 'tall'].includes(orientation)) throw new Error('Укажи папку и формат wide или tall.')
const root = resolve(directory)
const media = join(root, 'media')
const render = join(root, 'render')
await mkdir(media, { recursive: true })
await mkdir(render, { recursive: true })
const ffmpeg = process.env.FFMPEG ?? 'ffmpeg'
const duration = styleTechniques.length
const file = 'source.mp4'
execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30',
  '-t', String(duration), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(media, file)])

const names = ['a.png', 'b.png', 'c.png']
for (const [index, name] of names.entries()) {
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i',
    'color=c=' + ['0xbd5536', '0x315b84', '0x439f52'][index] + ':s=640x360',
    '-vf', 'drawbox=x=180:y=100:w=272:h=144:color=white:t=fill', '-frames:v', '1', '-threads', '1', join(media, name)])
}
const assets = []
for (const name of [file, ...names]) {
  const bytes = await readFile(join(media, name))
  assets.push({ id: randomUUID(), path: name, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length })
}
const values = {
  text: 'Тест монтажа', name: 'Редактор', source: 'Редакция', date: '1939',
  from: [-0.12, 51.5], fromLabel: 'Лондон', to: [2.35, 48.86], toLabel: 'Париж',
  place: [2.35, 48.86], region: 'FRA', caption: 'Пример', value: 1939, values: [10, 25, 40],
  zoom: 20, anchor1: [0.5, 0.5], anchor2: [0.5, 0.5], size1: 46, size2: 46,
  image: assets[1].id, image2: assets[2].id, image3: assets[3].id
}
const projectId = '47a610a2-94fa-46c2-bfa4-0659733f3d25'
const presetRevision = revision({
  schemaVersion: 1, projectId, engineReleaseId: release, compositionId: orientation === 'tall' ? 'studio-vox' : 'studio-demo',
  styleId: orientation === 'tall' ? 'demo' : 'vox', sourceAssetId: assets[0].id, assets,
  cut: { segments: [{ start: 0, end: duration }] },
  captions: [{ startMs: 0, endMs: 750, text: 'Проверка стиля' }],
  inserts: styleTechniques.map((item, index) => ({
    presetId: item.id, text: item.title, startMs: index * 1000, endMs: (index + 1) * 1000,
    parameters: Object.fromEntries(item.fields.map(field => [field.key,
      item.code === 'V06' && field.key === 'text' ? '1939' :
        item.code === 'F02' && field.key === 'place' ? 'Редакция' : values[field.key]]))
  }))
})
await writeFile(join(root, 'revision.json'), JSON.stringify(presetRevision))
console.info('Тестовая версия с приёмами готова:', join(root, 'revision.json'))
