import Link from "next/link";
import { requireOrg, hasRole } from "@/lib/auth/session";
import { withUser } from "@/lib/db";
import { getFeed, type FeedItem } from "@/lib/queries";
import { FeedList, JurisdictionBadge } from "@/components/app/intel";
import { AddWatchForm, RemoveButton } from "@/components/app/watch-forms";
import { Badge, EmptyState, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { entitlements } from "@/lib/plans";
import { qs, relTime, topicLabel } from "@/lib/format";

export const metadata = { title: "Saved & watchlist" };

export default async function SavedPage() {
  const ctx = await requireOrg();
  const ent = entitlements(ctx.org.plan);
  const { saved, tracked, searches } = await withUser(ctx.user.userId, async (tx) => ({
    saved: await tx<{ development_id: string }[]>`select development_id from public.saved_developments where organization_id = ${ctx.org.id} and user_id = ${ctx.user.userId} order by created_at desc limit 100`,
    tracked: await tx`select t.id, t.kind, t.value, t.created_at, d.id as dev_id, d.title, d.status_label, d.jurisdiction_code, d.last_changed_at
      from public.tracked_items t left join public.developments d on d.id = t.development_id
      where t.organization_id = ${ctx.org.id} order by t.kind, t.created_at desc`,
    searches: await tx`select id, name, query, alerts_enabled, created_at from public.saved_searches where organization_id = ${ctx.org.id} and user_id = ${ctx.user.userId} order by created_at desc`,
  }));
  const savedItems: FeedItem[] = saved.length
    ? (await getFeed(ctx.user.userId, ctx.org.id, { ids: saved.map((s) => s.development_id), sort: "recent" }, 1, 100)).items
    : [];
  const canEdit = hasRole(ctx, "analyst");
  const devs = tracked.filter((t) => t.kind === "development");
  const values = tracked.filter((t) => t.kind !== "development");

  return (
    <>
      <PageHeader title="Saved & watchlist" description="Your saved items are private to you. The watchlist is shared with your organization and drives change alerts." />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Panel>
            <PanelHeader title="Organization watchlist" description={`${tracked.length} of ${ent.maxTrackedItems} tracked items on the ${ent.label} plan`} />
            {devs.length ? (
              <ul className="divide-y divide-line">
                {devs.map((t) => (
                  <li key={t.id as string} className="flex items-start gap-3 px-4 py-2.5">
                    <JurisdictionBadge code={t.jurisdiction_code as string} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/app/developments/${t.dev_id}`} className="text-sm text-fg hover:text-signal-blue">{t.title as string}</Link>
                      <div className="text-xs text-muted">{t.status_label as string} · last change {relTime(t.last_changed_at as Date)}</div>
                    </div>
                    {canEdit ? <RemoveButton id={t.id as string} kind="tracked" label="Stop tracking" /> : null}
                  </li>
                ))}
              </ul>
            ) : <EmptyState title="No tracked bills or regulations">Open an item and choose “Track changes”.</EmptyState>}
          </Panel>
          <Panel>
            <PanelHeader title="Saved items" description="Bookmarked by you" />
            <FeedList items={savedItems} empty={<EmptyState title="Nothing saved yet">Use the bookmark icon on any item.</EmptyState>} />
          </Panel>
        </div>
        <div className="space-y-6">
          <Panel>
            <PanelHeader title="Tracked topics & keywords" description="New matching items raise alerts for your team" />
            <div className="space-y-3 px-4 py-3">
              {values.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {values.map((t) => (
                    <li key={t.id as string} className="flex items-center gap-0.5 rounded border border-line bg-ink-900 pl-2 text-xs text-fg-2">
                      <span className="text-faint">{t.kind === "topic" ? "topic:" : "keyword:"}</span>{t.kind === "topic" ? topicLabel(t.value as string) : t.value as string}
                      {canEdit ? <RemoveButton id={t.id as string} kind="tracked" label="Remove" /> : <span className="w-2" />}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-xs text-muted">None yet.</p>}
              {canEdit ? <AddWatchForm /> : <p className="text-xs text-faint">Viewers cannot change the watchlist.</p>}
            </div>
          </Panel>
          <Panel>
            <PanelHeader title="Saved searches" description={`${searches.length} of ${ent.maxSavedSearches}`} />
            {searches.length ? (
              <ul className="divide-y divide-line">
                {searches.map((s) => (
                  <li key={s.id as string} className="flex items-center gap-2 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <Link href={`/app/search${qs(s.query as Record<string, string>)}`} className="text-sm text-fg hover:text-signal-blue">{s.name as string}</Link>
                      <div className="truncate text-[11px] text-faint">{Object.entries(s.query as Record<string, string>).map(([k, v]) => `${k}: ${v}`).join(" · ")}</div>
                    </div>
                    {s.alerts_enabled ? <Badge tone="blue">Alerts on</Badge> : null}
                    <RemoveButton id={s.id as string} kind="search" label="Delete saved search" />
                  </li>
                ))}
              </ul>
            ) : <EmptyState title="No saved searches">Run a search and choose “Save search”.</EmptyState>}
          </Panel>
        </div>
      </div>
    </>
  );
}
