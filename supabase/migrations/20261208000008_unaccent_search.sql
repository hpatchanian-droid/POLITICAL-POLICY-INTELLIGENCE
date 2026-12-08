-- Accent-insensitive full-text search: "quebec" finds "Québec", "reglement" finds "règlement".
create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

-- Immutable wrapper so it can be used in a generated column and an index. The search_path
-- lets the dictionary resolve whether the extension lives in "extensions" (Supabase) or public.
create or replace function public.immutable_unaccent(text) returns text
language sql immutable parallel safe strict
set search_path = extensions, public, pg_catalog
as $$ select unaccent('unaccent'::regdictionary, $1) $$;

alter table public.developments drop column search;
alter table public.developments add column search tsvector generated always as (
  setweight(to_tsvector('simple', public.immutable_unaccent(coalesce(title,''))), 'A') ||
  setweight(to_tsvector('simple', public.immutable_unaccent(coalesce(title_alt,''))), 'A') ||
  setweight(to_tsvector('simple', public.immutable_unaccent(coalesce(institution_name,''))), 'B') ||
  setweight(to_tsvector('simple', public.immutable_unaccent(coalesce(summary,''))), 'B') ||
  setweight(to_tsvector('simple', public.immutable_unaccent(left(coalesce(body_text,''), 20000))), 'C')
) stored;
create index if not exists developments_search on public.developments using gin (search);
