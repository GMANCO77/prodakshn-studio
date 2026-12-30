import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { workshopOperation } from '../apps/desktop/workshop-operation.mjs'
import { desktopBuild } from '../apps/desktop/build-info.mjs'
import { createDesktopDiagnostics } from '../apps/desktop/diagnostics.mjs'
import { workshopSet, analysisInput, prepareWorkshopTerminal, readWorkshopAnswer, readWorkshopPackage, publicWorkshopPackage } from '../apps/desktop/workshop.mjs'
import { comparisonGroups, validateWorkshopAnalysis, workshopMarkdown, workshopPrompt } from '../packages/contracts/workshop.mjs'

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
  await writeFile(answerFile, JSON.stringify(answer(reference)))
  assert.equal((await readWorkshopAnswer(answerFile, reference))[0].item.title, 'Montserrat')
  await assert.rejects(readWorkshopAnswer(answerFile, { ...reference, referenceId: 'another-reference' }),
    /не относится к открытому референсу/)
})

function answer(reference, changes = {}) {
  return { schemaVersion: 1, referenceId: reference.referenceId, observations: [
    { category: 'typography', status: 'ready', catalogId: 'font-montserrat', evidenceMs: [0],
      observation: 'Шрифт', action: 'Проверить', ...changes },
  ] }
}

test('workshop checks catalog applicability and reports the specific invalid observation', () => {
  const ref = { ...manifest(), referenceId: 'ref' }
  const validate = data => validateWorkshopAnalysis(data, ref)
  const good = answer(ref)
  assert.throws(() => validate({ ...good, observations: [] }), /1 до 32/)
  assert.throws(() => validate({ ...good, observations: Array(33).fill(good.observations[0]) }), /1 до 32/)
  for (const changes of [
    { catalogId: 'texture-crt-mask' }, { catalogId: 'vox-t01' }, { status: 'external', catalogId: 'stock-wikimedia' },
    { category: 'graphics' }, { status: 'missing' }, { status: 'unknown' }, { observation: '   ' },
    { action: 'я'.repeat(451) }, { evidenceMs: [] }, { evidenceMs: ['0'] }, { evidenceMs: [0, 0, 0, 0, 0] },
  ]) {
    const observations = [...good.observations, ...answer(ref, changes).observations]
    assert.throws(() => validate({ ...good, observations }), /Наблюдение 2/)
  }
  for (const changes of [
    { category: 'texture', catalogId: 'texture-crt-mask' }, { category: 'transition', catalogId: 'vox-t01' },
    { category: 'graphics', status: 'external', catalogId: 'stock-wikimedia' },
    { category: 'audio', status: 'unknown', catalogId: null, evidenceMs: [] },
    { category: 'color', status: 'missing', catalogId: null },
  ]) assert.equal(validate(answer(ref, changes)).length, 1)
  assert.match(workshopMarkdown(ref, validate(good)), /Нет наблюдений.*Звук/)
})

test('bounded JSON accepts a full Cyrillic response with BOM, isolates invalid data and rejects oversize inputs', async t => {
  const ref = { ...manifest(), frames: [0, 4000, 8000].map(timeMs => ({ timeMs })), referenceId: 'a'.repeat(64) }
  const { dir, filename } = await writeBundle(t, manifest())
  const file = join(dir, 'answer.json')
  const data = answer(ref, { evidenceMs: [0, 4000, 8000], observation: 'ф'.repeat(450), action: 'я'.repeat(450) })
  data.observations = Array(32).fill(data.observations[0])
  const body = '\ufeff' + JSON.stringify(data, null, 4)
  assert.ok(Buffer.byteLength(body) > 64 * 1024)
  await writeFile(file, body)
  assert.equal((await readWorkshopAnswer(file, ref)).length, 32)
  await writeFile(file, 'invalid PRIVATE_TEXT')
  await assert.rejects(readWorkshopAnswer(file, ref), e => /JSON/.test(e.message) && !e.message.includes('PRIVATE_TEXT'))
  await writeFile(file, Buffer.alloc(256 * 1024 + 1))
  await assert.rejects(readWorkshopAnswer(file, ref), /256 КиБ/)
  await writeFile(filename, Buffer.alloc(64 * 1024 + 1))
  await assert.rejects(readWorkshopPackage(filename, () => assert.fail()), /64 КиБ/)
})

