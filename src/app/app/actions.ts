"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { hasRole, requireOrg } from "@/lib/auth/session";
import { adminDb, withUser } from "@/lib/db";
import { entitlements } from "@/lib/plans";
import { parseProfileForm } from "@/lib/profile";
import { recomputeRelevance } from "@/lib/relevance";
import { audit } from "@/lib/audit";
import { emailLayout, escapeHtml, sendEmail } from "@/lib/email";
import { sha256 } from "@/lib/ingestion/util";
import { rateLimit } from "@/lib/rate-limit";
import { getProvider } from "@/lib/ai/provider";
import { analyzeDevelopment } from "@/lib/ai/engine";
import { TOPICS } from "@/lib/taxonomy";

const uuid = z.string().uuid();
type Result = { error?: string; message?: string } | undefined;

export async function toggleSaveAction(developmentId: string) {
  const ctx = await requireOrg();
  if (!uuid.safeParse(developmentId).success) return;
  await withUser(ctx.user.userId, async (tx) => {
    const del = await tx`delete from public.saved_developments where organization_id = ${ctx.org.id} and user_id = ${ctx.user.userId} and development_id = ${developmentId} returning 1`;
    if (!del.length) await tx`insert into public.saved_developments (organization_id, user_id, development_id) values (${ctx.org.id}, ${ctx.user.userId}, ${developmentId})`;
  });
  revalidatePath("/app", "layout");
}

export async function toggleTrackAction(developmentId: string): Promise<Result> {
  const ctx = await requireOrg();
  if (!uuid.safeParse(developmentId).success) return { error: "Invalid item" };
  if (!hasRole(ctx, "analyst")) return { error: "Viewers cannot change the organization watchlist." };
  const ent = entitlements(ctx.org.plan);
  const res = await withUser(ctx.user.userId, async (tx) => {
    const del = await tx`delete from public.tracked_items where organization_id = ${ctx.org.id} and kind = 'development' and development_id = ${developmentId} returning 1`;
    if (del.length) return { message: "Stopped tracking" };
    const [{ n }] = await tx`select count(*)::int as n from public.tracked_items where organization_id = ${ctx.org.id}`;
    if ((n as number) >= ent.maxTrackedItems) return { error: `Your ${ent.label} plan allows ${ent.maxTrackedItems} tracked items.` };
    await tx`insert into public.tracked_items (organization_id, created_by, kind, development_id) values (${ctx.org.id}, ${ctx.user.userId}, 'development', ${developmentId})`;
    return { message: "Tracking — your team will be notified of changes" };
  });
  if (!res.error) await audit(ctx.org.id, ctx.user.userId, res.message === "Stopped tracking" ? "watchlist.removed" : "watchlist.added", { type: "development", id: developmentId });
  revalidatePath("/app", "layout");
  return res;
}

export async function trackValueAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await requireOrg();
  if (!hasRole(ctx, "analyst")) return { error: "Viewers cannot change the organization watchlist." };
  const parsed = z.object({ kind: z.enum(["topic", "keyword"]), value: z.string().trim().min(2).max(80) })
    .safeParse({ kind: form.get("kind"), value: form.get("value") });
  if (!parsed.success) return { error: "Enter a keyword (2–80 characters) or choose a topic." };
  if (parsed.data.kind === "topic" && !TOPICS.some((t) => t.slug === parsed.data.value)) return { error: "Unknown topic" };
  const ent = entitlements(ctx.org.plan);
  const res = await withUser(ctx.user.userId, async (tx) => {
    const [{ n }] = await tx`select count(*)::int as n from public.tracked_items where organization_id = ${ctx.org.id}`;
    if ((n as number) >= ent.maxTrackedItems) return { error: `Your ${ent.label} plan allows ${ent.maxTrackedItems} tracked items.` };
    await tx`insert into public.tracked_items (organization_id, created_by, kind, value) values (${ctx.org.id}, ${ctx.user.userId}, ${parsed.data.kind}, ${parsed.data.value})
             on conflict do nothing`;
    return { message: "Added to watchlist" };
  });
  revalidatePath("/app/saved");
  return res;
}

export async function untrackAction(trackedId: string) {
  const ctx = await requireOrg();
  if (!uuid.safeParse(trackedId).success || !hasRole(ctx, "analyst")) return;
  await withUser(ctx.user.userId, (tx) => tx`delete from public.tracked_items where id = ${trackedId} and organization_id = ${ctx.org.id}`);
  revalidatePath("/app", "layout");
}

