-- Несколько сборщиков в одном пространстве. У каждого своя отметка о файле исходника, финал получает только
-- сборщик с доступом к Google Drive, а Studio видит, кто в сети и кто собирает.
-- Прежний сервер и прежние сборщики работают с этой схемой без изменений.
begin;

lock table public.studio_source_checks in share row exclusive mode;

alter table public.studio_workers add column can_export boolean not null default true;
alter table public.studio_diagnostic_events add column worker_id uuid references public.studio_workers on delete set null;

create table public.studio_worker_sources (
  project_id uuid not null,
  source_id uuid not null,
  worker_id uuid not null references public.studio_workers on delete cascade,
  status text not null check (status in ('waiting', 'checking', 'ready', 'changed', 'unavailable')),
  next_check_at timestamptz not null,
  attempt uuid,
  primary key (project_id, source_id, worker_id),
  foreign key (project_id, source_id) references public.studio_source_checks (project_id, id) on delete cascade
);
create index studio_worker_sources_worker on public.studio_worker_sources (worker_id, next_check_at);
alter table public.studio_worker_sources enable row level security;
revoke all on public.studio_worker_sources from public, anon, authenticated;
grant select, insert, update, delete on public.studio_worker_sources to service_role;

-- Прежняя общая отметка принадлежит тому сборщику, который проверял последним. Остальные проверят файл сами.
insert into public.studio_worker_sources (project_id, source_id, worker_id, status, next_check_at, attempt)
  select s.project_id, s.id, s.worker_id, s.status, s.next_check_at, s.attempt
  from public.studio_source_checks s where s.worker_id is not null;
drop index public.studio_source_checks_pending;
comment on column public.studio_source_checks.status is 'Не используется с 20261222: состояние хранит studio_worker_sources.';
comment on column public.studio_source_checks.next_check_at is 'Не используется с 20261222: см. studio_worker_sources.';
comment on column public.studio_source_checks.worker_id is 'Не используется с 20261222: см. studio_worker_sources.';
comment on column public.studio_source_checks.attempt is 'Не используется с 20261222: см. studio_worker_sources.';

-- Одна общая отметка для прежних версий Studio: готово, если файл проверил хотя бы один включённый сборщик.
create function public.studio_source_status(proj uuid, source uuid)
returns text language sql stable set search_path = '' as $$
  select coalesce((select c.status from public.studio_worker_sources c join public.studio_workers w on w.id = c.worker_id
    where c.project_id = proj and c.source_id = source and w.enabled
    order by array_position(array['ready', 'checking', 'waiting', 'changed', 'unavailable'], c.status) limit 1), 'waiting')
$$;

create or replace function public.studio_register_source(actor uuid, proj uuid, source_id uuid, source_asset jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare saved public.studio_source_checks;
begin
  perform 1 from public.studio_projects p join public.studio_members m using (workspace_id)
    where p.id = proj and p.archived_at is null and m.user_id = actor for share of p;
  if not found then raise exception 'Проект недоступен.' using errcode = '42501'; end if;
  insert into public.studio_source_checks (project_id, id, asset)
    values (proj, source_id, source_asset) on conflict (project_id, id) do nothing;
  select * into saved from public.studio_source_checks where project_id = proj and id = source_id;
  if saved.asset is distinct from source_asset then
    raise exception 'Этот исходник уже добавлен с другими параметрами.' using errcode = '23505';
  end if;
  return jsonb_build_object('project_id', saved.project_id, 'asset', saved.asset,
    'status', public.studio_source_status(saved.project_id, saved.id));
end $$;

create or replace function public.studio_state(actor uuid)
returns jsonb language sql stable set search_path = '' as $$
  with owned as (
    select p.* from public.studio_projects p join public.studio_members m on m.workspace_id = p.workspace_id
    where m.user_id = actor
  ),
  p as (select * from owned where archived_at is null),
  r as (select r.* from public.studio_revisions r join p on r.project_id = p.id)
  select jsonb_build_object(
    'displayName', (select m.display_name from public.studio_members m where m.user_id = actor limit 1),
    'projects', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc) from p), '[]'::jsonb),
    'trash', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'archived_at', t.archived_at)
      order by t.archived_at desc) from owned t where t.archived_at is not null), '[]'::jsonb),
    'revisions', coalesce((select jsonb_agg((to_jsonb(r) - 'body' - 'operation_id') ||
      jsonb_build_object('engineReleaseId', r.body->>'engineReleaseId') order by r.created_at desc) from r), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg((to_jsonb(j) - 'attempt' - 'lease_worker_id' - 'lease_until') ||
      jsonb_build_object('worker_name', case when j.state <> 'queued' then w.name end))
      from public.studio_jobs j join r on r.id = j.revision_id
      left join public.studio_workers w on w.id = j.lease_worker_id), '[]'::jsonb),
    'artifacts', coalesce((select jsonb_agg(to_jsonb(a) - 'object_key') from public.studio_artifacts a join r on r.id = a.revision_id), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at) from public.studio_comments c join r on r.id = c.revision_id), '[]'::jsonb),
    'workers', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'lastSeen', w.last_seen,
      'engineReleaseId', w.engine_release, 'canExport', w.can_export) order by w.name, w.id)
      from public.studio_workers w join public.studio_members m using (workspace_id) where w.enabled and m.user_id = actor), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('project_id', s.project_id, 'asset', s.asset,
      'status', public.studio_source_status(s.project_id, s.id),
      'checks', coalesce((select jsonb_agg(jsonb_build_object('workerId', c.worker_id, 'status', c.status))
        from public.studio_worker_sources c join public.studio_workers w on w.id = c.worker_id
        where c.project_id = s.project_id and c.source_id = s.id and w.enabled), '[]'::jsonb))
      order by s.created_at desc, s.id desc) from public.studio_source_checks s join p on p.id = s.project_id), '[]'::jsonb))
