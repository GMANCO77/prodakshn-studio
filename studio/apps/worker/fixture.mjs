import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { revision } from '../../packages/contracts/revision.mjs'
import { engineRelease } from './engine-release.mjs'

const [mediaRoot, projectId, draftPath, option] = process.argv.slice(2)
if (!mediaRoot || !projectId || !draftPath || (option && option !== '--presets')) {
  throw new Error('Использование: node studio/apps/worker/fixture.mjs ПАПКА_МЕДИА ID_ПРОЕКТА ПУТЬ_К_JSON [--presets]')
}
const presetsTest = option === '--presets'
const root = resolve(mediaRoot)
const draft = resolve(draftPath)
await mkdir(join(root, 'studio-test'), { recursive: true })
const name = presetsTest ? 'preset-clip.mp4' : 'technical-clip.mp4'
const input = join(root, 'studio-test', name)
const picture = presetsTest ? 'color=c=0x24403a:s=640x360:r=30' : 'testsrc2=size=640x360:rate=30'
execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-n', '-f', 'lavfi', '-i', picture,
  '-f', 'lavfi', '-i', 'sine=frequency=480:sample_rate=48000', '-t', presetsTest ? '6' : '3',
  '-c:v', 'libx264', '-c:a', 'aac', input])
const bytes = await readFile(input)
const assetId = randomUUID()
const engineReleaseId = engineRelease(process.cwd())
const value = revision({ schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId, compositionId: 'studio-demo',
  sourceAssetId: assetId, assets: [{ id: assetId, path: 'studio-test/' + name,
    sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }],
  cut: { segments: [{ start: 0, end: presetsTest ? 6 : 2.5 }] },
  captions: presetsTest ? [] : [{ text: 'Служебный клип', startMs: 600, endMs: 2000, anchor: 'timeline' }],
  inserts: presetsTest ? [
    { presetId: 'vox-big-number', text: '25%', startMs: 1000, endMs: 2500 },
    { presetId: 'vox-torn-label', text: 'Главный вывод', startMs: 3900, endMs: 5500 }
  ] : [{ text: 'Проверка студии', startMs: 300, endMs: 1100, anchor: 'timeline' }], audioCues: [] })
await writeFile(draft, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
console.info('Служебная карта готова:', draft)
