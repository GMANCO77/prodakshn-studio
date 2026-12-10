begin;

create table public.studio_diagnostic_events (
  workspace_id uuid not null references public.studio_workspaces on delete cascade,
  event_id uuid not null,
  project_id uuid references public.studio_projects on delete cascade,
  received_at timestamptz not null default clock_timestamp(),
  event jsonb not null check (jsonb_typeof(event) = 'object' and octet_length(event::text) <= 4096),
  primary key (workspace_id, event_id)
);
create index studio_diagnostic_recent_idx
  on public.studio_diagnostic_events(workspace_id, received_at desc, event_id);
create index studio_diagnostic_recent_project_idx
  on public.studio_diagnostic_events(workspace_id, project_id, received_at desc, event_id);
create index studio_diagnostic_expiry_idx on public.studio_diagnostic_events(received_at);
create table public.studio_diagnostic_rate (
  workspace_id uuid primary key references public.studio_workspaces on delete cascade,
  minute_start timestamptz not null,
  event_count integer not null check (event_count between 0 and 300),
  day_start date not null,
  day_count integer not null check (day_count between 0 and 3000)
);

alter table public.studio_diagnostic_events enable row level security;
alter table public.studio_diagnostic_rate enable row level security;
revoke all on public.studio_diagnostic_events, public.studio_diagnostic_rate from public, anon, authenticated;
grant select, insert, delete on public.studio_diagnostic_events to service_role;
grant select, insert, update on public.studio_diagnostic_rate to service_role;

create function public.studio_diagnostic_scope(actor uuid, sender_worker uuid, scope_project uuid)
returns uuid language plpgsql stable set search_path = '' as $$
declare scope uuid; memberships uuid[];
begin
  if (actor is null) = (sender_worker is null) then
    raise exception 'Доступ к диагностике не выдан.' using errcode = '42501';
  end if;
  if sender_worker is not null then
    select w.workspace_id into scope from public.studio_workers w where w.id = sender_worker and w.enabled;
  elsif scope_project is not null then
    select p.workspace_id into scope from public.studio_projects p
      join public.studio_members m using (workspace_id) where p.id = scope_project and m.user_id = actor;
  else
    select array_agg(m.workspace_id) into memberships from public.studio_members m where m.user_id = actor;
    if cardinality(memberships) > 1 then
      raise exception 'Для диагностики выбери проект.' using errcode = '22023';
    end if;
    scope := memberships[1];
  end if;
  if scope is null or (scope_project is not null and not exists (
    select 1 from public.studio_projects p where p.id = scope_project and p.workspace_id = scope
  )) then
    raise exception 'Доступ к диагностике не выдан.' using errcode = '42501';
  end if;
  return scope;
end $$;

create function public.studio_diagnostic_ingest(actor uuid, sender_worker uuid, scope_project uuid, events jsonb)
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

  insert into public.studio_diagnostic_events(workspace_id, event_id, project_id, event)
    select scope, (entry->>'event_id')::uuid, scope_project, entry from jsonb_array_elements(events) as incoming(entry)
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

create function public.studio_diagnostic_recent(actor uuid, scope_project uuid, row_limit integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare scope uuid := public.studio_diagnostic_scope(actor, null, scope_project);
begin
  if row_limit is null or row_limit not between 1 and 100 then
    raise exception 'Лимит просмотра от 1 до 100 событий.' using errcode = '22023';
  end if;
  return (select coalesce(jsonb_agg(r.event order by r.received_at desc, r.event_id), '[]'::jsonb)
    from (select e.event, e.received_at, e.event_id from public.studio_diagnostic_events e
      where e.workspace_id = scope and (scope_project is null or e.project_id = scope_project)
        and e.received_at >= now() - interval '30 days'
      order by e.received_at desc, e.event_id limit row_limit) r);
end $$;

create function public.studio_diagnostic_prune()
returns integer language plpgsql set search_path = '' as $$
declare removed integer;
begin
  delete from public.studio_diagnostic_events e using (
    select workspace_id, event_id from public.studio_diagnostic_events
    where received_at < now() - interval '30 days'
    order by received_at limit 1000 for update skip locked
  ) expired where e.workspace_id = expired.workspace_id and e.event_id = expired.event_id;
  get diagnostics removed = row_count;
  return removed;
end $$;

revoke all on function public.studio_diagnostic_scope(uuid, uuid, uuid),
  public.studio_diagnostic_ingest(uuid, uuid, uuid, jsonb), public.studio_diagnostic_recent(uuid, uuid, integer),
  public.studio_diagnostic_prune() from public, anon, authenticated;
grant execute on function public.studio_diagnostic_scope(uuid, uuid, uuid),
  public.studio_diagnostic_ingest(uuid, uuid, uuid, jsonb), public.studio_diagnostic_recent(uuid, uuid, integer),
  public.studio_diagnostic_prune() to service_role;

commit;
