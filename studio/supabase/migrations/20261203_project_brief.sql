begin;

-- Задание проекта для Claude: что хочет клиент, стиль, где титры. Видно обоим через studio_state.
alter table public.studio_projects add column brief text not null default '';

create function public.studio_set_brief(actor uuid, proj uuid, new_brief text)
returns jsonb language plpgsql set search_path = '' as $$
declare target public.studio_projects;
begin
  select p.* into target
  from public.studio_projects p join public.studio_members m on m.workspace_id = p.workspace_id
  where p.id = proj and m.user_id = actor
  for update of p;
  if not found then raise exception 'Проект недоступен.' using errcode = '42501'; end if;
  if target.archived_at is not null then
    raise exception 'Сначала восстанови проект из корзины.' using errcode = '22023';
  end if;
  if new_brief is null or char_length(new_brief) > 4000 then
    raise exception 'Задание должно быть не длиннее 4000 символов.' using errcode = '22023';
  end if;
  update public.studio_projects set brief = new_brief where id = proj returning * into target;
  return jsonb_build_object('id', target.id, 'brief', target.brief);
end $$;
revoke all on function public.studio_set_brief(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.studio_set_brief(uuid, uuid, text) to service_role;

commit;
