begin;
create extension if not exists pgcrypto with schema extensions;

create table public.studio_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null
);
create table public.studio_members (
  workspace_id uuid not null references public.studio_workspaces,
  user_id uuid not null references auth.users on delete cascade,
  display_name text not null,
  primary key (workspace_id, user_id)
);
create table public.studio_projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.studio_workspaces,
  title text not null, created_at timestamptz not null default now()
);
create table public.studio_revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects,
  parent_id uuid references public.studio_revisions,
  author_id uuid not null, author_name text not null,
  operation_id uuid not null, body jsonb not null, preview_requested boolean not null,
  created_at timestamptz not null default now(),
  unique (project_id, author_id, operation_id)
);
create table public.studio_workers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.studio_workspaces,
  name text not null,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  enabled boolean not null default true,
  last_seen timestamptz,
  engine_release text
);
create table public.studio_jobs (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references public.studio_revisions,
  profile text not null check (profile in ('preview','final')),
  state text not null default 'queued' check (state in ('queued','running','succeeded','failed')),
  phase text, error text, lease_worker_id uuid references public.studio_workers,
  attempt uuid, lease_until timestamptz,
  created_at timestamptz not null default now(),
  unique (revision_id, profile)
);
create table public.studio_artifacts (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references public.studio_jobs,
  revision_id uuid not null references public.studio_revisions,
  profile text not null check (profile in ('preview','final')),
  object_key text, drive_id text,
  size bigint not null, duration_ms integer not null, sha256 text not null,
  created_at timestamptz not null default now(),
  check ((profile = 'preview' and object_key is not null and drive_id is null)
      or (profile = 'final' and drive_id is not null and object_key is null))
);
create table public.studio_comments (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references public.studio_revisions,
  author_id uuid not null, author_name text not null,
  time_ms integer not null check (time_ms >= 0),
  text text not null,
  created_at timestamptz not null default now()
);
create index studio_projects_workspace_idx on public.studio_projects(workspace_id);
create index studio_revisions_project_idx on public.studio_revisions(project_id, created_at);
create index studio_jobs_claim_idx on public.studio_jobs(state, created_at);
create index studio_comments_revision_idx on public.studio_comments(revision_id, created_at);

create function public.studio_can_use(actor uuid, proj uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.studio_projects p join public.studio_members m on m.workspace_id = p.workspace_id
    where p.id = proj and m.user_id = actor)
$$;

create function public.studio_state(actor uuid)
returns jsonb language sql stable set search_path = '' as $$
  with p as (select p.* from public.studio_projects p where public.studio_can_use(actor, p.id)),
  r as (select r.* from public.studio_revisions r join p on r.project_id = p.id)
  select jsonb_build_object(
    'displayName', (select m.display_name from public.studio_members m where m.user_id = actor limit 1),
    'projects', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc) from p), '[]'::jsonb),
    'revisions', coalesce((select jsonb_agg((to_jsonb(r) - 'body' - 'operation_id') order by r.created_at desc) from r), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(to_jsonb(j) - 'attempt' - 'lease_worker_id' - 'lease_until') from public.studio_jobs j join r on r.id = j.revision_id), '[]'::jsonb),
    'artifacts', coalesce((select jsonb_agg(to_jsonb(a) - 'object_key') from public.studio_artifacts a join r on r.id = a.revision_id), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at) from public.studio_comments c join r on r.id = c.revision_id), '[]'::jsonb),
    'workers', coalesce((select jsonb_agg(jsonb_build_object('name', w.name, 'lastSeen', w.last_seen, 'engineReleaseId', w.engine_release))
      from public.studio_workers w join public.studio_members m using (workspace_id) where w.enabled and m.user_id = actor), '[]'::jsonb))
$$;

create function public.studio_create_project(actor uuid, title text)
returns jsonb language plpgsql set search_path = '' as $$
declare workspace uuid; project uuid;
begin
  select m.workspace_id into workspace from public.studio_members m where m.user_id = actor order by m.workspace_id limit 1;
  if workspace is null then raise exception 'Доступ к студии не выдан.' using errcode = '42501'; end if;
  insert into public.studio_projects(workspace_id, title) values (workspace, title) returning id into project;
  return jsonb_build_object('id', project);
