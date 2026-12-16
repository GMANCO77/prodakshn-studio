import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readWorkshopPackage, publicWorkshopPackage } from '../apps/desktop/workshop.mjs'
import { requestMiniMaxWorkshopAnalysis } from '../apps/desktop/workshop-minimax.mjs'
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

test('MiniMax sends a JPEG and its timecode to the official API and validates the returned report', async () => {
  const jpeg = Buffer.from('sample-jpeg')
  const reference = { ...manifest(), referenceId: 'fixture', frames: [{ timeMs: 0, jpeg }] }
  const answer = {
    schemaVersion: 1, referenceId: reference.referenceId,
    observations: [{ category: 'graphics', status: 'unknown', catalogId: null, evidenceMs: [0],
      observation: 'Показан тестовый кадр', action: 'Сверить с референсом' }],
  }
  const rows = await requestMiniMaxWorkshopAnalysis(reference, {
    apiKey: 'fixture-key', signal: new AbortController().signal,
    request: async (address, options) => {
      assert.equal(address, 'https://api.minimax.io/anthropic/v1/messages')
      assert.equal(options.redirect, 'error')
      assert.equal(options.headers.authorization, 'Bearer fixture-key')
      assert.ok(!options.body.includes('fixture-key'))
      const body = JSON.parse(options.body)
      assert.equal(body.model, 'MiniMax-M3.1-Flash')
      assert.deepEqual(body.messages[0].content.slice(1), [
        { type: 'text', text: 'timeMs: 0' },
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } },
      ])
      return Response.json({ content: [
        { type: 'thinking', thinking: 'Internal reasoning' }, { type: 'text', text: JSON.stringify(answer) },
      ] })
    },
  })
  assert.equal(rows[0].observation, 'Показан тестовый кадр')
  assert.deepEqual(rows[0].evidenceMs, [0])
})

test('MiniMax distinguishes invalid credentials, quota and invalid report without exposing provider payload', async () => {
  const reference = { ...manifest(), referenceId: 'fixture', frames: [{ timeMs: 0, jpeg: Buffer.from('frame') }] }
  const options = { apiKey: 'fixture-key', signal: new AbortController().signal }
  await assert.rejects(requestMiniMaxWorkshopAnalysis(reference, {
    ...options, apiKey: 'invalid\nkey', request: () => assert.fail('unexpected request'),
  }), /Ключ MiniMax имеет неверный формат/)
  for (const [status, message] of [[401, /отклонил ключ/], [429, /Достигнут лимит/]]) {
    await assert.rejects(requestMiniMaxWorkshopAnalysis(reference, {
      ...options, request: async () => new Response('private response', { status }),
    }), message)
  }
  await assert.rejects(requestMiniMaxWorkshopAnalysis(reference, {
    ...options, request: async () => Response.json({ content: [{ type: 'text', text: '{"schemaVersion":1,"referenceId":"wrong","observations":[]}' }] }),
  }), /не относится к открытому референсу/)
  const cancelled = AbortSignal.abort()
  assert.equal(await requestMiniMaxWorkshopAnalysis(reference, {
    ...options, signal: cancelled, request: () => assert.fail('unexpected request'),
  }), null)
})