export async function saveSearchAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await requireOrg();
  const name = String(form.get("name") ?? "").trim();
  const query = String(form.get("query") ?? "{}");
  if (!name || name.length > 120) return { error: "Give the search a name (up to 120 characters)." };
  let q: Record<string, string>;
  try { q = z.record(z.string(), z.string().max(200)).parse(JSON.parse(query)); } catch { return { error: "Invalid search" }; }
  const ent = entitlements(ctx.org.plan);
  return withUser(ctx.user.userId, async (tx) => {
    const [{ n }] = await tx`select count(*)::int as n from public.saved_searches where organization_id = ${ctx.org.id} and user_id = ${ctx.user.userId}`;
    if ((n as number) >= ent.maxSavedSearches) return { error: `Your ${ent.label} plan allows ${ent.maxSavedSearches} saved searches.` };
    await tx`insert into public.saved_searches (organization_id, user_id, name, query, alerts_enabled) values
             (${ctx.org.id}, ${ctx.user.userId}, ${name}, ${tx.json(q)}, ${form.get("alerts") === "on"})`;
    revalidatePath("/app/saved");
    return { message: "Search saved" };
  });
}

export async function deleteSavedSearchAction(id: string) {
  const ctx = await requireOrg();
  if (!uuid.safeParse(id).success) return;
  await withUser(ctx.user.userId, (tx) => tx`delete from public.saved_searches where id = ${id} and user_id = ${ctx.user.userId}`);
  revalidatePath("/app/saved");
}

export async function markNotificationsReadAction(ids?: string[]) {
  const ctx = await requireOrg();
  await withUser(ctx.user.userId, (tx) => ids?.length
    ? tx`update public.notifications set read_at = now() where user_id = ${ctx.user.userId} and id = any(${ids.filter((i) => uuid.safeParse(i).success)}) and read_at is null`
    : tx`update public.notifications set read_at = now() where user_id = ${ctx.user.userId} and organization_id = ${ctx.org.id} and read_at is null`);
  revalidatePath("/app", "layout");
}

export async function updateProfileAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await requireOrg();
  if (!hasRole(ctx, "admin")) return { error: "Only organization admins can edit the intelligence profile." };
  const parsed = parseProfileForm(form);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const p = parsed.data;
  const ent = entitlements(ctx.org.plan);
  const industries = [...new Set([p.industry, ...p.industries])];
  if (industries.length > ent.industries) return { error: `Your ${ent.label} plan covers up to ${ent.industries} industr${ent.industries === 1 ? "y" : "ies"}.` };
  await withUser(ctx.user.userId, async (tx) => {
    await tx`update public.organizations set name = ${p.companyName}, industry = ${p.industry}, company_type = ${p.companyType},
             description = ${p.description || null} where id = ${ctx.org.id}`;
    await tx`update public.intelligence_profiles set industries = ${industries}, jurisdictions = ${p.jurisdictions}, topics = ${p.topics},
             keywords = ${p.keywords}, regulatory_areas = ${p.regulatoryAreas}, geography = ${p.geography || null},
             company_description = ${p.description || null}, updated_by = ${ctx.user.userId}, updated_at = now()
             where organization_id = ${ctx.org.id}`;
  });
  await audit(ctx.org.id, ctx.user.userId, "profile.updated", { type: "organization", id: ctx.org.id });
  await recomputeRelevance({ orgIds: [ctx.org.id] });
  revalidatePath("/app", "layout");
  return { message: "Profile saved. Relevance scores recomputed." };
}

