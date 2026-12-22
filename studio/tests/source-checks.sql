do $$
declare
  member_id uuid := gen_random_uuid(); colleague uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  studio_space uuid; other_space uuid; project uuid; worker uuid; other_worker uuid; saved_job uuid;
  source_id uuid := gen_random_uuid(); asset jsonb; body jsonb; next jsonb; expired uuid; active uuid;
begin
  insert into auth.users values (member_id), (colleague), (outsider);
  insert into public.studio_workspaces(name) values ('Sources test') returning id into studio_space;
  insert into public.studio_workspaces(name) values ('Different workspace') returning id into other_space;
  insert into public.studio_members values (studio_space, member_id, 'Автор'), (studio_space, colleague, 'Редактор');
  insert into public.studio_workers(workspace_id, name, token_hash)
    values (studio_space, 'Mac', repeat('1', 64)) returning id into worker;
  insert into public.studio_workers(workspace_id, name, token_hash)
    values (other_space, 'Other Mac', repeat('2', 64)) returning id into other_worker;
  project := (public.studio_create_project(member_id, 'Source check')->>'id')::uuid;
  asset := jsonb_build_object('id', source_id, 'path', 'Проекты/Исходник.mov', 'size', 1024, 'sha256', repeat('c',64));
  begin
    perform public.studio_register_source(outsider, project, source_id, asset);
    raise exception 'Outsider shared a source';
  exception when insufficient_privilege then null;
  end;
  perform public.studio_register_source(member_id, project, source_id, asset);
  if public.studio_state(colleague) #>> '{sources,0,status}' is distinct from 'waiting'
    or jsonb_array_length(public.studio_state(outsider)->'sources') <> 0 then
    raise exception 'Source not shared with the right workspace';
  end if;
  begin
    perform public.studio_register_source(colleague, project, source_id, asset || jsonb_build_object('size', 8192));
    raise exception 'Registered source was changed';
  exception when unique_violation then null;
  end;
  body := jsonb_build_object('projectId', project, 'engineReleaseId', repeat('d',40),
    'sourceAssetId', source_id, 'assets', jsonb_build_array(asset));
  saved_job := (public.studio_save_revision(member_id, gen_random_uuid(), body, true)->>'jobId')::uuid;
  if public.studio_claim(worker, repeat('d',40)) is not null then raise exception 'Unverified source rendered'; end if;
  if public.studio_worker_next(other_worker, repeat('d',40))->>'sourceCheck' is not null then
    raise exception 'Other workspace checked source';
  end if;
  next := public.studio_worker_next(worker, repeat('d',40));
  expired := (next #>> '{sourceCheck,attemptId}')::uuid;
  if next #>> '{sourceCheck,asset,id}' is distinct from source_id::text then raise exception 'Source check not claimed'; end if;
  if public.studio_report_source(other_worker, project, source_id, expired, 'ready') is not null then
    raise exception 'Other worker reported a source';
  end if;
  if public.studio_report_source(worker, project, source_id, expired, 'waiting')->>'status' is distinct from 'waiting'
    or public.studio_worker_next(worker, repeat('d',40))->>'sourceCheck' is not null then
    raise exception 'Drive sync wait was skipped';
  end if;
  update public.studio_worker_sources c set next_check_at = now() - interval '1 second' where c.source_id = (asset->>'id')::uuid;
  active := (public.studio_worker_next(worker, repeat('d',40)) #>> '{sourceCheck,attemptId}')::uuid;
  if active is null or active = expired or public.studio_report_source(worker, project, source_id, expired, 'ready') is not null then
    raise exception 'Expired check changed readiness';
  end if;
  if public.studio_report_source(worker, project, source_id, active, 'checking')->>'status' is distinct from 'checking'
    or public.studio_report_source(worker, project, source_id, active, 'ready')->>'status' is distinct from 'ready' then
    raise exception 'Source was not verified';
  end if;
  if public.studio_register_source(colleague, project, source_id, asset)->>'status' is distinct from 'ready'
    or public.studio_worker_next(worker, repeat('d',40)) #>> '{job,id}' is distinct from saved_job::text then
    raise exception 'Verified job did not resume or registration reset readiness';
  end if;
end $$;
