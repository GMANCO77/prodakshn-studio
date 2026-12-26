import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatch } from '../apps/web/server/dispatch.mjs'
import { supabase } from '../apps/web/server/supabase.mjs'
import { StudioError } from '../packages/contracts/revision.mjs'

const actor = '791ef3fa-e37d-4b22-a206-b645c7560c70'
const project = '8aee103a-ddc3-40ea-bde8-9902fc86a127'
const job = '67b4ce42-010f-4a1d-aab4-e35c572206bb'
const claimId = 'acf1a91a-014b-4d80-964b-56d91d37b623'
const filename = '10fdcab6-7417-44ca-abe7-e41e73ea4c21.mp4'
const archivedAt = '2026-12-10T16:37:54.670311+00:00'
const req = (path, body, authenticated = true) => new Request('https://studio.example/api/v1/' + path, {
  method: 'POST', headers: authenticated ? { authorization: 'Bearer fixture' } : {}, body: JSON.stringify(body)
})
const purge = 'projects/' + project + '/purge'

test('purge requires authenticated explicit confirmation and preserves timestamp precision', async () => {
  const calls = []
  const store = {
    user: async () => ({ id: actor }),
    rpc: async (name, params) => {
      calls.push({ name, params })
      return { id: project, purged: true, alreadyDeleted: false, previewCleanupPending: 1 }
    }
  }
  assert.equal((await dispatch(req(purge,{ confirm:true, archivedAt }, false),store)).status,401)
  assert.equal((await dispatch(req(purge,{ archivedAt }),store)).status,400)
  assert.equal((await dispatch(req(purge,{ confirm:true, archivedAt:'bad' }),store)).status,400)
  assert.equal((await dispatch(req(purge,{ confirm:true, archivedAt:'2026-02-31T16:37:54Z' }),store)).status,400)
  assert.equal((await dispatch(req(purge,{ confirm:true, archivedAt:'2026-12-10' }),store)).status,400)
  assert.equal(calls.length,0)
  const response=await dispatch(req(purge,{ confirm:true, archivedAt }),store)
  assert.equal(response.status,200)
  assert.equal((await response.json()).purged,true)
  assert.deepEqual(calls,[{ name:'studio_purge_project',params:{ actor,proj:project,expected_archived_at:archivedAt } }])
})

test('purge propagates forbidden and stale or active project errors', async () => {
  for (const status of [403,400]) {
    const store={user:async()=>({id:actor}),rpc:async()=>{throw new StudioError(status,'Not allowed')}}
    assert.equal((await dispatch(req(purge,{confirm:true,archivedAt}),store)).status,status)
  }
})

test('cleanup uses server-selected job and acknowledges only verified empty storage', async () => {
  const calls=[]
  let completed=false
  const store={
    user:async()=>({id:actor}),
    rpc:async(name,params)=>{
      calls.push({name,params})
      if(name==='studio_preview_cleanup_finish'){completed=true;return true}
      return completed?{jobId:null,pending:0}:{jobId:job,claimId,pending:1}
    },
    removePreviewBatch:async id=>{assert.equal(id,job);return {complete:true}}
  }
  assert.equal((await dispatch(req('trash/preview-cleanup',{}),store)).status,400)
  const res=await dispatch(req('trash/preview-cleanup',{confirm:true,jobId:project}),store)
  assert.deepEqual(await res.json(),{status:'empty',pending:0})
  assert.deepEqual(calls,[
    {name:'studio_preview_cleanup_next',params:{actor,take_claim:true}},
    {name:'studio_preview_cleanup_finish',params:{actor,target_job:job,expected_claim:claimId,outcome:'complete'}},
    {name:'studio_preview_cleanup_next',params:{actor}}
  ])
})

test('cleanup failure leaves durable work pending and no acknowledgement is sent', async () => {
  const calls=[]
  const store={
    user:async()=>({id:actor}),
    rpc:async (name, params)=>{
      calls.push({ name, params })
      return name === 'studio_preview_cleanup_next' ? { jobId: job, claimId, pending: 1 } : true
    },
    removePreviewBatch:async()=>{throw new Error('synthetic storage failure')}
  }
  assert.equal((await dispatch(req('trash/preview-cleanup',{confirm:true}),store)).status,503)
  assert.deepEqual(calls, [
    { name: 'studio_preview_cleanup_next', params: { actor, take_claim: true } },
    { name: 'studio_preview_cleanup_finish', params: { actor, target_job: job, expected_claim: claimId, outcome: 'failed' } }
  ])
})