export async function updateNotificationPrefsAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await requireOrg();
  const parsed = z.object({
    in_app: z.boolean(), email_enabled: z.boolean(),
    frequency: z.enum(["realtime", "daily", "weekly", "off"]),
    min_priority: z.enum(["critical", "high", "medium", "low"]),
    kinds: z.array(z.enum(["new_bill", "bill_status", "new_regulation", "announcement", "consultation", "deadline", "tracked_change", "saved_search"])),
  }).safeParse({
    in_app: form.get("in_app") === "on", email_enabled: form.get("email_enabled") === "on",
    frequency: form.get("frequency"), min_priority: form.get("min_priority"), kinds: form.getAll("kinds"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const p = parsed.data;
  if (p.frequency === "realtime" && !entitlements(ctx.org.plan).realtimeAlerts) return { error: "Real-time email alerts are not included in your plan." };
  await withUser(ctx.user.userId, (tx) => tx`
    insert into public.notification_preferences (user_id, organization_id, in_app, email_enabled, frequency, min_priority, kinds, updated_at)
    values (${ctx.user.userId}, ${ctx.org.id}, ${p.in_app}, ${p.email_enabled}, ${p.frequency}, ${p.min_priority}, ${p.kinds}, now())
    on conflict (user_id, organization_id) do update set in_app = excluded.in_app, email_enabled = excluded.email_enabled,
      frequency = excluded.frequency, min_priority = excluded.min_priority, kinds = excluded.kinds, updated_at = now()`);
  revalidatePath("/app/settings");
  return { message: "Notification preferences saved." };
}

export async function inviteMemberAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await requireOrg();
  if (!hasRole(ctx, "admin")) return { error: "Only admins can invite members." };
  const parsed = z.object({ email: z.string().trim().toLowerCase().email(), role: z.enum(["admin", "analyst", "viewer"]) })
    .safeParse({ email: form.get("email"), role: form.get("role") });
  if (!parsed.success) return { error: "Enter a valid email and role." };
  if (!(await rateLimit(`invite:${ctx.org.id}`, 30, 86400)).ok) return { error: "Invitation limit reached for today." };
  const ent = entitlements(ctx.org.plan);
  const token = randomBytes(24).toString("base64url");
  const res = await withUser(ctx.user.userId, async (tx) => {
    const [{ n }] = await tx`select (select count(*) from public.organization_members where organization_id = ${ctx.org.id})
      + (select count(*) from public.organization_invitations where organization_id = ${ctx.org.id} and accepted_at is null and expires_at > now()) as n`;
    if (Number(n) >= ent.maxMembers) return { error: `Your ${ent.label} plan allows ${ent.maxMembers} member${ent.maxMembers === 1 ? "" : "s"}.` };
    await tx`insert into public.organization_invitations (organization_id, email, role, token_hash, invited_by, expires_at)
             values (${ctx.org.id}, ${parsed.data.email}, ${parsed.data.role}, ${sha256(token)}, ${ctx.user.userId}, now() + interval '7 days')`;
    return null;
  });
  if (res) return res;
  const link = `${process.env.APP_URL ?? "http://localhost:3000"}/invite/${token}`;
  const sent = await sendEmail({
    to: parsed.data.email, kind: "invitation", orgId: ctx.org.id,
    subject: `You've been invited to ${ctx.org.name} on Northline`,
    text: `You've been invited to join ${ctx.org.name} as ${parsed.data.role}. Accept: ${link} (valid 7 days)`,
    html: emailLayout(`Join ${ctx.org.name}`, `<p>You've been invited to join <strong>${escapeHtml(ctx.org.name)}</strong> as ${parsed.data.role}.</p><p><a href="${escapeHtml(link)}">Accept invitation</a> (valid for 7 days)</p>`),
  });
  await audit(ctx.org.id, ctx.user.userId, "member.invited", { type: "email", id: parsed.data.email }, { role: parsed.data.role });
  revalidatePath("/app/settings");
  return sent.status === "sent"
    ? { message: `Invitation sent to ${parsed.data.email}.` }
    : { message: `Invitation created. Email delivery is not configured — share this link with the invitee: ${link}` };
}

export async function changeMemberRoleAction(userId: string, role: string) {
  const ctx = await requireOrg();
  if (!hasRole(ctx, "admin") || !uuid.safeParse(userId).success || !["admin", "analyst", "viewer"].includes(role)) return;
  await withUser(ctx.user.userId, (tx) => tx`update public.organization_members set role = ${role} where organization_id = ${ctx.org.id} and user_id = ${userId}`);
  await audit(ctx.org.id, ctx.user.userId, "member.role_changed", { type: "user", id: userId }, { role });
  revalidatePath("/app/settings");
}

export async function removeMemberAction(userId: string) {
  const ctx = await requireOrg();
  if (!uuid.safeParse(userId).success) return;
  if (userId !== ctx.user.userId && !hasRole(ctx, "admin")) return;
  await withUser(ctx.user.userId, (tx) => tx`delete from public.organization_members where organization_id = ${ctx.org.id} and user_id = ${userId}`);
  await audit(ctx.org.id, ctx.user.userId, "member.removed", { type: "user", id: userId });
  revalidatePath("/app/settings");
}

export async function requestAnalysisAction(developmentId: string): Promise<Result> {
  const ctx = await requireOrg();
  if (!uuid.safeParse(developmentId).success) return { error: "Invalid item" };
  if (!entitlements(ctx.org.plan).aiAnalysis) return { error: "AI analysis is not included in your plan." };
  if (!getProvider()) return { error: "AI analysis is not configured on this deployment (ANTHROPIC_API_KEY missing)." };
  if (!(await rateLimit(`analysis:${ctx.org.id}`, 30, 3600)).ok) return { error: "Analysis limit reached. Try again in an hour." };
  const [current] = await adminDb()`select 1 from public.ai_analyses a join public.developments d on d.id = a.development_id
    where a.development_id = ${developmentId} and a.status = 'completed' and a.source_content_hash = d.content_hash`;
  if (current) return { message: "The latest analysis already reflects the current source version." };
  const r = await analyzeDevelopment(developmentId);
  await audit(ctx.org.id, ctx.user.userId, "analysis.requested", { type: "development", id: developmentId }, { status: r.status });
  revalidatePath(`/app/developments/${developmentId}`);
  if (r.status === "completed") return { message: "Analysis generated." };
  return { error: r.error ?? `Analysis ${r.status}` };
}

export async function switchOrganizationAction(orgId: string) {
  const ctx = await requireOrg();
  if (!uuid.safeParse(orgId).success || !ctx.memberships.some((m) => m.id === orgId)) return;
  await withUser(ctx.user.userId, (tx) => tx`update public.profiles set active_organization_id = ${orgId} where id = ${ctx.user.userId}`);
  revalidatePath("/app", "layout");
  redirect("/app");
}

export async function startCheckoutAction(plan: "starter" | "professional" | "enterprise"): Promise<Result> {
  const ctx = await requireOrg();
  if (ctx.role !== "owner" && ctx.role !== "admin") return { error: "Only owners and admins can manage billing." };
  const { stripe, priceFor } = await import("@/lib/billing");
  const s = stripe();
  const price = priceFor(plan);
  if (!s || !price) return { error: "Online billing is not configured on this deployment. Contact sales to change plans." };
  const [org] = await adminDb()`select stripe_customer_id from public.organizations where id = ${ctx.org.id}`;
  const base = process.env.APP_URL ?? "http://localhost:3000";
  const session = await s.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price, quantity: 1 }],
    client_reference_id: ctx.org.id,
    ...(org?.stripe_customer_id ? { customer: org.stripe_customer_id as string } : { customer_email: ctx.user.email }),
    subscription_data: { metadata: { organization_id: ctx.org.id } },
    success_url: `${base}/app/settings?billing=success#billing`,
    cancel_url: `${base}/app/settings#billing`,
  });
  await audit(ctx.org.id, ctx.user.userId, "billing.checkout_started", { type: "organization", id: ctx.org.id }, { plan });
  if (!session.url) return { error: "Stripe did not return a checkout URL." };
  redirect(session.url);
}

