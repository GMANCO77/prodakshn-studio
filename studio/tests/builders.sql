-- Два сборщика в одном пространстве не берут чужую и одну и ту же работу. Данные готовит builders-before.sql.
do $$
declare
  member_id uuid; space uuid; project uuid; mac uuid; win uuid; rev uuid; job uuid; other_job uuid; final_job uuid;
  source_id uuid := '00000000-0000-4000-8000-0000000000b1'; asset jsonb; body jsonb; next jsonb; state jsonb;
  attempt uuid; release text := repeat('e', 40);
begin
  select id into space from public.studio_workspaces where name = 'Builders test';
  select user_id into member_id from public.studio_members where workspace_id = space;
  select id into mac from public.studio_workers where workspace_id = space;
  select s.project_id, s.asset into project, asset from public.studio_source_checks s where s.id = source_id;
  insert into public.studio_workers(workspace_id, name, token_hash) values (space, 'Windows', repeat('5', 64)) returning id into win;

  -- Миграция сохранила отметку Мака и не приписала её Windows.
  state := public.studio_state(member_id);
  if state #>> '{sources,0,status}' is distinct from 'ready'
    or state #> '{sources,0,checks}' is distinct from jsonb_build_array(jsonb_build_object('workerId', mac, 'status', 'ready'))
    or state #>> '{workers,0,name}' is distinct from 'Mac' or state #>> '{workers,1,name}' is distinct from 'Windows' then
    raise exception 'Builder marks were not migrated: %', state->'sources';
  end if;

  body := jsonb_build_object('projectId', project, 'engineReleaseId', release, 'sourceAssetId', source_id, 'assets', jsonb_build_array(asset));
  next := public.studio_save_revision(member_id, gen_random_uuid(), body, true);
  job := (next->>'jobId')::uuid; rev := (next->>'revisionId')::uuid;

  -- Windows ещё не видел файл: сначала проверка, а не чужая сборка.
  next := public.studio_worker_next(win, release, false);
  if next->'job' <> 'null'::jsonb or next #>> '{sourceCheck,asset,id}' is distinct from source_id::text then
    raise exception 'Windows took a job without checking the file: %', next;
  end if;
  attempt := (next #>> '{sourceCheck,attemptId}')::uuid;
  if public.studio_report_source(mac, project, source_id, attempt, 'ready') is not null then
    raise exception 'Mac answered for Windows';
  end if;
  perform public.studio_report_source(win, project, source_id, attempt, 'unavailable');
  if public.studio_state(member_id) #>> '{sources,0,status}' is distinct from 'ready' then
    raise exception 'A failed check on Windows cancelled readiness on the Mac';
  end if;
  if public.studio_claim(win, release, false) is not null then raise exception 'Windows took a job without the file'; end if;

  -- Мак файл проверил и берёт сборку; второму она уже не достаётся, в состоянии видно, кто собирает.
  next := public.studio_worker_next(mac, release, true);
  if next #>> '{job,id}' is distinct from job::text then raise exception 'Mac did not take its job'; end if;
  update public.studio_worker_sources c set status = 'ready', attempt = null where c.worker_id = win;
  if public.studio_worker_next(win, release, false)->'job' <> 'null'::jsonb then raise exception 'One job was given twice'; end if;
  if public.studio_state(member_id) #>> '{jobs,0,worker_name}' is distinct from 'Mac' then raise exception 'Builder name is missing'; end if;

  -- Мак пропал: сборку продолжает Windows, поздний ответ Мака не принимается.
  attempt := (next #>> '{job,attemptId}')::uuid;
  update public.studio_jobs set lease_until = now() - interval '1 second' where id = job;
  next := public.studio_worker_next(win, release, false);
  if next #>> '{job,id}' is distinct from job::text then raise exception 'Windows did not take over'; end if;
  if public.studio_heartbeat(mac, job, attempt, 'rendering') is not null
    or public.studio_complete(mac, job, attempt, 10, 1000, repeat('a', 64)) is not null then
    raise exception 'A late answer from the Mac was accepted';
  end if;
  if public.studio_state(member_id) #>> '{jobs,0,worker_name}' is distinct from 'Windows' then raise exception 'Builder name was not updated'; end if;
  perform public.studio_complete(win, job, (next #>> '{job,attemptId}')::uuid, 10, 1000, repeat('a', 64));

  -- Финал ждёт сборщик с Google Drive.
  final_job := (public.studio_enqueue(member_id, rev, 'final')->>'jobId')::uuid;
  if public.studio_worker_next(win, release, false)->'job' <> 'null'::jsonb then raise exception 'Final went to a builder without Drive'; end if;
  if (select can_export from public.studio_workers where id = win) or not (select can_export from public.studio_workers where id = mac) then
    raise exception 'Drive access was not recorded';
  end if;
  -- Прежний сборщик вызывает функцию без нового поля.
  if public.studio_worker_next(mac, release) #>> '{job,id}' is distinct from final_job::text then
    raise exception 'The previous Mac builder lost its final';
  end if;

  -- Версию другого движка не берёт никто из этих двоих; выключенный сборщик не получает ничего и не влияет на отметку.
  other_job := (public.studio_save_revision(member_id, gen_random_uuid(), body || jsonb_build_object('engineReleaseId', repeat('f', 40)), true)->>'jobId')::uuid;
  if public.studio_claim(win, release, false) is not null then raise exception 'Wrong engine'; end if;
  update public.studio_workers set enabled = false where id = win;
  if public.studio_worker_next(win, repeat('f', 40), true)->'job' <> 'null'::jsonb then raise exception 'Disabled builder took a job'; end if;
  update public.studio_workers set enabled = false where id = mac;
  update public.studio_workers set enabled = true where id = win;
  update public.studio_worker_sources c set status = 'unavailable' where c.worker_id = win;
  if public.studio_state(member_id) #>> '{sources,0,status}' is distinct from 'unavailable' then
    raise exception 'A disabled builder still marks the file as ready';
  end if;

  if has_table_privilege('authenticated', 'public.studio_worker_sources', 'select')
    or has_function_privilege('anon', 'public.studio_worker_next(uuid,text,boolean)', 'execute')
    or has_function_privilege('authenticated', 'public.studio_claim(uuid,text,boolean)', 'execute')
    or not has_function_privilege('service_role', 'public.studio_worker_next(uuid,text,boolean)', 'execute') then
    raise exception 'Invalid builder permissions';
  end if;
end $$;