$$;

drop function public.studio_worker_next(uuid, text);
drop function public.studio_claim(uuid, text);

-- Сборщик, который не сообщает can_export, считается прежним Маком: у него доступ к Google Drive настроен.
create function public.studio_claim(worker_id uuid, engine_release text, can_export boolean default true)
returns jsonb language plpgsql set search_path = '' as $$
declare workspace uuid; claimed public.studio_jobs; package jsonb;
begin
  update public.studio_workers w set last_seen = now(), engine_release = studio_claim.engine_release,
      can_export = coalesce(studio_claim.can_export, true)
    where w.id = worker_id and w.enabled returning w.workspace_id into workspace;
  if workspace is null then return null; end if;
  if exists (select 1 from public.studio_jobs j where j.lease_worker_id = worker_id and j.state = 'running' and j.lease_until > now()) then
    return null;
  end if;
  with next as (
    select j.id from public.studio_jobs j join public.studio_revisions r on r.id = j.revision_id
      join public.studio_projects p on p.id = r.project_id
    where p.workspace_id = workspace and p.archived_at is null and r.body->>'engineReleaseId' = studio_claim.engine_release
      and (j.state = 'queued' or (j.state = 'running' and j.lease_until <= now()))
      and (j.profile <> 'final' or coalesce(studio_claim.can_export, true))
      and not exists (
        select 1 from public.studio_source_checks s
        where s.project_id = p.id and s.id::text = r.body->>'sourceAssetId'
          and r.body->'assets' @> jsonb_build_array(s.asset)
          and not exists (select 1 from public.studio_worker_sources c where c.project_id = s.project_id
            and c.source_id = s.id and c.worker_id = studio_claim.worker_id and c.status = 'ready')
      )
    order by j.created_at for update of j, p skip locked limit 1
  )
  update public.studio_jobs j set state = 'running', phase = 'preparing', error = null,
    lease_worker_id = worker_id, lease_until = now() + interval '90 seconds', attempt = gen_random_uuid()
    from next where j.id = next.id returning j.* into claimed;
  if claimed.id is null then return null; end if;
  select r.body into package from public.studio_revisions r where r.id = claimed.revision_id;
  return jsonb_build_object('id', claimed.id, 'attemptId', claimed.attempt, 'profile', claimed.profile, 'revision', package);
end $$;

