do $$
declare
  m1 uuid := gen_random_uuid(); m2 uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  workspace uuid; project uuid; worker uuid; rev uuid; job uuid; op uuid := gen_random_uuid();
  body jsonb; saved jsonb; snapshot jsonb; first jsonb; retry jsonb; artifact uuid;
begin
  insert into auth.users values (m1), (m2), (outsider);
  insert into public.studio_workspaces(name) values ('Studio test') returning id into workspace;
  insert into public.studio_members values (workspace, m1, 'Автор'), (workspace, m2, 'Редактор');
  insert into public.studio_workers(workspace_id,name,token_hash) values (workspace,'Mac',repeat('0',64)) returning id into worker;
  project := (public.studio_create_project(m1, 'Synthetic fixture')->>'id')::uuid;
  if (public.studio_change_project(m1, project, 'rename', ' Renamed fixture ')->>'title') <> 'Renamed fixture'
    then raise exception 'Project rename failed'; end if;
  begin
    perform public.studio_change_project(outsider, project, 'trash');
    raise exception 'Outsider archived project';
  exception when insufficient_privilege then null;
  end;
  -- Отдельными командами: стабильная studio_state видит снимок на начало команды, без записи из той же команды.
  if (public.studio_set_brief(m1, project, E'Субтитры снизу,\nстиль VOX')->>'brief') <> E'Субтитры снизу,\nстиль VOX'
    then raise exception 'Project brief was not saved'; end if;
  if public.studio_state(m2) #>> '{projects,0,brief}' is distinct from E'Субтитры снизу,\nстиль VOX'
    then raise exception 'Project brief was not shared'; end if;
  begin
    perform public.studio_set_brief(outsider, project, 'чужое');
    raise exception 'Outsider changed brief';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.studio_set_brief(m1, project, repeat('x', 4001));
    raise exception 'Oversized brief accepted';
  exception when invalid_parameter_value then null;
  end;
  if has_function_privilege('authenticated','public.studio_set_brief(uuid,uuid,text)','execute')
    or has_function_privilege('anon','public.studio_set_brief(uuid,uuid,text)','execute')
    then raise exception 'Invalid brief permissions'; end if;
  body := jsonb_build_object('projectId', project, 'engineReleaseId', repeat('a',40));
  saved := public.studio_save_revision(m1, op, body, true);
  rev := (saved->>'revisionId')::uuid;
  job := (saved->>'jobId')::uuid;
  if saved is distinct from public.studio_save_revision(m1, op, body, true) then raise exception 'Idempotency failed'; end if;
  if public.studio_revision_body(outsider, rev) is not null then raise exception 'Outsider read'; end if;
  if public.studio_claim(worker, repeat('b',40)) is not null then raise exception 'Wrong release'; end if;
  first := public.studio_claim(worker, repeat('a',40));
  if first is null then raise exception 'Missing job'; end if;
  begin
    perform public.studio_change_project(m1, project, 'trash');
    raise exception 'Running project archived';
  exception when invalid_parameter_value then null;
  end;
  if public.studio_claim(worker, repeat('a',40)) is not null then raise exception 'Double claim'; end if;
  update public.studio_jobs set lease_until = now() - interval '1 second' where id = job;
  retry := public.studio_claim(worker, repeat('a',40));
  if retry is null or retry->>'attemptId' = first->>'attemptId' then raise exception 'Missing retry'; end if;
  if public.studio_complete(worker, job, (first->>'attemptId')::uuid, 100, 2000, repeat('f',64)) is not null
    then raise exception 'Expired attempt finished'; end if;
  artifact := (public.studio_complete(worker, job, (retry->>'attemptId')::uuid, 100, 2000, repeat('f',64))->>'artifactId')::uuid;
  if public.studio_play_key(m2, artifact) is null or public.studio_play_key(outsider, artifact) is not null then raise exception 'Artifact access'; end if;
  perform public.studio_comment(m2, rev, 800, 'Служебная проверка');
  if jsonb_array_length(public.studio_state(m1)->'comments') <> 1 then raise exception 'Comment sync'; end if;
  perform public.studio_enqueue(m1, rev, 'final');
  perform public.studio_change_project(m1, project, 'trash');
  snapshot := public.studio_state(m2);
  if jsonb_array_length(snapshot->'projects') <> 0 or snapshot #>> '{trash,0,title}' is distinct from 'Renamed fixture'
    then raise exception 'Archived project visibility'; end if;
  if jsonb_array_length(public.studio_state(outsider)->'trash') <> 0
    then raise exception 'Outsider saw archived project'; end if;
  if public.studio_revision_body(m2, rev) is not null or public.studio_play_key(m2, artifact) is not null
    then raise exception 'Archived media was exposed'; end if;
  if public.studio_claim(worker, repeat('a',40)) is not null then raise exception 'Archived job claimed'; end if;
  begin
    perform public.studio_save_revision(m2, gen_random_uuid(), body, true);
    raise exception 'Archived project accepted a version';
  exception when insufficient_privilege then null;
  end;
  perform public.studio_change_project(m2, project, 'restore');
  snapshot := public.studio_state(m1);
  if snapshot #>> '{projects,0,title}' is distinct from 'Renamed fixture' or jsonb_array_length(snapshot->'trash') <> 0
    or jsonb_array_length(snapshot->'revisions') <> 1 or jsonb_array_length(snapshot->'artifacts') <> 1
    or jsonb_array_length(snapshot->'comments') <> 1 then raise exception 'Project was not fully restored'; end if;
  if (public.studio_claim(worker, repeat('a',40))->>'profile') is distinct from 'final'
    then raise exception 'Restored pending job did not resume'; end if;
  if has_function_privilege('anon','public.studio_claim(uuid,text,boolean)','execute') then raise exception 'Public worker scope'; end if;
  if has_function_privilege('authenticated','public.studio_change_project(uuid,uuid,text,text)','execute')
    or has_function_privilege('anon','public.studio_change_project(uuid,uuid,text,text)','execute')
    or not has_function_privilege('service_role','public.studio_change_project(uuid,uuid,text,text)','execute')
    then raise exception 'Invalid project action permissions'; end if;

end $$;
