import Link from "next/link";
import { hasRole, requireOrg } from "@/lib/auth/session";
import { withUser } from "@/lib/db";
import { entitlements } from "@/lib/plans";
import { NewReportForm } from "@/components/app/report-forms";
import { EmptyState, Notice, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { fmtDate, fmtDateTime } from "@/lib/format";

export const metadata = { title: "Reports" };

const iso = (d: Date) => d.toISOString().slice(0, 10);

export default async function ReportsPage() {
  const ctx = await requireOrg();
  const ent = entitlements(ctx.org.plan);
  const reports = await withUser(ctx.user.userId, (tx) => tx`
    select r.id, r.title, r.params, r.created_at, (r.content->'counts'->>'total')::int as total, p.email
    from public.reports r left join public.profiles p on p.id = r.created_by
    where r.organization_id = ${ctx.org.id} order by r.created_at desc limit 100`);
  const now = new Date();
  return (
    <>
      <PageHeader title="Reports" description="Point-in-time briefings for leadership, boards or clients. Each report is a frozen snapshot with links to official sources." />
      <div className="grid gap-6 xl:grid-cols-[1fr_400px]">
        <Panel>
          <PanelHeader title="Your organization's reports" />
          {reports.length ? (
            <ul className="divide-y divide-line">
              {reports.map((r) => (
                <li key={r.id as string} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/app/reports/${r.id}`} className="text-sm font-medium text-fg hover:text-signal-blue">{r.title as string}</Link>
                    <div className="text-xs text-muted">
                      {fmtDate((r.params as { from: string }).from)} – {fmtDate((r.params as { to: string }).to)} · {r.total as number} items · {fmtDateTime(r.created_at as Date)} by {(r.email as string) ?? "—"}
                    </div>
                  </div>
                  <a href={`/app/reports/${r.id}/pdf`} className="text-xs text-signal-blue hover:underline">PDF</a>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No reports yet">Generate one from the panel on the right.</EmptyState>}
        </Panel>
        <Panel>
          <PanelHeader title="New report" />
          <div className="px-4 py-4">
            {!ent.reports ? (
              <Notice tone="amber">Reports are not included in the {ent.label} plan.</Notice>
            ) : !hasRole(ctx, "analyst") ? (
              <Notice tone="blue">Viewers can read reports but cannot create them.</Notice>
            ) : (
              <NewReportForm defaultFrom={iso(new Date(now.getTime() - 30 * 86400_000))} defaultTo={iso(now)} aiAvailable={ent.aiAnalysis} />
            )}
          </div>
        </Panel>
      </div>
    </>
  );
}