create function public.studio_worker_next(worker_id uuid, engine_release text, can_export boolean default true)
returns jsonb language plpgsql set search_path = '' as $$
declare job jsonb; claimed public.studio_worker_sources; source_asset jsonb;
begin
  perform 1 from public.studio_workers w where w.id = worker_id and w.enabled for update;
  if not found then return jsonb_build_object('job', null); end if;
  if exists (select 1 from public.studio_worker_sources c where c.worker_id = studio_worker_next.worker_id
    and c.status = 'checking' and c.next_check_at > now()) then
    return jsonb_build_object('job', null);
  end if;
  job := public.studio_claim(worker_id, engine_release, can_export);
  if job is not null then return jsonb_build_object('job', job); end if;
  if exists (select 1 from public.studio_jobs j where j.lease_worker_id = worker_id and j.state = 'running' and j.lease_until > now()) then
    return jsonb_build_object('job', null);
  end if;
  with next as (
    select s.project_id, s.id from public.studio_source_checks s
      join public.studio_projects p on p.id = s.project_id
      join public.studio_workers w on w.workspace_id = p.workspace_id
      left join public.studio_worker_sources c on c.project_id = s.project_id and c.source_id = s.id and c.worker_id = w.id
    where w.id = studio_worker_next.worker_id and w.enabled and p.archived_at is null
      and (c.worker_id is null or (c.status <> 'ready' and c.next_check_at <= now()))
      and (s.id = (select newest.id from public.studio_source_checks newest
        where newest.project_id = p.id order by newest.created_at desc, newest.id desc limit 1)
        or exists (select 1 from public.studio_revisions r join public.studio_jobs j on j.revision_id = r.id
          where r.project_id = p.id and (j.state = 'queued' or (j.state = 'running' and j.lease_until <= now()))
            and r.body->>'sourceAssetId' = s.id::text))
    order by coalesce(c.next_check_at, s.created_at), s.created_at, s.id for update of s skip locked limit 1
  )
  insert into public.studio_worker_sources as c (project_id, source_id, worker_id, status, next_check_at, attempt)
    select next.project_id, next.id, studio_worker_next.worker_id, 'checking', now() + interval '90 seconds', gen_random_uuid()
    from next
    on conflict on constraint studio_worker_sources_pkey do update
      set status = excluded.status, next_check_at = excluded.next_check_at, attempt = excluded.attempt
    returning c.* into claimed;
  if claimed.source_id is null then return jsonb_build_object('job', null, 'sourceCheck', null); end if;
  select s.asset into source_asset from public.studio_source_checks s
    where s.project_id = claimed.project_id and s.id = claimed.source_id;
  return jsonb_build_object('job', null, 'sourceCheck', jsonb_build_object('projectId', claimed.project_id,
    'asset', source_asset, 'attemptId', claimed.attempt));
end $$;

create or replace function public.studio_report_source(worker_id uuid, proj uuid, source_id uuid, attempt_id uuid, result text)
returns jsonb language plpgsql set search_path = '' as $$
declare updated uuid;
begin
  if result is null or result not in ('checking', 'waiting', 'ready', 'changed', 'unavailable') then
    raise exception 'Неизвестный результат проверки исходника.' using errcode = '22023';
  end if;
  update public.studio_worker_sources c set status = result, next_check_at = now() +
    case result when 'checking' then interval '90 seconds' when 'waiting' then interval '15 seconds'
      else interval '60 seconds' end,
    attempt = case when result = 'checking' then c.attempt end
    where c.project_id = proj and c.source_id = studio_report_source.source_id and c.worker_id = studio_report_source.worker_id
      and c.attempt = attempt_id and c.status = 'checking' and c.next_check_at > now()
      and exists (select 1 from public.studio_projects p join public.studio_workers w using (workspace_id)
        where p.id = proj and p.archived_at is null and w.id = studio_report_source.worker_id and w.enabled)
    returning c.source_id into updated;
  if updated is null then return null; end if;
  update public.studio_workers set last_seen = now() where id = studio_report_source.worker_id;
  return jsonb_build_object('status', result);
end $$;