test('export binds the answer to the written JPEGs, including after reopening, without trusting supplied IDs', async t => {
  const { dir, filename } = await writeBundle(t, manifest())
  const jpeg = n => Buffer.from('ffd8ffc0000b08016802800101110' + n + 'ffd9', 'hex')
  await writeFile(join(dir, manifest().frames[0].path), jpeg(0))
  const original = await readWorkshopPackage(filename, () => jpeg(1))
  const out = await prepareWorkshopTerminal(dir, original)
  const reportFile = join(out, 'report.json')
  const report = JSON.parse(await readFile(reportFile, 'utf8'))
  const reopened = await readWorkshopPackage(reportFile, () => jpeg(2))
  assert.notEqual(original.referenceId, reopened.referenceId)
  assert.equal(report.referenceId, reopened.referenceId)
  assert.ok((await readFile(join(out, 'PROMPT.txt'), 'utf8')).includes(report.referenceId))
  const file = join(out, 'answer.json')
  await writeFile(file, JSON.stringify(answer(report)))
  assert.deepEqual(await readWorkshopAnswer(file, original), await readWorkshopAnswer(file, reopened))
  await writeFile(join(out, report.frames[0].path), jpeg(3))
  await writeFile(reportFile, JSON.stringify({ ...report, packageId: report.referenceId }))
  const changed = await readWorkshopPackage(reportFile, () => jpeg(4))
  await assert.rejects(readWorkshopAnswer(file, changed), /не относится/)
  await writeFile(file, JSON.stringify(answer(original)))
  assert.equal((await readWorkshopAnswer(file, original)).length, 1)
})

test('workshop refuses a linked answer even after resolving its directory', async t => {
  const { dir } = await writeBundle(t, manifest())
  const file = join(dir, 'answer.json')
  const ref = { ...manifest(), referenceId: 'ref' }
  await writeFile(file, JSON.stringify(answer(ref)))
  try {
    await link(file, join(dir, 'linked.json'))
  } catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Windows sandbox prohibits hardlinks')
    throw error
  }
  await assert.rejects(readWorkshopAnswer(file, ref), /обычный локальный файл/)
})

test('workshop events include build identity, timing and safe codes without paths or content', async t => {
  const { dir } = await writeBundle(t, manifest())
  const logger = await createDesktopDiagnostics(dir)
  const buildId = 'a'.repeat(40)
  const run = (name, task) => workshopOperation('workshop-' + name, task, logger.record, buildId)
  const ref = { ...manifest(), referenceId: 'PRIVATE_REFERENCE' }
  try {
    assert.equal(await run('open', () => ref), ref)
    assert.equal(await run('video', () => null), null)
    await run('answer', () => answer(ref).observations)
    await assert.rejects(run('answer', () => validateWorkshopAnalysis(answer(ref), { ...ref, referenceId: 'other' })), /не относится/)
    await assert.rejects(run('load-claude-answer', () => readWorkshopAnswer(join(dir, 'PRIVATE_PATH'), ref)), /answer.json/)
    await assert.rejects(run('claude', () => { throw Error('PRIVATE_KEY') }), e => !e.message.includes('PRIVATE'))
    const lines = logger.snapshot()
    assert.doesNotMatch(lines.join(''), /PRIVATE|Шрифт|Проверить/)
    const events = lines.map(line => JSON.parse(line))
    assert.deepEqual(events.map(e => e.event), ['workshop.open.finished', 'workshop.video.finished',
      'workshop.import.finished', 'workshop.import.failed', 'workshop.terminal_answer.failed', 'workshop.analysis.failed'])
    assert.ok(events.every(e => e.attributes.build_id === buildId && e.duration_ms >= 0))
    assert.equal(events[0].attributes.source_duration_ms, 12000)
    assert.equal(events[1].attributes.status, 'cancelled')
    assert.equal(events[2].attributes.count, 1)
    assert.deepEqual(events.slice(3).map(e => e.error.code), ['HASH_MISMATCH', 'NOT_FOUND', 'INTERNAL'])
    assert.equal(await workshopOperation('workshop-export', () => true, () => { throw Error() }), true)
  } finally { await logger.close() }
})

test('desktop build identity only carries validated build metadata across packaging', () => {
  const build = { buildId: 'a'.repeat(40), sourceId: 'b'.repeat(40), run: '1234', attempt: '1' }
  assert.deepEqual(desktopBuild({ ...build, secret: 'private' }), build)
  assert.deepEqual(desktopBuild({ ...build, buildId: 'invalid' }), {})
  assert.deepEqual(desktopBuild({ ...build, sourceId: 'invalid', attempt: 'private' }), { buildId: build.buildId })
})

function clip(id, times = [0]) {
  return { ...manifest(), referenceId: 'source-' + id, packageId: 'package-' + id,
    frames: times.map(timeMs => ({ timeMs, path: 'frames/' + String(timeMs).padStart(6, '0') + '.jpg', jpeg: Buffer.from([id]) })) }
}

function comparison(set, evidence) {
  return { schemaVersion: 2, referenceId: set.referenceId, observations: [
    { category: 'color', status: 'missing', catalogId: null, evidence, observation: 'Белый фон', action: 'Сверить фон.' },
  ] }
}

