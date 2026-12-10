begin;

create table public.studio_source_checks (
  project_id uuid not null references public.studio_projects on delete cascade,
  id uuid not null,
  asset jsonb not null,
  status text not null default 'waiting' check (status in ('waiting', 'checking', 'ready', 'changed', 'unavailable')),
  created_at timestamptz not null default now(),
  next_check_at timestamptz not null default now(),
  worker_id uuid references public.studio_workers,
  attempt uuid,
  primary key (project_id, id)
);
alter table public.studio_source_checks enable row level security;
revoke all on public.studio_source_checks from public, anon, authenticated;
create index studio_source_checks_pending on public.studio_source_checks (next_check_at) where status <> 'ready';

create function public.studio_register_source(actor uuid, proj uuid, source_id uuid, source_asset jsonb)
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
  return jsonb_build_object('project_id', saved.project_id, 'asset', saved.asset, 'status', saved.status);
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
    'jobs', coalesce((select jsonb_agg(to_jsonb(j) - 'attempt' - 'lease_worker_id' - 'lease_until') from public.studio_jobs j join r on r.id = j.revision_id), '[]'::jsonb),
    'artifacts', coalesce((select jsonb_agg(to_jsonb(a) - 'object_key') from public.studio_artifacts a join r on r.id = a.revision_id), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at) from public.studio_comments c join r on r.id = c.revision_id), '[]'::jsonb),
    'workers', coalesce((select jsonb_agg(jsonb_build_object('name', w.name, 'lastSeen', w.last_seen, 'engineReleaseId', w.engine_release))
      from public.studio_workers w join public.studio_members m using (workspace_id) where w.enabled and m.user_id = actor), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('project_id', s.project_id, 'asset', s.asset, 'status', s.status)
      order by s.created_at desc, s.id desc) from public.studio_source_checks s join p on p.id = s.project_id), '[]'::jsonb))
$$;

create or replace function public.studio_claim(worker_id uuid, engine_release text)
returns jsonb language plpgsql set search_path = '' as $$
declare workspace uuid; claimed public.studio_jobs; package jsonb;
begin
  update public.studio_workers w set last_seen = now(), engine_release = studio_claim.engine_release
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
      and not exists (
        select 1 from public.studio_source_checks s
        where s.project_id = p.id and s.id::text = r.body->>'sourceAssetId'
          and r.body->'assets' @> jsonb_build_array(s.asset) and s.status <> 'ready'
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

create function public.studio_worker_next(worker_id uuid, engine_release text)
returns jsonb language plpgsql set search_path = '' as $$
declare job jsonb; claimed public.studio_source_checks;
begin
  perform 1 from public.studio_workers w where w.id = worker_id and w.enabled for update;
  if not found then return jsonb_build_object('job', null); end if;
  if exists (select 1 from public.studio_source_checks s where s.worker_id = studio_worker_next.worker_id
    and s.status = 'checking' and s.next_check_at > now()) then
    return jsonb_build_object('job', null);
  end if;
  job := public.studio_claim(worker_id, engine_release);
  if job is not null then return jsonb_build_object('job', job); end if;
  if exists (select 1 from public.studio_jobs j where j.lease_worker_id = worker_id and j.state = 'running' and j.lease_until > now()) then
    return jsonb_build_object('job', null);
  end if;
  with next as (
    select s.project_id, s.id from public.studio_source_checks s
      join public.studio_projects p on p.id = s.project_id
      join public.studio_workers w on w.workspace_id = p.workspace_id
    where w.id = studio_worker_next.worker_id and w.enabled and p.archived_at is null
      and s.status <> 'ready' and s.next_check_at <= now()
      and (s.id = (select newest.id from public.studio_source_checks newest
        where newest.project_id = p.id order by newest.created_at desc, newest.id desc limit 1)
        or exists (select 1 from public.studio_revisions r join public.studio_jobs j on j.revision_id = r.id
          where r.project_id = p.id and j.state = 'queued' and r.body->>'sourceAssetId' = s.id::text))
    order by s.next_check_at, s.created_at, s.id for update of s skip locked limit 1
  )
  update public.studio_source_checks s set status = 'checking', worker_id = studio_worker_next.worker_id,
    attempt = gen_random_uuid(), next_check_at = now() + interval '90 seconds'
    from next where s.project_id = next.project_id and s.id = next.id returning s.* into claimed;
  return jsonb_build_object('job', null, 'sourceCheck',
    case when claimed.id is not null then jsonb_build_object('projectId', claimed.project_id,
      'asset', claimed.asset, 'attemptId', claimed.attempt) end);
end $$;

create function public.studio_report_source(worker_id uuid, proj uuid, source_id uuid, attempt_id uuid, result text)
returns jsonb language plpgsql set search_path = '' as $$
declare updated uuid;
begin
  if result is null or result not in ('checking', 'waiting', 'ready', 'changed', 'unavailable') then
    raise exception 'Неизвестный результат проверки исходника.' using errcode = '22023';
  end if;
  update public.studio_source_checks s set status = result, next_check_at = now() +
    case result when 'checking' then interval '90 seconds' when 'waiting' then interval '15 seconds'
      else interval '60 seconds' end,
    attempt = case when result = 'checking' then s.attempt end
    where s.project_id = proj and s.id = source_id and s.worker_id = studio_report_source.worker_id
      and s.attempt = attempt_id and s.status = 'checking' and s.next_check_at > now()
      and exists (select 1 from public.studio_projects p join public.studio_workers w using (workspace_id)
        where p.id = proj and p.archived_at is null and w.id = studio_report_source.worker_id and w.enabled)
    returning s.id into updated;
  if updated is null then return null; end if;
  update public.studio_workers set last_seen = now() where id = studio_report_source.worker_id;
  return jsonb_build_object('status', result);
end $$;

revoke all on function public.studio_register_source(uuid, uuid, uuid, jsonb),
  public.studio_worker_next(uuid, text), public.studio_report_source(uuid, uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.studio_register_source(uuid, uuid, uuid, jsonb),
  public.studio_worker_next(uuid, text), public.studio_report_source(uuid, uuid, uuid, uuid, text)
  to service_role;

commit;
