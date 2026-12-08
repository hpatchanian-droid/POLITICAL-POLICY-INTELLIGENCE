import Link from "next/link";
import { requireOrg } from "@/lib/auth/session";
import { getLegislation } from "@/lib/queries";
import { BillStatusBadge, JurisdictionBadge, PriorityBadge } from "@/components/app/intel";
import { FilterBar, Pagination, filterParams, readFilters, type SearchParams } from "@/components/app/filters";
import { Badge, EmptyState, PageHeader, Panel } from "@/components/ui/primitives";
import { BILL_STATUSES, type BillStatus } from "@/lib/legislation/status";
import { fmtDate, qs } from "@/lib/format";

export const metadata = { title: "Legislation tracker" };

const ORDER: BillStatus[] = ["introduced", "in_committee", "under_consideration", "passed_one_chamber", "passed", "royal_assent", "in_force", "died_on_order_paper", "defeated", "not_proceeded", "outside_order_of_precedence", "pro_forma"];

export default async function LegislationPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireOrg();
  const sp = await searchParams;
  const f = readFilters(sp);
  const tracked = sp.tracked === "1";
  const government = sp.government === "1";
  const data = await getLegislation(ctx.user.userId, ctx.org.id, { ...f, tracked, government }, f.page);
  const counts = Object.fromEntries(data.statusCounts.map((r) => [r.status as string, r.n as number]));
  const base = { ...filterParams(f), tracked: tracked ? "1" : undefined, government: government ? "1" : undefined };

  return (
    <>
      <PageHeader
        title="Legislation tracker"
        description="Bills before Parliament and Quebec's National Assembly. Status is normalized from the official stage wording; a bill is never shown as in force unless the source says so."
      />
      <div className="mb-4 flex flex-wrap gap-1.5">
        <Link href={`/app/legislation${qs({ ...base, status: undefined })}`} className={`rounded border px-2 py-1 text-xs ${!f.status ? "border-signal-blue text-fg" : "border-line text-muted hover:text-fg"}`}>All</Link>
        {ORDER.filter((s) => counts[s]).map((s) => (
          <Link key={s} href={`/app/legislation${qs({ ...base, status: s })}`} title={BILL_STATUSES[s].description}
            className={`rounded border px-2 py-1 text-xs ${f.status === s ? "border-signal-blue text-fg" : "border-line text-muted hover:text-fg"}`}>
            {BILL_STATUSES[s].label} <span className="tabular text-faint">{counts[s]}</span>
          </Link>
        ))}
      </div>
      <FilterBar action="/app/legislation" f={f} fields={["q", "jurisdiction", "industry", "topic", "priority", "sort"]} hidden={f.status ? { status: f.status } : undefined} />
      <div className="mb-3 flex gap-4 text-xs">
        <Link href={`/app/legislation${qs({ ...base, tracked: tracked ? undefined : "1" })}`} className={tracked ? "text-signal-blue" : "text-muted hover:text-fg"}>{tracked ? "✓ " : ""}Only my watchlist</Link>
        <Link href={`/app/legislation${qs({ ...base, government: government ? undefined : "1" })}`} className={government ? "text-signal-blue" : "text-muted hover:text-fg"}>{government ? "✓ " : ""}Only government bills</Link>
      </div>
      <Panel className="overflow-x-auto">
        {data.items.length ? (
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Bill</th>
                <th className="px-2 py-2 font-medium">Title</th>
                <th className="px-2 py-2 font-medium">Status</th>
                <th className="px-2 py-2 font-medium">Sponsor</th>
                <th className="px-2 py-2 font-medium">Last activity</th>
                <th className="px-4 py-2 font-medium">Priority</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.items.map((b) => (
                <tr key={b.id as string} className="align-top hover:bg-ink-800/60">
                  <td className="whitespace-nowrap px-4 py-2.5">
                    <div className="flex items-center gap-1.5"><JurisdictionBadge code={b.jurisdiction_code as string} /><span className="font-mono text-xs text-fg">{b.bill_number as string}</span></div>
                    <div className="mt-1 text-[11px] text-faint">{b.parliament ? `${b.parliament}-${b.session}` : ""}{b.is_government_bill ? " · Gov." : ""}</div>
                  </td>
                  <td className="px-2 py-2.5">
                    <Link href={`/app/developments/${b.id}`} className="line-clamp-2 text-fg hover:text-signal-blue">{(b.title as string).replace(/^Bill [^:]+:\s*/, "")}</Link>
                    {b.tracked ? <Badge tone="blue" className="mt-1">Tracking</Badge> : null}
                  </td>
                  <td className="px-2 py-2.5">
                    <BillStatusBadge status={b.status as string} />
                    {b.stage ? <div className="mt-1 max-w-[220px] text-[11px] text-muted">{b.stage as string}</div> : null}
                    {b.statute_reference ? <div className="text-[11px] text-faint">{b.statute_reference as string}</div> : null}
                  </td>
                  <td className="max-w-[180px] px-2 py-2.5 text-xs text-fg-2">{b.sponsor as string}</td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-xs text-muted">{fmtDate(b.source_updated_at as Date)}</td>
                  <td className="px-4 py-2.5"><PriorityBadge priority={b.priority as never} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <EmptyState title="No bills match these filters" />}
        <Pagination base="/app/legislation" params={base} page={f.page} total={data.total} pageSize={40} />
      </Panel>
    </>
  );
}
