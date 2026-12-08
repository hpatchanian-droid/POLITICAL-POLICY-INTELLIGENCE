-- Places named in a development's official text, for the map.
-- Matched automatically against official gazetteers (ISQ for Quebec municipalities, MRCs
-- and regions; GeoNames for other Canadian places). Each row keeps the phrase it was
-- matched from, so the UI can show why a record is on the map.
create table public.development_places (
  development_id uuid not null references public.developments(id) on delete cascade,
  place_id text not null,              -- e.g. qc-mun-06005, qc-mrc-91, gn-bc-abbotsford
  place_name text not null,
  place_kind text not null check (place_kind in ('municipality','mrc','region','city')),
  province_code text not null,         -- CA-QC, CA-ON, …
  lat double precision not null,
  lon double precision not null,
  mention text not null check (mention in ('dateline','named')),
  evidence text not null,
  primary key (development_id, place_id)
);
create index development_places_place on public.development_places (place_id);
create index development_places_province on public.development_places (province_code);

grant select on public.development_places to authenticated;
grant all on public.development_places to service_role;
alter table public.development_places enable row level security;
create policy development_places_read on public.development_places for select to authenticated using (true);
