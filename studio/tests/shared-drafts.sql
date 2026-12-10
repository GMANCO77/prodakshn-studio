do $$
declare
  author uuid := gen_random_uuid(); colleague uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  workspace uuid; project uuid; op uuid := gen_random_uuid(); card jsonb; result jsonb;
begin
  insert into auth.users values (author),(colleague),(outsider);
  insert into public.studio_workspaces(name) values ('Draft test') returning id into workspace;
  insert into public.studio_members values (workspace,author,'Author'),(workspace,colleague,'Colleague');
  project := (public.studio_create_project(author,'Draft test')->>'id')::uuid;
  card := jsonb_build_object('projectId',project,'cut',jsonb_build_object('segments','[]'::jsonb));
  if public.studio_shared_draft_read(author,project) is not null then raise exception 'Unexpected draft'; end if;
  result := public.studio_shared_draft_save(author,project,0,op,card,8100);
  if result->>'generation' is distinct from '1'
    or public.studio_shared_draft_save(author,project,0,op,card,8100) is distinct from result
    then raise exception 'Save or safe retry failed'; end if;
  begin
    perform public.studio_shared_draft_save(author,project,0,op,card,8101);
    raise exception 'A changed draft reused its operation ID';
  exception when unique_violation then null; end;
  begin
    perform public.studio_shared_draft_save(colleague,project,0,gen_random_uuid(),card,null);
    raise exception 'Concurrent editor overwrote first draft';
  exception when unique_violation then null; end;
  result := public.studio_shared_draft_read(colleague,project);
  if result->>'targetDurationMs' is distinct from '8100' or result->'revision' is distinct from card
    then raise exception 'Shared data was lost'; end if;
  result := public.studio_shared_draft_save(colleague,project,1,gen_random_uuid(),card,null);
  if result->>'generation' is distinct from '2' then raise exception 'Current generation did not save'; end if;
  begin
    perform public.studio_shared_draft_read(outsider,project);
    raise exception 'Outsider read shared draft';
  exception when insufficient_privilege then null; end;
  perform public.studio_change_project(author,project,'trash');
  begin
    perform public.studio_shared_draft_save(author,project,2,gen_random_uuid(),card,null);
    raise exception 'Archived draft was writable';
  exception when insufficient_privilege then null; end;
  delete from public.studio_projects where id=project;
  if exists(select 1 from public.studio_shared_drafts where project_id=project) then
    raise exception 'Deleted project retained its draft';
  end if;
  if has_table_privilege('authenticated','public.studio_shared_drafts','select')
    or has_function_privilege('anon','public.studio_shared_draft_read(uuid,uuid)','execute')
    or has_function_privilege('authenticated','public.studio_shared_draft_save(uuid,uuid,integer,uuid,jsonb,integer)','execute')
    then raise exception 'Wrong shared draft permissions'; end if;
end $$;
