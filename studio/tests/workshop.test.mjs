import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { prepareWorkshopTerminal, readWorkshopAnswer, readWorkshopPackage, publicWorkshopPackage } from '../apps/desktop/workshop.mjs'
import { validateWorkshopAnalysis, workshopMarkdown } from '../packages/contracts/workshop.mjs'

function manifest() {
  return { schemaVersion: 1, media: { durationMs: 12000, displayWidth: 640, displayHeight: 360,
    frameRate: { numerator: 25, denominator: 1 }, hasAudio: false },
  frames: [{ timeMs: 0, path: 'frames/000000.jpg' }], cutCandidatesMs: [4000, 8000], warnings: [] }
}

async function writeBundle(t, report) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-workshop-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'frames'))
  const filename = join(dir, 'report.json')
  await writeFile(filename, JSON.stringify(report))
  return { dir, filename }
}

test('workshop only exposes preview data for matching limited JPEGs', async t => {
  const { dir, filename } = await writeBundle(t, manifest())
  const jpeg = Buffer.from('ffd8ffc0000b080168028001011100ffd9', 'hex')
  const path = join(dir, 'frames', '000000.jpg')
  await writeFile(path, jpeg)
  const reference = await readWorkshopPackage(filename, (value, dimensions) => {
    assert.deepEqual(dimensions, { width: 640, height: 360 })
    assert.deepEqual(value, jpeg)
    return value
  })
  const { frames } = publicWorkshopPackage(reference)
  assert.deepEqual(frames, [{ timeMs: 0, image: 'data:image/jpeg;base64,' + jpeg.toString('base64') }])
  await writeFile(path, Buffer.from('not an image'))
  await assert.rejects(readWorkshopPackage(filename, () => assert.fail('decoder called')), /формат/)
  await writeFile(path, Buffer.alloc(2 * 1024 ** 2 + 1))
  await assert.rejects(readWorkshopPackage(filename, () => assert.fail('decoder called')), /размер/)
})

test('workshop rejects an unknown version, out of bounds timestamp and foreign frame path', async t => {
  const { filename } = await writeBundle(t, manifest())
  for (const invalid of [
    { ...manifest(), schemaVersion: 2 },
    { ...manifest(), cutCandidatesMs: [12000] },
    { ...manifest(), frames: [{ timeMs: 0, path: '../000000.jpg' }] },
  ]) {
    await writeFile(filename, JSON.stringify(invalid))
    await assert.rejects(readWorkshopPackage(filename, () => assert.fail('decoder called')), /формат/)
  }
})

test('workshop validates ref identity, evidence, catalogue ID and manual audio checks', () => {
  const reference = { ...manifest(), referenceId: 'reference' }
  const row = { category: 'typography', status: 'similar', catalogId: 'vox-torn-label',
    evidenceMs: [0], observation: 'Цветная подпись', action: 'Сверить плашку' }
  const answer = { schemaVersion: 1, referenceId: 'reference', observations: [row] }
  const result = validateWorkshopAnalysis(answer, reference)
  assert.equal(result[0].item.type, 'Пресет')
  assert.match(workshopMarkdown(reference, result), /vox-torn-label/)
  for (const change of [{ catalogId: 'fake' }, { evidenceMs: [1] }, { category: 'audio' }, { status: 'external' }]) {
    assert.throws(() => validateWorkshopAnalysis({ ...answer, observations: [{ ...row, ...change }] }, reference))
  }
  assert.throws(() => validateWorkshopAnalysis({ ...answer, referenceId: 'different' }, reference))
})

test('opening Claude Code prepares a self-contained folder and loads its response for the current reference', async t => {
  const { dir } = await writeBundle(t, manifest())
  const jpeg = Buffer.from('fixture JPEG')
  const reference = { ...manifest(), referenceId: 'current-reference', frames: [{ ...manifest().frames[0], jpeg }] }
  const workspace = await prepareWorkshopTerminal(join(dir, 'claude'), reference)
  const instructions = await readFile(join(workspace, 'CLAUDE.md'), 'utf8')
  assert.match(instructions, /PROMPT\.txt/)
  assert.match(instructions, /answer\.json/)
  assert.match(await readFile(join(workspace, 'PROMPT.txt'), 'utf8'), /current-reference/)
  assert.deepEqual(await readFile(join(workspace, 'frames', '000000.jpg')), jpeg)
  const report = JSON.parse(await readFile(join(workspace, 'report.json'), 'utf8'))
  assert.equal(report.referenceId, reference.referenceId)
  const answerFile = join(workspace, 'answer.json')
  await assert.rejects(readWorkshopAnswer(answerFile, reference), { code: 'ENOENT' })
  await writeFile(answerFile, JSON.stringify({ schemaVersion: 1, referenceId: reference.referenceId, observations: [] }))
  assert.deepEqual(await readWorkshopAnswer(answerFile, reference), [])
  await assert.rejects(readWorkshopAnswer(answerFile, { ...reference, referenceId: 'another-reference' }),
    /не относится к открытому референсу/)
})
