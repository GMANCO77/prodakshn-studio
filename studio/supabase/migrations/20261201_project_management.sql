begin;

alter table public.studio_projects add column archived_at timestamptz;

create or replace function public.studio_can_use(actor uuid, proj uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.studio_projects p join public.studio_members m on m.workspace_id = p.workspace_id
    where p.id = proj and p.archived_at is null and m.user_id = actor)
$$;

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
      from public.studio_workers w join public.studio_members m using (workspace_id) where w.enabled and m.user_id = actor), '[]'::jsonb))
$$;

create function public.studio_change_project(actor uuid, proj uuid, action text, new_title text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare target public.studio_projects;
begin
  select p.* into target
  from public.studio_projects p join public.studio_members m on m.workspace_id = p.workspace_id
  where p.id = proj and m.user_id = actor
  for update of p;
  if not found then raise exception 'Проект недоступен.' using errcode = '42501'; end if;

  case action
    when 'rename' then
      if target.archived_at is not null then
        raise exception 'Сначала восстанови проект из корзины.' using errcode = '22023';
      end if;
      if coalesce(char_length(btrim(new_title)), 0) not between 1 and 100 then
        raise exception 'Название должно содержать от 1 до 100 символов.' using errcode = '22023';
      end if;
      update public.studio_projects set title = btrim(new_title) where id = proj returning * into target;
    when 'trash' then
      -- An in-flight heartbeat can renew even a lease that now looks expired.
      perform 1 from public.studio_jobs j join public.studio_revisions r on r.id = j.revision_id
      where r.project_id = proj and j.state = 'running' for update of j;
      if exists (
        select 1 from public.studio_jobs j join public.studio_revisions r on r.id = j.revision_id
        where r.project_id = proj and j.state = 'running' and j.lease_until > now()
      ) then
        raise exception 'Дождись завершения сборки и повтори удаление.' using errcode = '22023';
      end if;
      update public.studio_projects set archived_at = coalesce(archived_at, now())
      where id = proj returning * into target;
    when 'restore' then
      update public.studio_projects set archived_at = null where id = proj returning * into target;
    else
      raise exception 'Неизвестное действие с проектом.' using errcode = '22023';
  end case;

  return jsonb_build_object('id', target.id, 'title', target.title, 'archived_at', target.archived_at);
end $$;
revoke all on function public.studio_change_project(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.studio_change_project(uuid, uuid, text, text) to service_role;

create or replace function public.studio_enqueue(actor uuid, rev uuid, render_profile text)
returns jsonb language plpgsql set search_path = '' as $$
declare proj uuid; job uuid;
begin
  select p.id into proj from public.studio_revisions r join public.studio_projects p on p.id = r.project_id
  where r.id = rev and p.archived_at is null for share of p;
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

create or replace function public.studio_save_revision(actor uuid, op uuid, body jsonb, enqueue_preview boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare proj uuid := (body->>'projectId')::uuid; parent uuid := (body->>'parentRevisionId')::uuid;
  author text; saved uuid; existing public.studio_revisions; job jsonb;
begin
  select m.display_name into author from public.studio_members m join public.studio_projects p using (workspace_id)
    where p.id = proj and p.archived_at is null and m.user_id = actor for share of p;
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

create or replace function public.studio_comment(actor uuid, rev uuid, time_ms integer, note text)
returns jsonb language plpgsql set search_path = '' as $$
declare author text; comment_id uuid; duration integer;
begin
  select m.display_name into author from public.studio_revisions r join public.studio_projects p on p.id = r.project_id
    join public.studio_members m on m.workspace_id = p.workspace_id
    where r.id = rev and p.archived_at is null and m.user_id = actor for share of p;
  if author is null then raise exception 'Версия недоступна.' using errcode = '42501'; end if;
  select a.duration_ms into duration from public.studio_artifacts a where a.revision_id = rev and a.profile = 'preview';
  if duration is null or time_ms > duration then raise exception 'Таймкод вне готового превью.' using errcode = '22023'; end if;
  insert into public.studio_comments(revision_id, author_id, author_name, time_ms, text)
  values (rev, actor, author, time_ms, note) returning id into comment_id;
  return jsonb_build_object('commentId', comment_id);
end $$;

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
    order by j.created_at for update of j, p skip locked limit 1
  )
  update public.studio_jobs j set state = 'running', phase = 'preparing', error = null,
    lease_worker_id = worker_id, lease_until = now() + interval '90 seconds', attempt = gen_random_uuid()
    from next where j.id = next.id returning j.* into claimed;
  if claimed.id is null then return null; end if;
  select r.body into package from public.studio_revisions r where r.id = claimed.revision_id;
  return jsonb_build_object('id', claimed.id, 'attemptId', claimed.attempt, 'profile', claimed.profile, 'revision', package);
end $$;

commit;
