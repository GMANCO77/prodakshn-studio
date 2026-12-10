begin;

create table public.studio_shared_drafts (
  project_id uuid primary key references public.studio_projects on delete cascade,
  generation integer not null check (generation > 0),
  operation_id uuid not null,
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  revision jsonb not null check (jsonb_typeof(revision) = 'object' and octet_length(revision::text) <= 256000),
  target_duration_ms integer check (target_duration_ms between 1 and 1200000)
);
alter table public.studio_shared_drafts enable row level security;
revoke all on public.studio_shared_drafts from public, anon, authenticated;
grant select, insert, update on public.studio_shared_drafts to service_role;

create function public.studio_shared_draft_read(actor uuid, proj uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if not public.studio_can_use(actor, proj) then
    raise exception 'Проект недоступен.' using errcode = '42501';
  end if;
  return (select jsonb_build_object('generation', d.generation, 'revision', d.revision,
      'targetDurationMs', d.target_duration_ms, 'updatedAt', d.updated_at)
    from public.studio_shared_drafts d where d.project_id = proj);
end $$;

create function public.studio_shared_draft_save(actor uuid, proj uuid, expected_generation integer,
  op uuid, body jsonb, target_ms integer)
returns jsonb language plpgsql set search_path = '' as $$
declare current_draft public.studio_shared_drafts; next_generation integer; parent uuid;
begin
  if expected_generation is null or expected_generation not between 0 and 2147483646 or op is null
    or (target_ms is not null and target_ms not between 1 and 1200000)
    or jsonb_typeof(body) is distinct from 'object' or body->>'projectId' is distinct from proj::text then
    raise exception 'Данные черновика не подходят.' using errcode = '22023';
  end if;
  perform 1 from public.studio_projects p join public.studio_members m using (workspace_id)
    where p.id = proj and p.archived_at is null and m.user_id = actor for no key update of p;
  if not found then raise exception 'Проект недоступен.' using errcode = '42501'; end if;
  parent := (body->>'parentRevisionId')::uuid;
  if parent is not null and not exists (
    select 1 from public.studio_revisions r where r.id = parent and r.project_id = proj
  ) then
    raise exception 'Базовая версия относится к другому проекту.' using errcode = '22023';
  end if;
  select d.* into current_draft from public.studio_shared_drafts d where d.project_id = proj;
  if current_draft.updated_by = actor and current_draft.operation_id = op then
    if current_draft.generation <> expected_generation + 1
      or current_draft.revision is distinct from body or current_draft.target_duration_ms is distinct from target_ms then
      raise exception 'Этот запрос уже использован для другого черновика.' using errcode = '23505';
    end if;
    return jsonb_build_object('generation', current_draft.generation, 'updatedAt', current_draft.updated_at);
  end if;
  if coalesce(current_draft.generation, 0) <> expected_generation then
    raise exception 'Общий черновик изменился. Открой его и проверь правки перед повторным сохранением.' using errcode = '23505';
  end if;
  next_generation := expected_generation + 1;
  insert into public.studio_shared_drafts as d (project_id, generation, operation_id, updated_by, revision, target_duration_ms)
    values (proj, next_generation, op, actor, body, target_ms)
  on conflict (project_id) do update set generation=excluded.generation, operation_id=excluded.operation_id,
    updated_by=excluded.updated_by, updated_at=excluded.updated_at, revision=excluded.revision,
    target_duration_ms=excluded.target_duration_ms returning d.* into current_draft;
  return jsonb_build_object('generation', current_draft.generation, 'updatedAt', current_draft.updated_at);
end $$;

revoke all on function public.studio_shared_draft_read(uuid, uuid),
  public.studio_shared_draft_save(uuid, uuid, integer, uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.studio_shared_draft_read(uuid, uuid),
  public.studio_shared_draft_save(uuid, uuid, integer, uuid, jsonb, integer) to service_role;

commit;
