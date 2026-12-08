import Link from "next/link";
import { requireOrg } from "@/lib/auth/session";
import { withUser } from "@/lib/db";
import { MarkAllRead } from "@/components/app/watch-forms";
import { PriorityBadge } from "@/components/app/intel";
import { Badge, EmptyState, PageHeader, Panel } from "@/components/ui/primitives";
import { fmtDateTime, qs, relTime } from "@/lib/format";
import type { Priority } from "@/lib/queries";
import type { SearchParams } from "@/components/app/filters";

export const metadata = { title: "Alerts" };

const KIND_LABEL: Record<string, string> = {
  new_bill: "New bill", bill_status: "Bill status", new_regulation: "Regulation", announcement: "Announcement",
  consultation: "Consultation", deadline: "Deadline", tracked_change: "Watchlist change", saved_search: "Saved search", system: "System",
};

export default async function AlertsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireOrg();
  const sp = await searchParams;
  const unreadOnly = sp.unread === "1";
  const { items, prefs } = await withUser(ctx.user.userId, async (tx) => ({
    items: await tx`select n.id, n.kind, n.priority, n.title, n.body, n.created_at, n.read_at, n.emailed_at, n.development_id
      from public.notifications n where n.user_id = ${ctx.user.userId} and n.organization_id = ${ctx.org.id}
      ${unreadOnly ? tx`and n.read_at is null` : tx``}
      order by n.created_at desc limit 200`,
    prefs: (await tx`select frequency, email_enabled, min_priority from public.notification_preferences where user_id = ${ctx.user.userId} and organization_id = ${ctx.org.id}`)[0],
  }));
  const unread = items.filter((i) => !i.read_at).length;
  return (
    <>
      <PageHeader
        title="Alerts"
        description={prefs ? `Email: ${prefs.email_enabled ? `${prefs.frequency} digest, ${prefs.min_priority} priority and above` : "off"}. Alerts are generated when monitoring detects new or changed developments that match your profile or watchlist.` : undefined}
        actions={<>
          <Link href={`/app/alerts${qs({ unread: unreadOnly ? undefined : "1" })}`} className="text-xs text-muted hover:text-fg">{unreadOnly ? "Show all" : "Unread only"}</Link>
          <MarkAllRead disabled={!unread} />
          <Link href="/app/settings#notifications" className="text-xs text-signal-blue hover:underline">Preferences</Link>
        </>}
      />
      <Panel>
        {items.length ? (
          <ul className="divide-y divide-line">
            {items.map((n) => (
              <li key={n.id as string} className={`flex gap-3 px-4 py-3 ${n.read_at ? "opacity-70" : ""}`}>
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : "bg-signal-blue"}`} aria-label={n.read_at ? "Read" : "Unread"} />
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <PriorityBadge priority={n.priority as Priority} />
                    <Badge tone="neutral">{KIND_LABEL[n.kind as string] ?? n.kind}</Badge>
                    {n.emailed_at ? <span className="text-[11px] text-faint">emailed</span> : null}
                  </div>
                  {n.development_id ? (
                    <Link href={`/app/developments/${n.development_id}`} className="text-sm text-fg hover:text-signal-blue">{n.title as string}</Link>
                  ) : <span className="text-sm text-fg">{n.title as string}</span>}
                  {n.body ? <p className="mt-0.5 text-xs text-fg-2">{n.body as string}</p> : null}
                </div>
                <span className="shrink-0 text-xs text-faint" title={fmtDateTime(n.created_at as Date)}>{relTime(n.created_at as Date)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={unreadOnly ? "No unread alerts" : "No alerts yet"}>
            Alerts appear after the next monitoring run detects new or changed developments matching your profile, watchlist or saved searches.
          </EmptyState>
        )}
      </Panel>
    </>
  );
}
