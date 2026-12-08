-- Row-level security, helper functions, grants and triggers.

-- ---------------------------------------------------------------------------
-- Helper functions (SECURITY DEFINER so policies can consult membership
-- without recursive RLS evaluation). search_path is pinned.
-- ---------------------------------------------------------------------------
create or replace function public.org_role_rank(role text) returns integer
language sql immutable as $$
  select case role when 'owner' then 4 when 'admin' then 3 when 'analyst' then 2 when 'viewer' then 1 else 0 end
$$;

create or replace function public.has_org_role(org uuid, min_role text default 'viewer') returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = org
      and m.user_id = auth.uid()
      and public.org_role_rank(m.role) >= public.org_role_rank(min_role)
  )
$$;

create or replace function public.shares_org_with(other_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_members a
    join public.organization_members b on a.organization_id = b.organization_id
    where a.user_id = auth.uid() and b.user_id = other_user
  )
$$;

-- Creates an organization with the caller as owner, atomically.
create or replace function public.create_organization(
  p_name text, p_industry text, p_company_type text, p_description text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  org_id uuid;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  insert into public.organizations (name, industry, company_type, description, created_by)
    values (p_name, p_industry, p_company_type, p_description, uid)
    returning id into org_id;
  insert into public.organization_members (organization_id, user_id, role) values (org_id, uid, 'owner');
  insert into public.intelligence_profiles (organization_id, updated_by) values (org_id, uid);
  insert into public.notification_preferences (user_id, organization_id) values (uid, org_id)
    on conflict do nothing;
  update public.profiles set active_organization_id = org_id where id = uid;
  insert into public.audit_logs (organization_id, actor_id, action, target_type, target_id)
    values (org_id, uid, 'organization.created', 'organization', org_id::text);
  return org_id;
end $$;

-- Accepts an invitation addressed to the caller's email.
create or replace function public.accept_invitation(p_token_hash text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  inv public.organization_invitations;
  user_email text;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select email into user_email from public.profiles where id = uid;
  select * into inv from public.organization_invitations
    where token_hash = p_token_hash and accepted_at is null and expires_at > now()
    for update;
  if inv.id is null then raise exception 'invitation not found or expired'; end if;
  if lower(inv.email) <> lower(user_email) then raise exception 'invitation is for a different email address'; end if;
  insert into public.organization_members (organization_id, user_id, role)
    values (inv.organization_id, uid, inv.role)
    on conflict (organization_id, user_id) do nothing;
  insert into public.notification_preferences (user_id, organization_id) values (uid, inv.organization_id)
    on conflict do nothing;
  update public.organization_invitations set accepted_at = now() where id = inv.id;
  update public.profiles set active_organization_id = inv.organization_id where id = uid;
  insert into public.audit_logs (organization_id, actor_id, action, target_type, target_id, metadata)
    values (inv.organization_id, uid, 'member.joined', 'user', uid::text, jsonb_build_object('role', inv.role));
  return inv.organization_id;
end $$;

-- Profile row for every auth user (works for Supabase Auth and the local provider).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), nullif(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
revoke all on all tables in schema public from anon, authenticated;

-- Reference / intelligence data: read-only for signed-in users.
grant select on public.jurisdictions, public.institutions, public.sources, public.ingestion_runs,
  public.developments, public.development_versions, public.development_changes,
  public.development_events, public.development_references, public.development_relations,
  public.legislation, public.regulatory_items, public.ai_analyses
  to authenticated;

-- Customer data.
grant select, update on public.profiles to authenticated;
grant select, update on public.organizations to authenticated;
grant select, insert, update, delete on public.organization_members, public.organization_invitations,
  public.saved_developments, public.tracked_items, public.saved_searches, public.reports to authenticated;
grant select, insert, update on public.intelligence_profiles, public.notification_preferences to authenticated;
grant select, update on public.notifications to authenticated;
grant select on public.relevance_scores to authenticated;
grant select, insert on public.audit_logs to authenticated;
-- email_outbox, rate_limits, jobs: no grants (service role only).

grant execute on function public.has_org_role(uuid, text), public.shares_org_with(uuid),
  public.create_organization(text, text, text, text), public.accept_invitation(text),
  public.org_role_rank(text) to authenticated;
grant all on all tables in schema public to service_role;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'jurisdictions','institutions','sources','ingestion_runs','developments','development_versions',
    'development_changes','development_events','development_references','development_relations',
    'legislation','regulatory_items','ai_analyses','profiles','organizations','organization_members',
    'organization_invitations','intelligence_profiles','relevance_scores','saved_developments',
    'tracked_items','saved_searches','notifications','notification_preferences','reports','audit_logs',
    'email_outbox','rate_limits','jobs']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Shared intelligence: readable by any authenticated user.
do $$
declare t text;
begin
  foreach t in array array[
    'jurisdictions','institutions','sources','ingestion_runs','developments','development_versions',
    'development_changes','development_events','development_references','development_relations',
    'legislation','regulatory_items','ai_analyses']
  loop
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_read', t);
  end loop;
end $$;

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_org_with(id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid()
    and (active_organization_id is null or public.has_org_role(active_organization_id, 'viewer')));

-- organizations (creation goes through create_organization())
create policy organizations_select on public.organizations for select to authenticated
  using (public.has_org_role(id, 'viewer'));
create policy organizations_update on public.organizations for update to authenticated
  using (public.has_org_role(id, 'admin')) with check (public.has_org_role(id, 'admin'));
-- Billing columns are only changed by the service role (Stripe webhook).
revoke update on public.organizations from authenticated;
grant update (name, industry, company_type, description) on public.organizations to authenticated;

-- organization_members
create policy members_select on public.organization_members for select to authenticated
  using (public.has_org_role(organization_id, 'viewer'));
create policy members_insert on public.organization_members for insert to authenticated
  with check (public.has_org_role(organization_id, 'admin') and role <> 'owner');
create policy members_update on public.organization_members for update to authenticated
  using (public.has_org_role(organization_id, 'admin') and role <> 'owner')
  with check (public.has_org_role(organization_id, 'admin') and role <> 'owner');
create policy members_delete on public.organization_members for delete to authenticated
  using ((public.has_org_role(organization_id, 'admin') and role <> 'owner')
         or (user_id = auth.uid() and role <> 'owner'));

-- invitations
create policy invitations_all on public.organization_invitations for all to authenticated
  using (public.has_org_role(organization_id, 'admin'))
  with check (public.has_org_role(organization_id, 'admin'));

-- intelligence profile
create policy iprofile_select on public.intelligence_profiles for select to authenticated
  using (public.has_org_role(organization_id, 'viewer'));
create policy iprofile_insert on public.intelligence_profiles for insert to authenticated
  with check (public.has_org_role(organization_id, 'admin'));
create policy iprofile_update on public.intelligence_profiles for update to authenticated
  using (public.has_org_role(organization_id, 'admin')) with check (public.has_org_role(organization_id, 'admin'));

-- relevance scores (written by service role)
create policy relevance_select on public.relevance_scores for select to authenticated
  using (public.has_org_role(organization_id, 'viewer'));

-- saved developments: personal, within an org the user belongs to
create policy saved_all on public.saved_developments for all to authenticated
  using (user_id = auth.uid() and public.has_org_role(organization_id, 'viewer'))
  with check (user_id = auth.uid() and public.has_org_role(organization_id, 'viewer'));

-- tracked items: shared by the org, managed by analysts and above
create policy tracked_select on public.tracked_items for select to authenticated
  using (public.has_org_role(organization_id, 'viewer'));
create policy tracked_insert on public.tracked_items for insert to authenticated
  with check (public.has_org_role(organization_id, 'analyst') and created_by = auth.uid());
create policy tracked_delete on public.tracked_items for delete to authenticated
  using (public.has_org_role(organization_id, 'analyst'));

-- saved searches: personal
create policy searches_all on public.saved_searches for all to authenticated
  using (user_id = auth.uid() and public.has_org_role(organization_id, 'viewer'))
  with check (user_id = auth.uid() and public.has_org_role(organization_id, 'viewer'));

-- notifications: own only; users may only mark as read
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = auth.uid() and public.has_org_role(organization_id, 'viewer'));
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy nprefs_all on public.notification_preferences for all to authenticated
  using (user_id = auth.uid() and public.has_org_role(organization_id, 'viewer'))
  with check (user_id = auth.uid() and public.has_org_role(organization_id, 'viewer'));

-- reports
create policy reports_select on public.reports for select to authenticated
  using (public.has_org_role(organization_id, 'viewer'));
create policy reports_insert on public.reports for insert to authenticated
  with check (public.has_org_role(organization_id, 'analyst') and created_by = auth.uid());
create policy reports_delete on public.reports for delete to authenticated
  using (created_by = auth.uid() or public.has_org_role(organization_id, 'admin'));

-- audit logs: admins read; members may append entries attributed to themselves
create policy audit_select on public.audit_logs for select to authenticated
  using (public.has_org_role(organization_id, 'admin'));
create policy audit_insert on public.audit_logs for insert to authenticated
  with check (actor_id = auth.uid() and public.has_org_role(organization_id, 'viewer'));