test('a partial Storage batch releases its claim without completing the queue item', async () => {
  const outcomes = []
  const store = {
    user: async () => ({ id: actor }),
    rpc: async (name, params) => {
      if (name === 'studio_preview_cleanup_finish') {
        outcomes.push(params.outcome)
        return true
      }
      return params.take_claim ? { jobId: job, claimId, pending: 1 } : { jobId: null, pending: 1 }
    },
    removePreviewBatch: async () => ({ complete: false })
  }
  const result = await dispatch(req('trash/preview-cleanup', { confirm: true }), store)
  assert.deepEqual(await result.json(), { status: 'pending', pending: 1 })
  assert.deepEqual(outcomes, ['partial'])
})

test('a worker clears the queue on behalf of a member of its own workspace', async () => {
  const workspace = '55555555-5555-4555-8555-555555555555'
  const calls = []
  const store = {
    worker: async () => ({ id: 'worker', workspace_id: workspace }),
    memberOf: async id => { assert.equal(id, workspace); return actor },
    rpc: async (name, params) => {
      calls.push([name, params.actor])
      if (name === 'studio_preview_cleanup_finish') return true
      return params.take_claim ? { jobId: job, claimId, pending: 1 } : { jobId: null, pending: 0 }
    },
    removePreviewBatch: async id => { assert.equal(id, job); return { complete: true } }
  }
  const answer = await dispatch(req('worker/jobs/cleanup', {}), store)
  assert.deepEqual(await answer.json(), { status: 'empty', pending: 0, removed: true })
  assert.deepEqual(calls.map(([, who]) => who), [actor, actor, actor])
  const alone = await dispatch(req('worker/jobs/cleanup', {}), { ...store, memberOf: async () => null, rpc: () => assert.fail('без участника базу не трогаем') })
  assert.deepEqual(await alone.json(), { status: 'empty', pending: 0, removed: false })
})

test('cleanup reports deferred work without accessing storage', async () => {
  const store={user:async()=>({id:actor}),rpc:async()=>({jobId:null,pending:1})}
  const res=await dispatch(req('trash/preview-cleanup',{confirm:true}),store)
  assert.deepEqual(await res.json(),{status:'waiting',pending:1})
})

const env={SUPABASE_URL:'https://supabase.example',SUPABASE_SERVICE_ROLE_KEY:'fixture',SUPABASE_ANON_KEY:'fixture'}

test('preview existence recognizes legacy Storage not-found responses and propagates other failures', async () => {
  for (const statusCode of ['404', 404]) {
    const store = supabase(env, async () => Response.json({ statusCode, error: 'not_found' }, { status: 400 }))
    assert.equal(await store.exists(job + '/' + filename, 10), false)
  }
  const denied = supabase(env, async () => Response.json({ statusCode: '403' }, { status: 400 }))
  await assert.rejects(denied.exists(job + '/' + filename, 10), /Storage verification failed/)
})
test('Storage API deletes only exact job filenames, then confirms empty listing',async()=>{
  const calls=[]
  const store=supabase(env,async(url,init)=>{
    calls.push({url,method:init.method,body:JSON.parse(init.body)})
    if(calls.length===1)return Response.json([{id:'fixture-object',name:filename}])
    return Response.json([])
  })
  assert.deepEqual(await store.removePreviewBatch(job),{complete:true})
  assert.deepEqual(calls.map(x=>x.method),['POST','DELETE','POST'])
  assert.equal(calls[0].body.prefix,job)
  assert.equal(calls[1].url,'https://supabase.example/storage/v1/object/studio-previews')
  assert.deepEqual(calls[1].body,{prefixes:[job+'/'+filename]})
})
test('the worker carries its workspace, and only members of that workspace are asked for', async () => {
  const seen = []
  const store = supabase(env, async url => {
    seen.push(url)
    return Response.json(url.includes('studio_workers') ? [{ id: 'w', workspace_id: project }] : url.includes(project) ? [{ user_id: actor }] : [])
  })
  assert.equal((await store.worker('token')).workspace_id, project)
  assert.equal(await store.memberOf(project), actor)
  assert.equal(await store.memberOf(job), null)
  assert.match(seen[1], /studio_members\?select=user_id&workspace_id=eq\.8aee103a/)
})
test('Storage cleanup refuses unexpected object names and invalid job namespace',async()=>{
  let count=0
  const store=supabase(env,async()=>{
    count++
    return Response.json([{id:'fixture',name:'../../other.mp4'}])
  })
  await assert.rejects(store.removePreviewBatch('../unsafe'))
  assert.equal(count,0)
  await assert.rejects(store.removePreviewBatch(job))
  assert.equal(count,1)
})
test('Storage cleanup cannot acknowledge remaining objects',async()=>{
  const store=supabase(env,async(url,init)=>Response.json(init.method==='DELETE'?[]:[{id:'fixture',name:filename}]))
  assert.deepEqual(await store.removePreviewBatch(job),{complete:false})
})
