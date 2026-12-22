do $$
declare
  member_id uuid := gen_random_uuid(); colleague uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  ws uuid; other_ws uuid; project uuid; other_project uuid; worker uuid; rev uuid; child uuid; other_rev uuid;
  job uuid; final_job uuid; attempt_id uuid := gen_random_uuid(); artifact uuid; src uuid := gen_random_uuid();
  archived timestamptz; result jsonb; body jsonb; other_body jsonb; claim uuid; next_claim uuid;
begin
  insert into auth.users values (member_id), (colleague), (outsider);
  insert into public.studio_workspaces(name) values ('Purge test') returning id into ws;
  insert into public.studio_workspaces(name) values ('Purge outsider') returning id into other_ws;
  insert into public.studio_members values (ws, member_id, 'Member'), (ws, colleague, 'Colleague'), (other_ws, outsider, 'Outsider');
  insert into public.studio_workers(workspace_id,name,token_hash) values (ws,'Purge Worker',repeat('9',64)) returning id into worker;
  project := (public.studio_create_project(member_id,'Purge test project')->>'id')::uuid;
  other_project := (public.studio_create_project(outsider,'Other project')->>'id')::uuid;
  body := jsonb_build_object('projectId', project, 'engineReleaseId', repeat('c',40));
  other_body := jsonb_build_object('projectId', other_project, 'engineReleaseId', repeat('c',40));
  result := public.studio_save_revision(member_id,gen_random_uuid(),body,true);
  rev := (result->>'revisionId')::uuid; job := (result->>'jobId')::uuid;
  child := (public.studio_save_revision(colleague,gen_random_uuid(),body || jsonb_build_object('parentRevisionId',rev),false)->>'revisionId')::uuid;
  other_rev := (public.studio_save_revision(outsider,gen_random_uuid(),other_body,false)->>'revisionId')::uuid;
  update public.studio_jobs set state='succeeded', attempt=attempt_id where id=job;
  insert into public.studio_artifacts(job_id,revision_id,profile,object_key,size,duration_ms,sha256)
    values(job,rev,'preview',job::text || '/' || attempt_id::text || '.mp4',100,1000,repeat('a',64)) returning id into artifact;
  perform public.studio_comment(colleague,rev,500,'Test comment');
  final_job := (public.studio_enqueue(member_id,rev,'final')->>'jobId')::uuid;
  insert into public.studio_source_checks(project_id,id,asset) values(project,src,'{}'::jsonb);
  insert into public.studio_worker_sources values(project,src,worker,'ready',now());
  begin
    perform public.studio_purge_project(member_id,project,now());
    raise exception 'Active project purged';
  exception when invalid_parameter_value then null; end;
  archived := (public.studio_change_project(member_id,project,'trash')->>'archived_at')::timestamptz;
  begin
    perform public.studio_purge_project(outsider,project,archived);
    raise exception 'Outsider purged';
  exception when insufficient_privilege then null; end;
  begin
    perform public.studio_purge_project(member_id,project,archived - interval '1 second');
    raise exception 'Stale confirmation accepted';
  exception when invalid_parameter_value then null; end;
  -- An active lease/check that survived archival must still block deletion.
  update public.studio_jobs set state='running', lease_until=now()+interval '90 seconds', lease_worker_id=worker, attempt=gen_random_uuid() where id=final_job;
  begin
    perform public.studio_purge_project(member_id,project,archived);
    raise exception 'Active lease ignored';
  exception when invalid_parameter_value then null; end;
  update public.studio_jobs set lease_until=now()-interval '1 second' where id=final_job;
  update public.studio_worker_sources set status='checking',next_check_at=now()+interval '90 seconds' where project_id=project;
  begin
    perform public.studio_purge_project(member_id,project,archived);
    raise exception 'Active source check ignored';
  exception when invalid_parameter_value then null; end;
  update public.studio_worker_sources set next_check_at=now()-interval '1 second' where project_id=project;
  -- Deliberately corrupt a cross-project parent link; must fail without partial deletion.
  update public.studio_revisions set parent_id=rev where id=other_rev;
  begin
    perform public.studio_purge_project(member_id,project,archived);
    raise exception 'Cross-project parent ignored';
  exception when invalid_parameter_value then null; end;
  update public.studio_revisions set parent_id=null where id=other_rev;
  update public.studio_artifacts set object_key=final_job::text || '/' || attempt_id::text || '.mp4' where id=artifact;
  begin
    perform public.studio_purge_project(member_id,project,archived);
    raise exception 'Mismatched preview key ignored';
  exception when invalid_parameter_value then null; end;
  update public.studio_artifacts set object_key=job::text || '/' || attempt_id::text || '.mp4' where id=artifact;
  perform public.studio_change_project(member_id,project,'restore');
  begin
    perform public.studio_purge_project(member_id,project,archived);
    raise exception 'Restored project purged';
  exception when invalid_parameter_value then null; end;
  -- Expired render is not active; use a distinct archive timestamp to simulate restore/retrash in separate requests.
  perform public.studio_change_project(member_id,project,'trash');
  update public.studio_projects set archived_at=archived+interval '1 second' where id=project;
  begin
    perform public.studio_purge_project(member_id,project,archived);
    raise exception 'Old archive confirmation reused';
  exception when invalid_parameter_value then null; end;
  archived := archived+interval '1 second';
  result := public.studio_purge_project(colleague,project,archived);
  if result->>'purged' is distinct from 'true' or result->>'previewCleanupPending' is distinct from '1'
    or result->>'alreadyDeleted' is distinct from 'false' then raise exception 'Purge result invalid'; end if;
  if exists(select 1 from public.studio_projects where id=project)
    or exists(select 1 from public.studio_revisions where project_id=project)
    or exists(select 1 from public.studio_jobs where id in (job, final_job))
    or exists(select 1 from public.studio_artifacts where id=artifact)
    or exists(select 1 from public.studio_comments where revision_id=rev)
    or exists(select 1 from public.studio_source_checks where project_id=project)
    or exists(select 1 from public.studio_worker_sources where project_id=project)
    or not exists(select 1 from public.studio_revisions where id=other_rev)
    then raise exception 'Purge isolation or completeness failed'; end if;
  if public.studio_purge_project(member_id,project,archived)->>'alreadyDeleted' is distinct from 'true'
    then raise exception 'Purge retry failed'; end if;
  begin
    perform public.studio_purge_project(outsider,project,archived);
    raise exception 'Outsider read receipt';
  exception when insufficient_privilege then null; end;
  if public.studio_preview_cleanup_next(member_id,true)->>'jobId' is not null
    then raise exception 'Cleanup ran before drain'; end if;
  update public.studio_preview_cleanup set not_before=now()-interval '1 second' where job_id=job;
  if public.studio_preview_cleanup_next(outsider,true)->>'jobId' is not null
    then raise exception 'Outsider cleanup allowed'; end if;
  result := public.studio_preview_cleanup_next(colleague,true);
  claim := (result->>'claimId')::uuid;
  if result->>'jobId' is distinct from job::text or claim is null then raise exception 'Cleanup claim failed'; end if;
  if public.studio_preview_cleanup_next(member_id,true)->>'jobId' is not null
    or public.studio_preview_cleanup_finish(outsider,job,claim,'complete')
    then raise exception 'Cleanup claim is not exclusive or workspace-scoped'; end if;
  if not public.studio_preview_cleanup_finish(colleague,job,claim,'failed')
    or public.studio_preview_cleanup_next(member_id,true)->>'jobId' is not null
    then raise exception 'Failed cleanup did not back off'; end if;
  update public.studio_preview_cleanup set not_before=now()-interval '1 second' where job_id=job;
  claim := (public.studio_preview_cleanup_next(colleague,true)->>'claimId')::uuid;
  update public.studio_preview_cleanup set claimed_until=now()-interval '1 second' where job_id=job;
  next_claim := (public.studio_preview_cleanup_next(member_id,true)->>'claimId')::uuid;
  if claim is null or next_claim is null or next_claim = claim
    or public.studio_preview_cleanup_finish(colleague,job,claim,'complete')
    then raise exception 'Expired claim could complete a new cleanup'; end if;
  if not public.studio_preview_cleanup_finish(member_id,job,next_claim,'complete')
    then raise exception 'Authorized cleanup failed'; end if;
  if public.studio_purge_project(member_id,project,archived)->>'previewCleanupPending' is distinct from '0'
    then raise exception 'Cleanup acknowledgement lost'; end if;
  if has_function_privilege('authenticated','public.studio_purge_project(uuid,uuid,timestamptz)','execute')
    or has_function_privilege('anon','public.studio_preview_cleanup_next(uuid,boolean)','execute')
    or has_function_privilege('authenticated','public.studio_preview_cleanup_finish(uuid,uuid,uuid,text)','execute')
    or has_table_privilege('anon','public.studio_preview_cleanup','select')
    or has_table_privilege('authenticated','public.studio_project_purges','select')
    or not has_function_privilege('service_role','public.studio_purge_project(uuid,uuid,timestamptz)','execute')
    then raise exception 'Invalid purge permissions'; end if;
end $$;
