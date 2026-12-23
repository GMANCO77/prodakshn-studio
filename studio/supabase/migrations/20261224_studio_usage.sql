-- «Расходы и место»: сколько потрачено на нейросеть по дням и сколько занято в базе и файлах.
-- Vercel на нашем тарифе отдаёт только «всего потрачено», поэтому запоминаем это число, когда оно меняется.
-- Ничего существующего не меняет: прежний сайт и прежние программы работают с этой схемой как раньше.
begin;

create table public.studio_spending (
  hour timestamptz primary key,
  total numeric(12, 4) not null check (total >= 0)
);
comment on table public.studio_spending is 'Всего потрачено в AI Gateway, долларов: последнее известное число за час. Час без изменений не пишется.';
alter table public.studio_spending enable row level security;
revoke all on public.studio_spending from public, anon, authenticated;
grant select, insert, update on public.studio_spending to service_role;

-- spent — «всего потрачено» от Vercel, null — Vercel не ответил: тогда отдаём то, что уже знаем.
create function public.studio_usage(actor uuid, spent numeric default null)
returns jsonb language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.studio_members m where m.user_id = actor) then
    raise exception 'Доступ к студии не выдан.' using errcode = '42501';
  end if;
  if spent is not null and round(spent, 4) is distinct from
    (select s.total from public.studio_spending s order by s.hour desc limit 1) then
    insert into public.studio_spending values (date_trunc('hour', clock_timestamp()), round(spent, 4))
      on conflict (hour) do update set total = excluded.total;
  end if;
  return jsonb_build_object(
    'databaseBytes', (select sum(pg_catalog.pg_database_size(d.oid)) from pg_catalog.pg_database d
      where pg_catalog.has_database_privilege(d.oid, 'connect')),
    'fileBytes', (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o),
    'files', (select count(*) from storage.objects),
    'connections', (select count(*) from pg_catalog.pg_stat_activity a where a.datname = pg_catalog.current_database()),
    'maxConnections', pg_catalog.current_setting('max_connections')::integer,
    -- 31 день и последнее число перед ним: от него считается первый день.
    'spending', coalesce((select jsonb_agg(jsonb_build_object('at', s.hour, 'total', s.total) order by s.hour)
      from public.studio_spending s where s.hour >= coalesce(
        (select max(b.hour) from public.studio_spending b where b.hour < clock_timestamp() - interval '31 days'), '-infinity')), '[]'::jsonb)
  );
end $$;
revoke all on function public.studio_usage(uuid, numeric) from public, anon, authenticated;
grant execute on function public.studio_usage(uuid, numeric) to service_role;

commit;
