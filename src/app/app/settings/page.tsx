import { hasRole, requireOrg } from "@/lib/auth/session";
import { withUser } from "@/lib/db";
import { integrations } from "@/lib/env";
import { PLANS, entitlements, type PlanId } from "@/lib/plans";
import { priceFor } from "@/lib/billing";
import { ProfileForm } from "@/components/app/profile-form";
import { InviteForm, MemberControls, NotificationPrefsForm, PlanButton, PortalButton } from "@/components/app/settings-forms";
import { updateProfileAction } from "@/app/app/actions";
import { Badge, Notice, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { fmtDate, fmtDateTime } from "@/lib/format";
import type { SearchParams } from "@/components/app/filters";

export const metadata = { title: "Settings" };

const DEFAULT_KINDS = ["new_bill", "bill_status", "new_regulation", "announcement", "consultation", "deadline", "tracked_change", "saved_search"];

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireOrg();
  const sp = await searchParams;
  const isAdmin = hasRole(ctx, "admin");
  const ent = entitlements(ctx.org.plan);
  const integ = integrations();
  const data = await withUser(ctx.user.userId, async (tx) => ({
    org: (await tx`select * from public.organizations where id = ${ctx.org.id}`)[0],
    profile: (await tx`select * from public.intelligence_profiles where organization_id = ${ctx.org.id}`)[0],
    prefs: (await tx`select * from public.notification_preferences where user_id = ${ctx.user.userId} and organization_id = ${ctx.org.id}`)[0],
    members: await tx`select m.user_id, m.role, m.created_at, p.full_name, p.email from public.organization_members m
      join public.profiles p on p.id = m.user_id where m.organization_id = ${ctx.org.id} order by m.created_at`,
    invites: isAdmin ? await tx`select email, role, expires_at, created_at from public.organization_invitations
      where organization_id = ${ctx.org.id} and accepted_at is null and expires_at > now() order by created_at desc` : [],
    auditLog: isAdmin ? await tx`select a.action, a.target_type, a.target_id, a.metadata, a.created_at, p.email
      from public.audit_logs a left join public.profiles p on p.id = a.actor_id
      where a.organization_id = ${ctx.org.id} order by a.created_at desc limit 25` : [],
  }));
  const prof = data.profile;

  return (
    <>
      <PageHeader title="Settings" description={`${ctx.org.name} · you are ${ctx.role === "owner" ? "the owner" : `an ${ctx.role}`}`} />
      {sp.billing === "success" ? <div className="mb-4"><Notice tone="green">Checkout completed. Your plan updates as soon as Stripe confirms the subscription.</Notice></div> : null}
      <nav className="mb-6 flex flex-wrap gap-3 text-xs text-muted">
        {[["profile", "Intelligence profile"], ["notifications", "Notifications"], ["members", "Members"], ["billing", "Plan & billing"], ["integrations", "Integrations"], ...(isAdmin ? [["audit", "Audit log"]] : [])].map(([id, l]) => (
          <a key={id} href={`#${id}`} className="hover:text-fg">{l}</a>
        ))}
      </nav>
      <div className="space-y-6">
        <Panel id="profile">
          <PanelHeader title="Intelligence profile" description="Drives relevance scoring for every development. Saving recomputes all scores for your organization." />
          <div className="px-4 py-5">
            {!isAdmin ? <div className="mb-4"><Notice tone="blue">Only admins can change the profile.</Notice></div> : null}
            <ProfileForm
              action={updateProfileAction}
              submitLabel="Save profile"
              disabled={!isAdmin}
              defaults={{
                companyName: data.org.name as string, industry: (data.org.industry as string) ?? "", companyType: (data.org.company_type as string) ?? "",
                geography: (prof?.geography as string) ?? "", jurisdictions: (prof?.jurisdictions as string[]) ?? [],
                industries: ((prof?.industries as string[]) ?? []).filter((i) => i !== data.org.industry), topics: (prof?.topics as string[]) ?? [],
                keywords: (prof?.keywords as string[]) ?? [], regulatoryAreas: (prof?.regulatory_areas as string[]) ?? [], description: (prof?.company_description as string) ?? "",
              }}
            />
          </div>
        </Panel>

        <Panel id="notifications">
          <PanelHeader title="Notifications" description="Your personal alert preferences for this organization" />
          <div className="px-4 py-5">
            <NotificationPrefsForm
              realtimeAllowed={ent.realtimeAlerts} emailConfigured={integ.email}
              prefs={{
                in_app: data.prefs?.in_app ?? true, email_enabled: data.prefs?.email_enabled ?? true, frequency: data.prefs?.frequency ?? "daily",
                min_priority: data.prefs?.min_priority ?? "medium", kinds: (data.prefs?.kinds as string[]) ?? DEFAULT_KINDS,
              }}
            />
          </div>
        </Panel>

        <Panel id="members">
          <PanelHeader title="Members" description={`${data.members.length} of ${ent.maxMembers} seats on the ${ent.label} plan`} />
          <ul className="divide-y divide-line">
            {data.members.map((m) => (
              <li key={m.user_id as string} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-fg">{(m.full_name as string) || (m.email as string)}{m.user_id === ctx.user.userId ? <span className="text-faint"> (you)</span> : null}</div>
                  <div className="text-xs text-muted">{m.email as string} · joined {fmtDate(m.created_at as Date)}</div>
                </div>
                <MemberControls userId={m.user_id as string} role={m.role as string} isSelf={m.user_id === ctx.user.userId} canManage={isAdmin} />
              </li>
            ))}
          </ul>
          {isAdmin ? (
            <div className="space-y-3 border-t border-line px-4 py-4">
              <InviteForm />
              {data.invites.length ? (
                <ul className="space-y-1 text-xs text-muted">
                  {data.invites.map((i, n) => <li key={n}>Pending: {i.email as string} as {i.role as string} · expires {fmtDate(i.expires_at as Date)}</li>)}
                </ul>
              ) : null}
            </div>
          ) : null}
        </Panel>

        <Panel id="billing">
          <PanelHeader title="Plan & billing" description="Prices are shown at checkout. Contact sales for enterprise terms."
            actions={integ.stripe && data.org.stripe_customer_id && isAdmin ? <PortalButton /> : null} />
          <div className="px-4 py-4">
            <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              Current plan: <Badge tone="blue">{ent.label}</Badge> <Badge tone={data.org.subscription_status === "active" ? "green" : "amber"}>{(data.org.subscription_status as string).replace("_", " ")}</Badge>
            </div>
            {!integ.stripe ? <div className="mb-4"><Notice tone="amber">Online billing (Stripe) is not configured on this deployment. Plan changes are handled by your account administrator.</Notice></div> : null}
            <div className="grid gap-3 md:grid-cols-3">
              {(Object.keys(PLANS) as PlanId[]).map((id) => {
                const p = PLANS[id];
                return (
                  <div key={id} className={`rounded-lg border p-4 ${id === ctx.org.plan ? "border-signal-blue/60" : "border-line"} bg-ink-900/60`}>
                    <div className="text-sm font-semibold text-fg">{p.label}</div>
                    <p className="mt-1 text-xs text-muted">{p.summary}</p>
                    <ul className="mt-3 space-y-1 text-xs text-fg-2">
                      <li>{p.maxMembers} member{p.maxMembers === 1 ? "" : "s"}</li>
                      <li>Up to {p.industries} industr{p.industries === 1 ? "y" : "ies"}</li>
                      <li>{p.maxTrackedItems} tracked items · {p.maxSavedSearches} saved searches</li>
                      <li>{p.aiAnalysis ? "AI impact analysis" : "No AI analysis"}</li>
                      <li>{p.reports ? "Reports & PDF export" : "No reports"}</li>
                      <li>{p.realtimeAlerts ? "Real-time and digest email alerts" : "Digest email alerts"}</li>
                    </ul>
                    {isAdmin && integ.stripe && priceFor(id) ? <div className="mt-4"><PlanButton plan={id} label={`Choose ${p.label}`} current={id === ctx.org.plan && data.org.subscription_status === "active"} /></div> : null}
                  </div>
                );
              })}
            </div>
          </div>
        </Panel>

        <Panel id="integrations">
          <PanelHeader title="Integrations" description="What this deployment has configured. Missing integrations are reported honestly, never simulated." />
          <ul className="divide-y divide-line text-sm">
            {[
              ["Authentication", integ.auth === "supabase" ? "Supabase Auth" : "Local development auth", true],
              ["AI analysis", integ.ai ? "Anthropic API configured" : "Not configured — AI sections are disabled", integ.ai],
              ["Email delivery", integ.email ? "Resend configured" : "Not configured — emails are recorded but not sent", integ.email],
              ["Billing", integ.stripe ? "Stripe configured" : "Not configured", integ.stripe],
              ["Scheduled monitoring", integ.cron ? "Cron secret set" : "Not configured — run ingestion manually", integ.cron],
            ].map(([k, v, ok]) => (
              <li key={k as string} className="flex items-center justify-between px-4 py-2.5">
                <span className="text-fg-2">{k as string}</span>
                <span className="flex items-center gap-2 text-xs text-muted">{v as string}<Badge tone={ok ? "green" : "muted"}>{ok ? "On" : "Off"}</Badge></span>
              </li>
            ))}
          </ul>
        </Panel>

        {isAdmin ? (
          <Panel id="audit">
            <PanelHeader title="Audit log" description="Recent organization activity" />
            {data.auditLog.length ? (
              <ul className="divide-y divide-line text-xs">
                {data.auditLog.map((a, i) => (
                  <li key={i} className="flex flex-wrap gap-x-3 px-4 py-2 text-fg-2">
                    <span className="w-36 shrink-0 text-faint">{fmtDateTime(a.created_at as Date)}</span>
                    <span className="font-mono text-fg">{a.action as string}</span>
                    <span className="text-muted">{(a.email as string) ?? "system"}</span>
                    {a.target_type ? <span className="truncate text-faint">{a.target_type as string}:{a.target_id as string}</span> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-3 text-xs text-muted">No activity recorded yet.</p>}
          </Panel>
        ) : null}
      </div>
    </>
  );
}