end $$;

create function public.studio_enqueue(actor uuid, rev uuid, render_profile text)
returns jsonb language plpgsql set search_path = '' as $$
declare proj uuid; job uuid;
begin
  select r.project_id into proj from public.studio_revisions r where r.id = rev;
  if not public.studio_can_use(actor, proj) then raise exception 'Версия недоступна.' using errcode = '42501'; end if;
  if render_profile = 'final' and not exists (select 1 from public.studio_artifacts a where a.revision_id = rev and a.profile = 'preview') then
    raise exception 'Сначала собери превью этой версии.' using errcode = '22023';
  end if;
  insert into public.studio_jobs as j (revision_id, profile) values (rev, render_profile)
  on conflict (revision_id, profile) do update set
    state = case when j.state = 'failed' then 'queued' else j.state end,
    error = case when j.state = 'failed' then null else j.error end,
    phase = case when j.state = 'failed' then null else j.phase end
  returning id into job;
  return jsonb_build_object('jobId', job);
end $$;

create function public.studio_save_revision(actor uuid, op uuid, body jsonb, enqueue_preview boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare proj uuid := (body->>'projectId')::uuid; parent uuid := (body->>'parentRevisionId')::uuid;
  author text; saved uuid; existing public.studio_revisions; job jsonb;
begin
  select m.display_name into author from public.studio_members m join public.studio_projects p using (workspace_id)
    where p.id = proj and m.user_id = actor;
  if author is null then raise exception 'Проект недоступен.' using errcode = '42501'; end if;
  if parent is not null and not exists(select 1 from public.studio_revisions r where r.id = parent and r.project_id = proj) then
    raise exception 'Родительская версия относится к другому проекту.' using errcode = '22023';
  end if;
  insert into public.studio_revisions(project_id, parent_id, author_id, author_name, operation_id, body, preview_requested)
  values (proj, parent, actor, author, op, body, enqueue_preview)
  on conflict (project_id, author_id, operation_id) do nothing returning id into saved;
  if saved is null then
    select r.* into existing from public.studio_revisions r
      where r.project_id = proj and r.author_id = actor and r.operation_id = op;
    if existing.body is distinct from body or existing.preview_requested is distinct from enqueue_preview then
      raise exception 'Этот запрос уже использован для другой версии.' using errcode = '23505';
    end if;
    saved := existing.id;
    if enqueue_preview then
      select jsonb_build_object('jobId', j.id) into job from public.studio_jobs j where j.revision_id = saved and j.profile = 'preview';
    end if;
  elsif enqueue_preview then
    job := public.studio_enqueue(actor, saved, 'preview');
  end if;
  return jsonb_build_object('revisionId', saved) || coalesce(job, '{}'::jsonb);
end $$;

create function public.studio_revision_body(actor uuid, rev uuid)
returns jsonb language sql stable set search_path = '' as $$
  select r.body from public.studio_revisions r where r.id = rev and public.studio_can_use(actor, r.project_id)
$$;

create function public.studio_comment(actor uuid, rev uuid, time_ms integer, note text)
returns jsonb language plpgsql set search_path = '' as $$
declare author text; comment_id uuid; duration integer;
begin
  select m.display_name into author from public.studio_revisions r join public.studio_projects p on p.id = r.project_id
    join public.studio_members m on m.workspace_id = p.workspace_id where r.id = rev and m.user_id = actor;
  if author is null then raise exception 'Версия недоступна.' using errcode = '42501'; end if;
  select a.duration_ms into duration from public.studio_artifacts a where a.revision_id = rev and a.profile = 'preview';
  if duration is null or time_ms > duration then raise exception 'Таймкод вне готового превью.' using errcode = '22023'; end if;
  insert into public.studio_comments(revision_id, author_id, author_name, time_ms, text)
  values (rev, actor, author, time_ms, note) returning id into comment_id;
  return jsonb_build_object('commentId', comment_id);
end $$;

create function public.studio_play_key(actor uuid, artifact_id uuid)
returns text language sql stable set search_path = '' as $$
  select a.object_key from public.studio_artifacts a join public.studio_revisions r on a.revision_id = r.id
    where a.id = artifact_id and public.studio_can_use(actor, r.project_id)
$$;

create function public.studio_claim(worker_id uuid, engine_release text)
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
    where p.workspace_id = workspace and r.body->>'engineReleaseId' = studio_claim.engine_release
      and (j.state = 'queued' or (j.state = 'running' and j.lease_until <= now()))
    order by j.created_at for update of j skip locked limit 1
  )
  update public.studio_jobs j set state = 'running', phase = 'preparing', error = null,
    lease_worker_id = worker_id, lease_until = now() + interval '90 seconds', attempt = gen_random_uuid()
    from next where j.id = next.id returning j.* into claimed;
  if claimed.id is null then return null; end if;
  select r.body into package from public.studio_revisions r where r.id = claimed.revision_id;
  return jsonb_build_object('id', claimed.id, 'attemptId', claimed.attempt, 'profile', claimed.profile, 'revision', package);
