create role anon;
create role authenticated;
create role service_role bypassrls; -- как в Supabase
create schema extensions;
create schema auth;
create table auth.users (id uuid primary key);
create schema storage;
create table storage.buckets (
  id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb
);
grant usage on schema storage to service_role;
grant select on storage.objects to service_role;
