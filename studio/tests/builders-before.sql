-- Данные прежней схемы: общую отметку «готов» поставил Мак. Проверяется в builders.sql после миграции 20261222.
do $$
declare
  member_id uuid := gen_random_uuid(); space uuid; project uuid; mac uuid;
  source_id uuid := '00000000-0000-4000-8000-0000000000b1'; asset jsonb;
begin
  insert into auth.users values (member_id);
  insert into public.studio_workspaces(name) values ('Builders test') returning id into space;
  insert into public.studio_members values (space, member_id, 'Автор');
  insert into public.studio_workers(workspace_id, name, token_hash) values (space, 'Mac', repeat('b', 64)) returning id into mac;
  project := (public.studio_create_project(member_id, 'Two builders')->>'id')::uuid;
  asset := jsonb_build_object('id', source_id, 'path', 'video.mov', 'size', 10, 'sha256', repeat('c', 64));
  perform public.studio_register_source(member_id, project, source_id, asset);
  perform public.studio_report_source(mac, project, source_id,
    (public.studio_worker_next(mac, repeat('e', 40)) #>> '{sourceCheck,attemptId}')::uuid, 'ready');
end $$;
