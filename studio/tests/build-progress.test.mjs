// Проценты сборки: от настоящих кадров на сборщике до подписи на экране.
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildProgress } from '../apps/worker/progress.mjs'
import { jobLabel, nextStep, openingStep, versionStatus } from '../packages/ui/model.mjs'

test('the percentage follows real frames and never goes back', () => {
  const done = buildProgress()
  const seen = [done.percent]
  const step = action => { action(); seen.push(done.percent) }
  step(() => done.stage({ event: 'render.cut.started' }))
  step(() => assert.equal(done.output('Нарезано кадров 500/1000'), true))
  step(() => done.stage({ event: 'render.cut.completed' }))
  step(() => done.output('Rendered 10/20')) // чужая строка до начала рисования
  step(() => done.stage({ event: 'render.remotion.started', attributes: { frame_count: 1000 } }))
  step(() => assert.equal(done.output('\x1b[2KRendered 500/1000, time remaining: 1m'), false))
  step(() => done.output('Rendered 400/1000'))
  step(() => done.stage({ event: 'render.remotion.completed' }))
  step(() => done.uploading())
  assert.deepEqual(seen, [1, 5, 22, 40, 40, 45, 70, 70, 95, 97])
})

test('a build that fails to report frames or reports nonsense does not break the percentage', () => {
  const done = buildProgress()
  done.output('Нарезано кадров 7/0')
  done.output('Нарезано кадров 9/3')
  done.stage({ event: 'render.remotion.started' })
  done.output('Rendered 5/5')
  assert.equal(done.percent, 45)
})

test('the screen shows the step with its percentage, and only the step for an older builder', () => {
  const job = { revision_id: 'r', profile: 'preview', state: 'running', phase: 'rendering', percent: 62, worker_name: 'Мак редактора' }
  assert.equal(jobLabel(job), 'Рендер, 62%')
  assert.equal(jobLabel({ ...job, percent: undefined }), 'Рендер')
  assert.equal(jobLabel({ state: 'queued' }), 'В очереди')
  assert.equal(jobLabel({ ...job, percent: undefined, phase: 'что-то новое' }), 'Сборка')
  assert.equal(versionStatus('r', [job]).label, 'Рендер, 62%')
  const step = nextStep({ desktop: true, hasSource: true, selected: { id: 'r' }, details: { preview: job, notes: [] } })
  assert.equal(step.title, 'Превью: рендер, 62%')
  assert.equal(step.percent, 62)
})

test('the server keeps the percentage with the step and hands them out separately', async () => {
  const { dispatch } = await import('../apps/web/server/dispatch.mjs')
  const id = '11111111-1111-4111-8111-111111111111'
  const saved = []
  const store = { worker: async () => ({ id }), user: async () => ({ id }), membership: async () => ({ name: 'Автор' }),
    rpc: async (name, args) => name === 'studio_heartbeat' ? (saved.push(args.phase), { ok: true }) :
      { jobs: [{ id, state: 'running', phase: saved.at(-1) }, { id, state: 'queued', phase: null }], sources: [] } }
  const beat = body => dispatch(new Request('https://studio.test/api/v1/worker/jobs/' + id + '/heartbeat', { method: 'POST',
    headers: { authorization: 'Bearer ' + 'x'.repeat(40), 'content-type': 'application/json' }, body: JSON.stringify({ attemptId: id, stage: 'rendering', ...body }) }), store, {})
  for (const body of [{}, { percent: 'много' }, { percent: 140 }, { percent: 62 }]) assert.equal((await beat(body)).status, 200)
  assert.deepEqual(saved, ['rendering', 'rendering', 'rendering', 'rendering:62'])
  const response = await dispatch(new Request('https://studio.test/api/v1/state', { headers: { authorization: 'Bearer ' + 'x'.repeat(40) } }), store, {})
  const { jobs } = await response.json()
  assert.deepEqual([jobs[0].phase, jobs[0].percent, jobs[1].phase], ['rendering', 62, null])
})

test('the opening ring follows real steps and gets out of the way of sign-in and of a lost connection', () => {
  const at = value => openingStep({ configuration: false, resuming: 'checking', session: null, sync: 'loading', ...value })
  assert.equal(at({}), 1)
  assert.equal(at({ resuming: null, session: {} }), 2)
  assert.equal(at({ resuming: null, session: {}, sync: 'ready' }), 4)
  assert.equal(at({ resuming: null }), null) // вход с паролем
  assert.equal(at({ resuming: 'offline' }), null)
  assert.equal(at({ resuming: null, session: {}, sync: 'offline' }), null)
  assert.equal(at({ configuration: true }), null)
})
