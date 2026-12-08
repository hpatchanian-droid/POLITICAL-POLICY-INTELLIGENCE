/**
 * Provider-agnostic session access for server components, actions and routes.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { authProvider } from "../env";
import { adminDb } from "../db";
import { LOCAL_SESSION_COOKIE, verifySession } from "./local";
import { supabaseServer } from "./supabase";

export interface SessionUser { userId: string; email: string }

export const getSession = cache(async (): Promise<SessionUser | null> => {
  if (authProvider() === "supabase") {
    const supabase = await supabaseServer();
    const { data } = await supabase.auth.getUser();
    if (!data.user) return null;
    return { userId: data.user.id, email: data.user.email ?? "" };
  }
  const store = await cookies();
  return verifySession(store.get(LOCAL_SESSION_COOKIE)?.value);
});

export async function requireUser(): Promise<SessionUser> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

export type OrgRole = "owner" | "admin" | "analyst" | "viewer";
export interface OrgContext {
  user: SessionUser;
  org: { id: string; name: string; plan: "starter" | "professional" | "enterprise"; industry: string | null; subscription_status: string };
  role: OrgRole;
  fullName: string | null;
  /** Every organization the user belongs to (for the organization switcher). */
  memberships: { id: string; name: string; role: OrgRole }[];
}

/** Resolves the active organization membership; sends users without one to onboarding. */
export const requireOrg = cache(async (): Promise<OrgContext> => {
  const user = await requireUser();
  const sql = adminDb();
  const rows = await sql`
    select o.id, o.name, o.plan, o.industry, o.subscription_status, m.role, p.full_name,
           (o.id = p.active_organization_id) as is_active
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    join public.profiles p on p.id = m.user_id
    where m.user_id = ${user.userId}
    order by (o.id = p.active_organization_id) desc nulls last, m.created_at asc`;
  if (!rows.length) redirect("/onboarding");
  const r = rows[0];
  return {
    user,
    org: { id: r.id as string, name: r.name as string, plan: r.plan as OrgContext["org"]["plan"], industry: r.industry as string | null, subscription_status: r.subscription_status as string },
    role: r.role as OrgRole,
    fullName: r.full_name as string | null,
    memberships: rows.map((m) => ({ id: m.id as string, name: m.name as string, role: m.role as OrgRole })),
  };
});

const RANK: Record<OrgRole, number> = { owner: 4, admin: 3, analyst: 2, viewer: 1 };
export function hasRole(ctx: { role: OrgRole }, min: OrgRole) {
  return RANK[ctx.role] >= RANK[min];
}
