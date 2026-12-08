import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requireOrg } from "@/lib/auth/session";
import { getDashboard, getSources } from "@/lib/queries";
import { FeedList, BillStatusBadge, DeadlineChip, JurisdictionBadge, PriorityBadge, TypeBadge } from "@/components/app/intel";
import { Badge, EmptyState, Notice, PageHeader, Panel, PanelHeader, Stat } from "@/components/ui/primitives";
import { fmtDate, relTime } from "@/lib/format";

export const metadata = { title: "Dashboard" };

function MoreLink({ href, children = "View all" }: { href: string; children?: React.ReactNode }) {
  return <Link href={href} className="inline-flex items-center gap-1 text-xs text-signal-blue hover:underline">{children}<ArrowRight className="h-3 w-3" /></Link>;
}

export default async function Dashboard() {
  const ctx = await requireOrg();
  const [d, sources] = await Promise.all([getDashboard(ctx.user.userId, ctx.org.id), getSources(ctx.user.userId)]);
  const live = sources.filter((s) => s.connection_status !== "planned");
  const unhealthy = live.filter((s) => s.connection_status !== "operational");
  const lastSync = live.map((s) => s.last_success_at).filter(Boolean).sort((a, b) => +b! - +a!)[0];

  return (
    <>
      <PageHeader
        eyebrow={fmtDate(new Date(), { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
        title={`${ctx.org.name} — intelligence brief`}
        description="Developments ranked for your organization's intelligence profile. Every item links to its official source."
        actions={<span className="text-xs text-muted">Sources last synced {relTime(lastSync ?? null)}</span>}
      />

      {unhealthy.length ? (
        <div className="mb-4">
          <Notice tone="amber" title="Some sources need attention">
            {unhealthy.map((s) => `${s.name} (${s.connection_status.replace("_", " ")})`).join(", ")}. Data from these sources may be out of date.{" "}
            <Link href="/app/sources" className="text-signal-blue hover:underline">Source status</Link>
          </Notice>
        </div>
      ) : null}

      <Panel className="mb-6 grid grid-cols-2 divide-x divide-line md:grid-cols-4">
        <Stat label="Critical · 45 days" value={<span className="text-signal-red">{d.counts.critical}</span>} sub="Highest relevance to your profile" />
        <Stat label="High · 45 days" value={<span className="text-signal-amber">{d.counts.high}</span>} sub="Likely to matter to your business" />
        <Stat label="Open deadlines" value={d.openDeadlines} sub="Consultations & comment periods" />
        <Stat label="Watchlist" value={d.trackedCount} sub="Tracked bills, topics & keywords" />
      </Panel>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Panel>
            <PanelHeader title="Most important for you" description="Critical and high priority, last 45 days" actions={<MoreLink href="/app/intelligence?priority=critical" />} />
            <FeedList items={d.important} empty={
              <EmptyState title="Nothing critical or high priority right now">
                Nothing in the last 45 days scored high against your profile. Broaden your topics or keywords in{" "}
                <Link href="/app/settings" className="text-signal-blue">settings</Link> or browse the full feed.
              </EmptyState>} />
          </Panel>

          <Panel>
            <PanelHeader title="Legislative activity" description="Bills relevant to you, ordered by latest parliamentary activity" actions={<MoreLink href="/app/legislation" />} />
            {d.legislativeActivity.length ? (
              <ul className="divide-y divide-line">
                {d.legislativeActivity.map((b) => (
                  <li key={b.id} className="flex items-start gap-3 px-4 py-2.5">
                    <JurisdictionBadge code={b.jurisdiction_code} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/app/developments/${b.id}`} className="text-sm text-fg hover:text-signal-blue">{b.title}</Link>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                        <BillStatusBadge status={b.status} />
                        {b.status_label ? <span>{b.status_label}</span> : null}
                        <span>· {relTime(b.activity_at)}</span>
                      </div>
                    </div>
                    <PriorityBadge priority={b.priority} />
                  </li>
                ))}
              </ul>
            ) : <EmptyState title="No relevant bills found">Bills are scored against your industries, topics and keywords.</EmptyState>}
          </Panel>

          <Panel>
            <PanelHeader title="Regulatory developments" description="Proposed and final regulations, consultations" actions={<MoreLink href="/app/regulatory" />} />
            <FeedList items={d.regulatory} empty={<EmptyState title="No relevant regulatory items yet" />} />
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel>
            <PanelHeader title="Detected status changes" description="Bill stage changes observed by our monitors" />
            {d.legislative.length ? (
              <ul className="divide-y divide-line">
                {d.legislative.map((c) => (
                  <li key={c.change_id as string} className="px-4 py-2.5">
                    <Link href={`/app/developments/${c.id}`} className="line-clamp-2 text-[13px] text-fg hover:text-signal-blue">{c.title as string}</Link>
                    <div className="mt-1 text-xs text-muted">{c.change_summary as string} · {relTime(c.detected_at as Date)}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No changes detected yet">
                Changes appear after successive monitoring runs observe a bill moving to a new stage.
              </EmptyState>
            )}
          </Panel>

          <Panel>
            <PanelHeader title="Upcoming deadlines" description="Comment periods stated in official notices" />
            {d.deadlines.length ? (
              <ul className="divide-y divide-line">
                {d.deadlines.map((i) => (
                  <li key={i.id} className="px-4 py-2.5">
                    <div className="mb-1 flex flex-wrap gap-1.5"><DeadlineChip date={i.deadline_at} />{i.priority && i.priority !== "low" ? <PriorityBadge priority={i.priority} /> : null}</div>
                    <Link href={`/app/developments/${i.id}`} className="line-clamp-2 text-[13px] text-fg hover:text-signal-blue">{i.title}</Link>
                  </li>
                ))}
              </ul>
            ) : <EmptyState title="No open deadlines found" />}
          </Panel>

          <Panel>
            <PanelHeader title="Coming into force" description="Dates stated in the source" />
            {d.effective.length ? (
              <ul className="divide-y divide-line">
                {d.effective.map((i) => (
                  <li key={i.id} className="px-4 py-2.5">
                    <div className="mb-1 flex items-center gap-1.5"><Badge tone="green">{fmtDate(i.effective_at)}</Badge><TypeBadge type={i.type} /></div>
                    <Link href={`/app/developments/${i.id}`} className="line-clamp-2 text-[13px] text-fg hover:text-signal-blue">{i.title}</Link>
                  </li>
                ))}
              </ul>
            ) : <EmptyState title="No relevant in-force dates upcoming" />}
          </Panel>

          <Panel>
            <PanelHeader title="Your watchlist" actions={<MoreLink href="/app/saved">Manage</MoreLink>} />
            {d.tracked.length ? (
              <ul className="divide-y divide-line">
                {d.tracked.map((t) => (
                  <li key={t.id as string} className="px-4 py-2.5">
                    <Link href={`/app/developments/${t.id}`} className="line-clamp-2 text-[13px] text-fg hover:text-signal-blue">{t.title as string}</Link>
                    <div className="mt-1 text-xs text-muted">{(t.last_change as string) ?? (t.status_label as string) ?? "No changes recorded"} · {relTime(t.last_changed_at as Date)}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="You aren't tracking anything yet">
                Open any bill or regulation and choose “Track changes” to be alerted when it moves.
              </EmptyState>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
