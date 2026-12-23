-- «Расходы и место»: что запоминаем, что отдаём и кому.
do $$
declare actor uuid := gen_random_uuid(); outsider uuid := gen_random_uuid(); workspace uuid; result jsonb;
begin
  insert into auth.users values (actor), (outsider);
  insert into public.studio_workspaces(name) values ('Usage test') returning id into workspace;
  insert into public.studio_members values (workspace, actor, 'Usage actor');
  insert into storage.objects (bucket_id, name, metadata) values
    ('studio-previews', 'a', '{"size": 1000}'), ('studio-previews', 'b', '{"size": 500}'), ('studio-previews', 'c', null);

  set local role service_role;
  result := public.studio_usage(actor);
  if (result->>'fileBytes')::bigint <> 1500 or (result->>'files')::int <> 3 or (result->>'databaseBytes')::bigint < 1000000
    or (result->>'connections')::int < 1 or (result->>'maxConnections')::int < 1 or result->'spending' <> '[]'::jsonb then
    raise exception 'Usage without money is wrong: %', result;
  end if;

  perform public.studio_usage(actor, 11.36);
  perform public.studio_usage(actor, 11.36);
  result := public.studio_usage(actor, 11.5);
  if jsonb_array_length(result->'spending') <> 1 or (result->'spending'->0->>'total')::numeric <> 11.5 then
    raise exception 'One hour must keep one, the latest number: %', result;
  end if;
  update public.studio_spending set hour = hour - interval '3 hours';
  result := public.studio_usage(actor, 11.5);
  if jsonb_array_length(result->'spending') <> 1 then raise exception 'An unchanged number was stored again'; end if;

  insert into public.studio_spending values (clock_timestamp() - interval '90 days', 1), (clock_timestamp() - interval '60 days', 2);
  result := public.studio_usage(actor);
  if jsonb_array_length(result->'spending') <> 2 or (result->'spending'->0->>'total')::numeric <> 2 then
    raise exception 'The number before the window must come along, older ones must not: %', result;
  end if;

  begin
    perform public.studio_usage(outsider, 99);
    raise exception 'Outsider read the usage';
  exception when insufficient_privilege then null; end;
  begin
    perform public.studio_usage(actor, -1);
    raise exception 'A negative number was stored';
  exception when check_violation then null; end;

  set local role authenticated;
  begin
    perform public.studio_usage(actor);
    raise exception 'A browser role called the function';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.studio_spending;
    raise exception 'A browser role read the table';
  exception when insufficient_privilege then null; end;
  reset role;
end $$;
