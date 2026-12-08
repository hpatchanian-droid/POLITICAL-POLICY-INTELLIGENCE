-- Hardening: users may only edit their display name and active organization;
-- invitation acceptance matches against the authenticated account's email
-- (auth.users), never a user-editable profile field.
revoke update on public.profiles from authenticated;
grant update (full_name, active_organization_id) on public.profiles to authenticated;

create or replace function public.accept_invitation(p_token_hash text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  inv public.organization_invitations;
  user_email text;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select email into user_email from auth.users where id = uid;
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