-- Из 20261211: идущую проверку файла теперь видно по каждому сборщику.
create or replace function public.studio_purge_project(actor uuid, proj uuid, expected_archived_at timestamptz)
returns jsonb language plpgsql set search_path = '' as $$
declare target public.studio_projects; receipt public.studio_project_purges; pending bigint;
begin
  -- Same project-row lock as rename/trash/restore; active revision/source mutations take a shared lock.
  select p.* into target from public.studio_projects p join public.studio_members m using (workspace_id)
    where p.id = proj and m.user_id = actor for update of p for key share of m;
  if not found then
    select d.* into receipt from public.studio_project_purges d join public.studio_members m using (workspace_id)
      where d.project_id = proj and m.user_id = actor;
    if not found then raise exception 'Проект недоступен.' using errcode = '42501'; end if;
    if receipt.archived_at is distinct from expected_archived_at then
      raise exception 'Состояние корзины изменилось. Обнови список.' using errcode = '22023';
    end if;
    select count(*) into pending from public.studio_preview_cleanup where project_id = proj;
    return jsonb_build_object('id', proj, 'purged', true, 'alreadyDeleted', true, 'previewCleanupPending', pending);
  end if;
  if target.archived_at is null or target.archived_at is distinct from expected_archived_at then
    raise exception 'Проект не в корзине или её состояние изменилось. Обнови список.' using errcode = '22023';
  end if;

  -- Fence heartbeat, completion and source reports before examining their leases.
  perform 1 from public.studio_jobs j join public.studio_revisions r on r.id = j.revision_id
    where r.project_id = proj order by j.id for update of j;
  perform 1 from public.studio_source_checks s where s.project_id = proj order by s.id for update of s;
  perform 1 from public.studio_worker_sources c where c.project_id = proj order by c.source_id, c.worker_id for update of c;
  if exists (select 1 from public.studio_jobs j join public.studio_revisions r on r.id = j.revision_id
      where r.project_id = proj and j.state = 'running' and j.lease_until > now())
    or exists (select 1 from public.studio_worker_sources c where c.project_id = proj
      and c.status = 'checking' and c.next_check_at > now()) then
    raise exception 'Сборщик ещё выполняет операцию. Повтори удаление после её завершения.' using errcode = '22023';
  end if;

  -- Refuse inconsistent cross-project references instead of removing somebody else's data.
  if exists (select 1 from public.studio_artifacts a
    join public.studio_jobs j on j.id = a.job_id
    join public.studio_revisions jr on jr.id = j.revision_id
    join public.studio_revisions ar on ar.id = a.revision_id
    where (jr.project_id = proj or ar.project_id = proj)
      and (jr.project_id <> ar.project_id or a.profile <> j.profile
        or (a.profile = 'preview' and a.object_key is distinct from j.id::text || '/' || j.attempt::text || '.mp4')))
    or exists (select 1 from public.studio_artifacts a join public.studio_revisions ar on ar.id = a.revision_id
      join public.studio_jobs j on a.object_key like j.id::text || '/%'
      join public.studio_revisions jr on jr.id = j.revision_id
      where jr.project_id = proj and ar.project_id <> proj) then
    raise exception 'Обнаружены связанные данные другого проекта. Удаление остановлено.' using errcode = '22023';
  end if;
  if exists (select 1 from public.studio_revisions child join public.studio_revisions parent on parent.id = child.parent_id
    where parent.project_id = proj and child.project_id <> proj) then
    raise exception 'Есть зависимые версии другого проекта. Удаление остановлено.' using errcode = '22023';
  end if;

  insert into public.studio_project_purges(project_id, workspace_id, archived_at, purged_by)
    values (proj, target.workspace_id, target.archived_at, actor);
  -- Keep the job namespace even for failed/retried jobs, which may have unregistered preview objects.
  -- Signed upload URLs cannot be revoked individually. Wait 24h (well beyond their usual 2h TTL).
  insert into public.studio_preview_cleanup(job_id, project_id, not_before)
    select j.id, proj, clock_timestamp() + interval '24 hours'
    from public.studio_jobs j join public.studio_revisions r on r.id = j.revision_id
    where r.project_id = proj and j.profile = 'preview';
  select count(*) into pending from public.studio_preview_cleanup where project_id = proj;

  delete from public.studio_comments c using public.studio_revisions r
    where c.revision_id = r.id and r.project_id = proj;
  delete from public.studio_artifacts a using public.studio_revisions r
    where a.revision_id = r.id and r.project_id = proj;
  delete from public.studio_jobs j using public.studio_revisions r
    where j.revision_id = r.id and r.project_id = proj;
  -- One statement removes parent and child revisions together; FK validation remains enabled.
  delete from public.studio_revisions where project_id = proj;
  -- studio_source_checks and studio_worker_sources have ON DELETE CASCADE.
  delete from public.studio_projects where id = proj;
  return jsonb_build_object('id', proj, 'purged', true, 'alreadyDeleted', false, 'previewCleanupPending', pending);
end $$;