export async function openBillingPortalAction(): Promise<Result> {
  const ctx = await requireOrg();
  if (ctx.role !== "owner" && ctx.role !== "admin") return { error: "Only owners and admins can manage billing." };
  const { stripe } = await import("@/lib/billing");
  const s = stripe();
  const [org] = await adminDb()`select stripe_customer_id from public.organizations where id = ${ctx.org.id}`;
  if (!s || !org?.stripe_customer_id) return { error: "No billing account exists for this organization yet." };
  const portal = await s.billingPortal.sessions.create({ customer: org.stripe_customer_id as string, return_url: `${process.env.APP_URL ?? "http://localhost:3000"}/app/settings#billing` });
  redirect(portal.url);
}

export async function createReportAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await requireOrg();
  if (!entitlements(ctx.org.plan).reports) return { error: "Reports are not included in your plan." };
  if (!hasRole(ctx, "analyst")) return { error: "Viewers cannot create reports." };
  const { ReportParams, buildReport } = await import("@/lib/reports");
  const parsed = ReportParams.safeParse({
    title: form.get("title"), from: form.get("from"), to: form.get("to"), minPriority: form.get("minPriority"),
    jurisdictions: form.getAll("jurisdictions"), scope: form.get("scope"), includeAnalysis: form.get("includeAnalysis") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (parsed.data.from > parsed.data.to) return { error: "The start date must be before the end date." };
  if (!(await rateLimit(`report:${ctx.org.id}`, 30, 3600)).ok) return { error: "Report limit reached. Try again later." };
  const id = await withUser(ctx.user.userId, async (tx) => {
    const content = await buildReport(tx, ctx.org.id, ctx.org.name, parsed.data);
    const [row] = await tx`insert into public.reports (organization_id, created_by, title, params, content)
      values (${ctx.org.id}, ${ctx.user.userId}, ${parsed.data.title}, ${tx.json(parsed.data)}, ${tx.json(content as never)}) returning id`;
    return row.id as string;
  });
  await audit(ctx.org.id, ctx.user.userId, "report.created", { type: "report", id });
  redirect(`/app/reports/${id}`);
}

export async function deleteReportAction(id: string) {
  const ctx = await requireOrg();
  if (!uuid.safeParse(id).success) return;
  await withUser(ctx.user.userId, (tx) => tx`delete from public.reports where id = ${id} and organization_id = ${ctx.org.id}`);
  await audit(ctx.org.id, ctx.user.userId, "report.deleted", { type: "report", id });
  redirect("/app/reports");
}