test('a reference set is bounded, distinct and ordered, and one clip keeps its v1 identity', () => {
  const a = clip(1), b = clip(2)
  assert.equal(workshopSet([a]), a)
  assert.throws(() => workshopSet([]))
  assert.throws(() => workshopSet([a, a]), /уже/)
  assert.throws(() => workshopSet(Array.from({ length: 7 }, (_, i) => clip(i))))
  const set = workshopSet([a, b])
  assert.throws(() => workshopSet([a, { ...b, referenceId: a.packageId }]), /уже/)
  assert.notEqual(set.referenceId, workshopSet([b, a]).referenceId)
  assert.notEqual(set.referenceId, workshopSet([a, b, clip(3)]).referenceId)
  const preview = publicWorkshopPackage(set)
  assert.equal(preview.references.length, 2)
  assert.ok(!/packageId|jpeg"|path"/.test(JSON.stringify(preview)))
  assert.match(workshopPrompt(set), /Сравни все ролики/)
})

test('comparison checks every time against its own clip and separates repeats from isolated evidence', () => {
  const set = workshopSet([clip(1, [0, 250]), clip(2, [0, 750]), clip(3)])
  const one = { video: 1, timeMs: 250 }
  const two = { video: 2, timeMs: 750 }
  const three = { video: 3, timeMs: 0 }
  const data = comparison(set, [one, one, two])
  assert.throws(() => validateWorkshopAnalysis(data, set), /3/)
  data.observations.push({ ...data.observations[0], evidence: [three, three], observation: 'Тёмный фон' },
    { ...data.observations[0], category: 'audio', status: 'unknown', evidence: [] })
  const rows = validateWorkshopAnalysis(data, set)
  assert.deepEqual(rows[0].evidence, [one, two])
  assert.deepEqual(comparisonGroups(rows).map(group => group.rows.length), [1, 1, 1])
  const md = workshopMarkdown(set, rows)
  assert.match(md, /2 из 3/)
  assert.match(md, /Ролик 2 · 750 мс/)
  assert.match(md, /Замечено в одном ролике/)
  for (const bad of [{ video: 2, timeMs: 250 }, { video: 4, timeMs: 0 }, { video: '1', timeMs: 250 }, null]) {
    assert.throws(() => validateWorkshopAnalysis(comparison(set, [one, two, three, bad]), set), /номер ролика/)
  }
  assert.throws(() => validateWorkshopAnalysis({ ...data, schemaVersion: 1 }, set))
  assert.throws(() => validateWorkshopAnalysis(data, workshopSet([...set.references].reverse())))
})

test('terminal package reopens as one comparison, rejects a different clip and nested sets', async t => {
  const { dir, filename } = await writeBundle(t, manifest())
  const jpeg = n => Buffer.from('ffd8ffc0000b08016802800101110' + n + 'ffd9', 'hex')
  await writeFile(join(dir, manifest().frames[0].path), jpeg(0))
  const first = await readWorkshopPackage(filename, () => jpeg(1))
  await writeFile(join(dir, manifest().frames[0].path), jpeg(2))
  const second = await readWorkshopPackage(filename, () => jpeg(2))
  const set = workshopSet([first, second])
  const out = await prepareWorkshopTerminal(dir, set)
  const file = join(out, 'report.json')
  const reopened = await readWorkshopPackage(file, value => value)
  assert.equal(reopened.referenceId, set.packageId)
  assert.ok((await readFile(join(out, 'PROMPT.txt'), 'utf8')).includes(set.packageId))
  const reply = join(out, 'answer.json')
  await writeFile(reply, JSON.stringify(comparison(reopened, [{ video: 1, timeMs: 0 }, { video: 2, timeMs: 0 }])))
  assert.deepEqual(await readWorkshopAnswer(reply, set), await readWorkshopAnswer(reply, reopened))
  await writeFile(join(out, 'video-2', 'frames', '000000.jpg'), jpeg(3))
  const changed = await readWorkshopPackage(file, value => value)
  await assert.rejects(readWorkshopAnswer(reply, changed), /не относится/)
  await writeFile(join(out, 'video-1', 'report.json'), await readFile(file))
  await assert.rejects(readWorkshopPackage(file, value => value), /формат/)
})

test('automatic comparison samples every clip within the request budget and validates only transmitted frames', () => {
  const times = Array.from({ length: 16 }, (_, i) => i * 100)
  const set = workshopSet(Array.from({ length: 6 }, (_, i) => clip(i, times)))
  const input = analysisInput(set)
  assert.ok(input.references.flatMap(ref => ref.frames).length <= 20)
  assert.ok(input.references.every(ref => ref.frames.length > 0))
  const points = input.references.map((ref, i) => ({ video: i + 1, timeMs: ref.frames[0].timeMs }))
  assert.equal(validateWorkshopAnalysis(comparison(set, points), input).length, 1)
  assert.throws(() => validateWorkshopAnalysis(comparison(set, [...points, { video: 1, timeMs: 0 }]), input))
  for (const ref of set.references) for (const f of ref.frames) f.jpeg = Buffer.alloc(1024 ** 2)
  assert.throws(() => analysisInput(set), /лимит/)
})