-- Из 20261212: у события видно, какой сборщик его прислал.
create or replace function public.studio_diagnostic_ingest(actor uuid, sender_worker uuid, scope_project uuid, events jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare scope uuid := public.studio_diagnostic_scope(actor, sender_worker, scope_project);
  recorded integer; minute_bucket timestamptz := date_trunc('minute', clock_timestamp());
  utc_day date := (minute_bucket at time zone 'UTC')::date;
begin
  if jsonb_typeof(events) is distinct from 'array' then
    raise exception 'Нужен пакет диагностических событий.' using errcode = '22023';
  end if;
  if jsonb_array_length(events) not between 1 and 50 then
    raise exception 'Ожидается от 1 до 50 событий.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(events) as incoming(entry)
    where jsonb_typeof(entry) is distinct from 'object' or entry->>'schema_version' is distinct from '1'
      or entry->>'event_id' is null or entry->>'project_id' is distinct from scope_project::text
      or (sender_worker is not null and entry->>'component' is distinct from 'worker')
      or (actor is not null and coalesce(entry->>'component', '') not in ('web', 'desktop'))
      or (entry ? 'revision_id' and not exists (
        select 1 from public.studio_revisions r where r.id = (entry->>'revision_id')::uuid and r.project_id = scope_project
      ))
      or (entry ? 'job_id' and not exists (
        select 1 from public.studio_jobs j join public.studio_revisions r on r.id = j.revision_id
        where j.id = (entry->>'job_id')::uuid and r.project_id = scope_project
          and (not (entry ? 'revision_id') or r.id = (entry->>'revision_id')::uuid)
      ))
      or (entry ? 'source_id' and not exists (
        select 1 from public.studio_source_checks s where s.id = (entry->>'source_id')::uuid and s.project_id = scope_project
      ))
      or (entry ? 'attempt_id' and not (entry ? 'job_id' or entry ? 'source_id'))
  ) then
    raise exception 'Событие выходит за границы указанного проекта или компонента.' using errcode = '22023';
  end if;

  insert into public.studio_diagnostic_events(workspace_id, event_id, project_id, event, worker_id)
    select scope, (entry->>'event_id')::uuid, scope_project, entry, sender_worker from jsonb_array_elements(events) as incoming(entry)
    order by entry->>'event_id'
    on conflict (workspace_id, event_id) do nothing;
  get diagnostics recorded = row_count;
  if recorded > 0 then
    insert into public.studio_diagnostic_rate as quota(workspace_id, minute_start, event_count, day_start, day_count)
      values (scope, minute_bucket, recorded, utc_day, recorded)
      on conflict (workspace_id) do update set
        minute_start = greatest(quota.minute_start, excluded.minute_start),
        event_count = case when quota.minute_start < excluded.minute_start
          then excluded.event_count else quota.event_count + excluded.event_count end,
        day_start = greatest(quota.day_start, excluded.day_start),
        day_count = case when quota.day_start < excluded.day_start
          then excluded.day_count else quota.day_count + excluded.day_count end
      where (quota.minute_start < excluded.minute_start or quota.event_count + excluded.event_count <= 300)
        and (quota.day_start < excluded.day_start or quota.day_count + excluded.day_count <= 3000);
    if not found then
      raise exception 'Журнал занят. Повтори отправку позже.' using errcode = 'PT429';
    end if;
  end if;
  return jsonb_build_object('stored', recorded, 'duplicates', jsonb_array_length(events) - recorded);
end $$;

create or replace function public.studio_diagnostic_recent(actor uuid, scope_project uuid, row_limit integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare scope uuid := public.studio_diagnostic_scope(actor, null, scope_project);
begin
  if row_limit is null or row_limit not between 1 and 100 then
    raise exception 'Лимит просмотра от 1 до 100 событий.' using errcode = '22023';
  end if;
  return (select coalesce(jsonb_agg(r.event order by r.received_at desc, r.event_id), '[]'::jsonb)
    from (select case when w.id is null then e.event else e.event || jsonb_build_object('worker_name', w.name) end as event,
        e.received_at, e.event_id
      from public.studio_diagnostic_events e left join public.studio_workers w on w.id = e.worker_id
      where e.workspace_id = scope and (scope_project is null or e.project_id = scope_project)
        and e.received_at >= now() - interval '30 days'
      order by e.received_at desc, e.event_id limit row_limit) r);
end $$;

do $$
declare obj record;
begin
  for obj in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on p.pronamespace = n.oid
    where n.nspname = 'public' and p.proname in ('studio_source_status', 'studio_claim', 'studio_worker_next') loop
    execute format('revoke all on function %s from public, anon, authenticated', obj.signature);
    execute format('grant execute on function %s to service_role', obj.signature);
  end loop;
end $$;
commit;
