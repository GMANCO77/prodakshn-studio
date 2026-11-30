import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { revision } from '../../packages/contracts/revision.mjs'

const [mediaRoot, projectId, draftPath] = process.argv.slice(2)
if (!mediaRoot || !projectId || !draftPath) {
  throw new Error('Использование: node studio/apps/worker/fixture.mjs ПАПКА_МЕДИА ID_ПРОЕКТА ПУТЬ_К_JSON')
}
const root = resolve(mediaRoot)
const draft = resolve(draftPath)
await mkdir(join(root, 'studio-test'), { recursive: true })
const input = join(root, 'studio-test', 'technical-clip.mp4')
execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-n', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30',
  '-f', 'lavfi', '-i', 'sine=frequency=480:sample_rate=48000', '-t', '3', '-c:v', 'libx264', '-c:a', 'aac', input])
const bytes = await readFile(input)
const assetId = randomUUID()
const engineReleaseId = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const value = revision({ schemaVersion: 1, projectId, parentRevisionId: null, engineReleaseId, compositionId: 'studio-demo',
  sourceAssetId: assetId, assets: [{ id: assetId, path: 'studio-test/technical-clip.mp4',
    sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }],
  cut: { segments: [{ start: 0, end: 2.5 }] },
  captions: [{ text: 'Служебный клип', startMs: 600, endMs: 2000, anchor: 'timeline' }],
  inserts: [{ text: 'Проверка студии', startMs: 300, endMs: 1100, anchor: 'timeline' }], audioCues: [] })
await writeFile(draft, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
console.info('Служебная карта готова:', draft)
