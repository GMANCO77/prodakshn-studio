do $$
declare
  actor uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  workspace uuid; other_workspace uuid; project uuid; other_project uuid; worker uuid;
  fixture_event_id uuid := gen_random_uuid(); browser_event jsonb; worker_event jsonb; result jsonb;
begin
  insert into auth.users values (actor), (outsider);
  insert into public.studio_workspaces(name) values ('Diagnostics test') returning id into workspace;
  insert into public.studio_workspaces(name) values ('Other diagnostics') returning id into other_workspace;
  insert into public.studio_members values
    (workspace, actor, 'Diagnostics actor'), (other_workspace, outsider, 'Diagnostics outsider');
  insert into public.studio_workers(workspace_id,name,token_hash)
    values (workspace,'Diagnostics Worker',repeat('7',64)) returning id into worker;
  project := (public.studio_create_project(actor,'Diagnostic project')->>'id')::uuid;
  other_project := (public.studio_create_project(outsider,'Other diagnostic project')->>'id')::uuid;
  browser_event := jsonb_build_object('schema_version',1,'event_id',fixture_event_id,
    'project_id',project,'component','web','event','app.started');
  worker_event := jsonb_build_object('schema_version',1,'event_id',gen_random_uuid(),
    'project_id',project,'component','worker','event','worker.started');

  result := public.studio_diagnostic_ingest(actor,null,project,jsonb_build_array(browser_event,browser_event));
  if result is distinct from '{"stored":1,"duplicates":1}'::jsonb then
    raise exception 'Duplicate events in a batch were not deduplicated';
  end if;
  result := public.studio_diagnostic_ingest(actor,null,project,jsonb_build_array(browser_event));
  if result is distinct from '{"stored":0,"duplicates":1}'::jsonb then
    raise exception 'Retried events were not deduplicated';
  end if;
  perform public.studio_diagnostic_ingest(null,worker,project,jsonb_build_array(worker_event));
  if (select count(*) from jsonb_array_elements(public.studio_diagnostic_recent(actor,project,50)) e
      where e->>'worker_name' = 'Diagnostics Worker' and e->>'component' = 'worker') <> 1 then
    raise exception 'Builder name is missing from its events';
  end if;
  if jsonb_array_length(public.studio_diagnostic_recent(actor,project,50)) <> 2
    or jsonb_array_length(public.studio_diagnostic_recent(outsider,null,50)) <> 0 then
    raise exception 'Diagnostic query crossed a workspace or lost events';
  end if;

  begin
    perform public.studio_diagnostic_ingest(outsider,null,project,jsonb_build_array(browser_event));
    raise exception 'Outsider ingested into a foreign project';
  exception when insufficient_privilege then null; end;
  begin
    perform public.studio_diagnostic_ingest(null,worker,other_project,
      jsonb_build_array(worker_event || jsonb_build_object('project_id',other_project)));
    raise exception 'Worker ingested into a foreign project';
  exception when insufficient_privilege then null; end;
  begin
    perform public.studio_diagnostic_recent(outsider,project,50);
    raise exception 'Outsider read another project';
  exception when insufficient_privilege then null; end;
  begin
    perform public.studio_diagnostic_ingest(actor,null,project,jsonb_build_array(worker_event));
    raise exception 'User was allowed to impersonate Worker';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.studio_diagnostic_ingest(actor,null,project,
      jsonb_build_array(browser_event || jsonb_build_object('job_id',gen_random_uuid())));
    raise exception 'Unverified job was accepted';
  exception when invalid_parameter_value then null; end;
  begin
    update public.studio_diagnostic_rate set event_count=300, minute_start=clock_timestamp()+interval '1 minute'
      where workspace_id=workspace;
    perform public.studio_diagnostic_ingest(actor,null,project,
      jsonb_build_array(browser_event || jsonb_build_object('event_id',gen_random_uuid())));
    raise exception 'Rate limit ignored';
  exception when sqlstate 'PT429' then null; end;
  if jsonb_array_length(public.studio_diagnostic_recent(actor,project,50)) <> 2 then
    raise exception 'Rate-limited batch was partially written';
  end if;
  update public.studio_diagnostic_events set received_at=now()-interval '31 days'
    where workspace_id=workspace and event_id=fixture_event_id;
  if jsonb_array_length(public.studio_diagnostic_recent(actor,project,50)) <> 1
    or public.studio_diagnostic_prune() <> 1 then raise exception 'Retention did not remove old events'; end if;
  delete from public.studio_projects where id=project;
  if exists(select 1 from public.studio_diagnostic_events where workspace_id=workspace) then
    raise exception 'Project deletion retained a diagnostic event';
  end if;
  if has_table_privilege('authenticated','public.studio_diagnostic_events','select')
    or has_table_privilege('anon','public.studio_diagnostic_events','insert')
    or has_function_privilege('authenticated','public.studio_diagnostic_ingest(uuid,uuid,uuid,jsonb)','execute')
    or has_function_privilege('anon','public.studio_diagnostic_recent(uuid,uuid,integer)','execute')
    or not has_function_privilege('service_role','public.studio_diagnostic_ingest(uuid,uuid,uuid,jsonb)','execute')
    then raise exception 'Invalid diagnostic permissions'; end if;
end $$;