end $$;

create function public.studio_heartbeat(worker_id uuid, job_id uuid, attempt_id uuid, phase text)
returns jsonb language plpgsql set search_path = '' as $$
declare active uuid;
begin
  update public.studio_jobs j set lease_until = now() + interval '90 seconds', phase = studio_heartbeat.phase
    where j.id = job_id and j.lease_worker_id = worker_id and j.attempt = attempt_id
      and j.state = 'running' and j.lease_until > now() returning j.id into active;
  if active is null then return null; end if;
  update public.studio_workers set last_seen = now() where id = worker_id;
  return jsonb_build_object('ok', true);
end $$;

create function public.studio_target(worker_id uuid, job_id uuid, attempt_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('profile', j.profile, 'key', j.id::text || '/' || j.attempt::text || '.mp4')
  from public.studio_jobs j where j.id = job_id and j.lease_worker_id = worker_id and j.attempt = attempt_id
    and j.state = 'running' and j.lease_until > now()
$$;

create function public.studio_fail(worker_id uuid, job_id uuid, attempt_id uuid, explanation text)
returns jsonb language plpgsql set search_path = '' as $$
declare active uuid;
begin
  update public.studio_jobs j set state = 'failed', error = explanation, phase = null, lease_until = null
    where j.id = job_id and j.lease_worker_id = worker_id and j.attempt = attempt_id
      and j.state = 'running' and j.lease_until > now() returning j.id into active;
  if active is null then return null; end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.studio_complete(worker_id uuid, job_id uuid, attempt_id uuid,
  media_size bigint, duration_ms integer, digest text, output_drive_id text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare completed public.studio_jobs; artifact uuid;
begin
  update public.studio_jobs j set state = 'succeeded', phase = null, lease_until = null
    where j.id = job_id and j.lease_worker_id = worker_id and j.attempt = attempt_id
      and j.state = 'running' and j.lease_until > now() returning j.* into completed;
  if completed.id is null then return null; end if;
  insert into public.studio_artifacts(job_id, revision_id, profile, object_key, drive_id, size, duration_ms, sha256)
    values (completed.id, completed.revision_id, completed.profile,
      case when completed.profile = 'preview' then completed.id::text || '/' || attempt_id::text || '.mp4' end,
      output_drive_id, media_size, duration_ms, digest) returning id into artifact;
  return jsonb_build_object('artifactId', artifact);
end $$;

do $$
declare obj record;
begin
  for obj in select tablename from pg_tables where schemaname = 'public' and tablename like 'studio\_%' loop
    execute format('alter table public.%I enable row level security', obj.tablename);
    execute format('revoke all on public.%I from public, anon, authenticated', obj.tablename);
    execute format('grant select, insert, update, delete on public.%I to service_role', obj.tablename);
  end loop;
  for obj in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on p.pronamespace = n.oid
    where n.nspname = 'public' and p.proname like 'studio\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', obj.signature);
    execute format('grant execute on function %s to service_role', obj.signature);
  end loop;
end $$;
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('studio-previews', 'studio-previews', false, 50000000, array['video/mp4'])
on conflict (id) do nothing;
commit;
