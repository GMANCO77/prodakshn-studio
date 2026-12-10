begin;

-- Minimal deletion receipt for safe retries; no titles, briefs or montage maps.
create table public.studio_project_purges (
  project_id uuid primary key,
  workspace_id uuid not null references public.studio_workspaces,
  archived_at timestamptz not null,
  purged_at timestamptz not null default now(),
  purged_by uuid not null
);
create table public.studio_preview_cleanup (
  job_id uuid primary key,
  project_id uuid not null references public.studio_project_purges(project_id),
  not_before timestamptz not null
);
create index studio_project_purges_workspace_idx on public.studio_project_purges(workspace_id);
create index studio_preview_cleanup_project_idx on public.studio_preview_cleanup(project_id);
create index studio_preview_cleanup_due_idx on public.studio_preview_cleanup(not_before);
alter table public.studio_project_purges enable row level security;
alter table public.studio_preview_cleanup enable row level security;
revoke all on public.studio_project_purges, public.studio_preview_cleanup from public, anon, authenticated;
grant select, insert, update, delete on public.studio_project_purges, public.studio_preview_cleanup to service_role;

create function public.studio_purge_project(actor uuid, proj uuid, expected_archived_at timestamptz)
returns jsonb language plpgsql set search_path = '' as $$
declare target public.studio_projects; receipt public.studio_project_purges; pending bigint;
begin
  -- Same project-row lock as rename/trash/restore; active revision/source mutations take a shared lock.
  select p.* into target from public.studio_projects p join public.studio_members m using (workspace_id)
    where p.id = proj and m.user_id = actor for update of p;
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
  if exists (select 1 from public.studio_jobs j join public.studio_revisions r on r.id = j.revision_id
      where r.project_id = proj and j.state = 'running' and j.lease_until > now())
    or exists (select 1 from public.studio_source_checks s where s.project_id = proj
      and s.status = 'checking' and s.next_check_at > now()) then
    raise exception 'Сборщик ещё выполняет операцию. Повтори удаление после её завершения.' using errcode = '22023';
  end if;

  -- Refuse inconsistent cross-project references instead of removing somebody else's data.
  if exists (select 1 from public.studio_artifacts a
    join public.studio_jobs j on j.id = a.job_id
    join public.studio_revisions jr on jr.id = j.revision_id
    join public.studio_revisions ar on ar.id = a.revision_id
    where (jr.project_id = proj) <> (ar.project_id = proj))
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
    select j.id, proj, now() + interval '24 hours'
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
  -- studio_source_checks has ON DELETE CASCADE.
  delete from public.studio_projects where id = proj;
  return jsonb_build_object('id', proj, 'purged', true, 'alreadyDeleted', false, 'previewCleanupPending', pending);
end $$;

-- Only authorized members can request cleanup of a deleted project's preview-job namespace.
create function public.studio_preview_cleanup_next(actor uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare next_job uuid; pending bigint;
begin
  select count(*) into pending from public.studio_preview_cleanup c
    join public.studio_project_purges d using (project_id) join public.studio_members m using (workspace_id)
    where m.user_id = actor;
  select c.job_id into next_job from public.studio_preview_cleanup c
    join public.studio_project_purges d using (project_id) join public.studio_members m using (workspace_id)
    where m.user_id = actor and c.not_before <= now()
      and not exists (select 1 from public.studio_jobs j where j.id = c.job_id)
      and not exists (select 1 from public.studio_artifacts a where a.object_key like c.job_id::text || '/%')
    order by c.not_before, c.job_id limit 1;
  return jsonb_build_object('jobId', next_job, 'pending', pending);
end $$;

create function public.studio_preview_cleanup_ack(actor uuid, target_job uuid)
returns boolean language plpgsql set search_path = '' as $$
declare removed uuid;
begin
  delete from public.studio_preview_cleanup c using public.studio_project_purges d, public.studio_members m
    where c.job_id = target_job and c.project_id = d.project_id and d.workspace_id = m.workspace_id
      and m.user_id = actor and c.not_before <= now()
      and not exists (select 1 from public.studio_jobs j where j.id = c.job_id)
      and not exists (select 1 from public.studio_artifacts a where a.object_key like c.job_id::text || '/%')
    returning c.job_id into removed;
  return removed is not null;
end $$;

revoke all on function public.studio_purge_project(uuid, uuid, timestamptz),
  public.studio_preview_cleanup_next(uuid), public.studio_preview_cleanup_ack(uuid, uuid) from public, anon, authenticated;
grant execute on function public.studio_purge_project(uuid, uuid, timestamptz),
  public.studio_preview_cleanup_next(uuid), public.studio_preview_cleanup_ack(uuid, uuid) to service_role;

commit;
