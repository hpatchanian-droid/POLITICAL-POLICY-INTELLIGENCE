-- Priority ordering helpers used by alert generation.
create or replace function public.priority_rank(p text) returns integer
language sql immutable as $$
  select case p when 'critical' then 4 when 'high' then 3 when 'medium' then 2 when 'low' then 1 else 0 end
$$;

create or replace function public.greatest_priority(a text, b text) returns text
language sql immutable as $$
  select case when public.priority_rank(a) >= public.priority_rank(b) then a else b end
$$;
