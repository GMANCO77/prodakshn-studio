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
  not_before timestamptz not null,
  claim_id uuid,
  claimed_until timestamptz,
  check ((claim_id is null) = (claimed_until is null))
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
  -- studio_source_checks has ON DELETE CASCADE.
  delete from public.studio_projects where id = proj;
  return jsonb_build_object('id', proj, 'purged', true, 'alreadyDeleted', false, 'previewCleanupPending', pending);
end $$;

-- Fence concurrent requests across the separate Storage and Postgres operations.
create function public.studio_preview_cleanup_next(actor uuid, take_claim boolean default false)
returns jsonb language plpgsql set search_path = '' as $$
declare claimed public.studio_preview_cleanup; pending bigint;
begin
  select count(*) into pending from public.studio_preview_cleanup c
    join public.studio_project_purges d using (project_id) join public.studio_members m using (workspace_id)
    where m.user_id = actor;
  if take_claim then
    with next as (
      select c.job_id from public.studio_preview_cleanup c
      join public.studio_project_purges d using (project_id) join public.studio_members m using (workspace_id)
      where m.user_id = actor and c.not_before <= now()
        and (c.claimed_until is null or c.claimed_until <= now())
        and not exists (select 1 from public.studio_jobs j where j.id = c.job_id)
        and not exists (select 1 from public.studio_artifacts a where a.object_key like c.job_id::text || '/%')
      order by c.not_before, c.job_id limit 1 for update of c skip locked
    )
    update public.studio_preview_cleanup c
      set claim_id = gen_random_uuid(), claimed_until = clock_timestamp() + interval '2 minutes'
      from next where c.job_id = next.job_id returning c.* into claimed;
  end if;
  return jsonb_build_object('jobId', claimed.job_id, 'claimId', claimed.claim_id, 'pending', pending);
end $$;

create function public.studio_preview_cleanup_finish(actor uuid, target_job uuid, expected_claim uuid, outcome text)
returns boolean language plpgsql set search_path = '' as $$
declare claimed public.studio_preview_cleanup;
begin
  if outcome is null or outcome not in ('complete', 'partial', 'failed') then
    raise exception 'Неизвестный результат очистки превью.' using errcode = '22023';
  end if;
  select c.* into claimed from public.studio_preview_cleanup c
    join public.studio_project_purges d using (project_id) join public.studio_members m using (workspace_id)
    where c.job_id = target_job and c.claim_id = expected_claim and c.claimed_until > now()
      and m.user_id = actor for update of c;
  if not found then return false; end if;
  if outcome = 'complete'
    and not exists (select 1 from public.studio_jobs j where j.id = target_job)
    and not exists (select 1 from public.studio_artifacts a where a.object_key like target_job::text || '/%') then
    delete from public.studio_preview_cleanup where job_id = target_job;
    return true;
  end if;
  update public.studio_preview_cleanup
    set claim_id = null, claimed_until = null,
      not_before = clock_timestamp() + case when outcome = 'partial' then interval '0 seconds' else interval '5 minutes' end
    where job_id = target_job;
  return outcome <> 'complete';
end $$;

revoke all on function public.studio_purge_project(uuid, uuid, timestamptz),
  public.studio_preview_cleanup_next(uuid, boolean),
  public.studio_preview_cleanup_finish(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.studio_purge_project(uuid, uuid, timestamptz),
  public.studio_preview_cleanup_next(uuid, boolean),
  public.studio_preview_cleanup_finish(uuid, uuid, uuid, text) to service_role;

commit;
