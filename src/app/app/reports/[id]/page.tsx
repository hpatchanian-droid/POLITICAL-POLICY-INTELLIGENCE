import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOrg } from "@/lib/auth/session";
import { withUser } from "@/lib/db";
import type { ReportContent } from "@/lib/reports";
import { DeleteReportButton, PrintButton } from "@/components/app/report-forms";
import { JurisdictionBadge, PriorityBadge, TypeBadge } from "@/components/app/intel";
import { Badge, ButtonLink, Panel } from "@/components/ui/primitives";
import { billStatusLabel, fmtDate, fmtDateTime, industryName, topicLabel } from "@/lib/format";

export const metadata = { title: "Report" };

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireOrg();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [r] = await withUser(ctx.user.userId, (tx) => tx`select * from public.reports where id = ${id} and organization_id = ${ctx.org.id}`);
  if (!r) notFound();
  const c = r.content as ReportContent;
  const p = r.params as { from: string; to: string; minPriority: string; scope: string };
  return (
    <div className="mx-auto max-w-4xl">
      <div className="no-print mb-4 flex items-center justify-between">
        <Link href="/app/reports" className="text-xs text-muted hover:text-fg">← All reports</Link>
        <div className="flex gap-2"><PrintButton /><ButtonLink size="sm" variant="primary" href={`/app/reports/${id}/pdf`}>Download PDF</ButtonLink><DeleteReportButton id={id} /></div>
      </div>
      <Panel className="px-8 py-8">
        <div className="mb-6 border-b border-line pb-5">
          <div className="text-xs uppercase tracking-[0.08em] text-muted">{c.organization} · Policy intelligence report</div>
          <h1 className="mt-1 text-2xl font-semibold">{r.title as string}</h1>
          <p className="mt-2 text-sm text-muted">
            Period {fmtDate(p.from)} – {fmtDate(p.to)} · {p.minPriority === "low" ? "all priorities" : `${p.minPriority} priority and above`} · {p.scope === "watchlist" ? "watchlist only" : "all relevant developments"} · generated {fmtDateTime(c.generated_at)}
          </p>
          <p className="mt-2 text-xs text-faint">
            Profile: {c.profile.industries.map(industryName).join(", ") || "—"}{c.profile.topics.length ? ` · topics: ${c.profile.topics.map(topicLabel).join(", ")}` : ""}
          </p>
          <div className="mt-3 flex gap-2 text-xs">
            {(["critical", "high", "medium", "low"] as const).filter((k) => c.counts[k]).map((k) => <Badge key={k} tone="neutral">{c.counts[k]} {k}</Badge>)}
            <Badge tone="neutral">{c.counts.total} total</Badge>
          </div>
        </div>
        {c.items.length ? (
          <ol className="space-y-6">
            {c.items.map((i, n) => (
              <li key={i.id} className="break-inside-avoid">
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  <span className="tabular text-xs text-faint">{n + 1}.</span>
                  <PriorityBadge priority={i.priority} /><JurisdictionBadge code={i.jurisdiction_code} /><TypeBadge type={i.type} />
                  {i.type === "bill" ? <Badge tone="neutral">{billStatusLabel(i.status)}</Badge> : null}
                  {i.deadline_at ? <Badge tone="amber">Deadline {fmtDate(i.deadline_at)}</Badge> : null}
                  {i.effective_at ? <Badge tone="green">Effective {fmtDate(i.effective_at)}</Badge> : null}
                </div>
                <h2 className="text-[15px] font-semibold leading-snug">{i.title}</h2>
                <div className="mt-0.5 text-xs text-muted">{fmtDate(i.activity_at)} · <a href={i.source_url} className="text-signal-blue">official source</a>{i.why.length ? ` · why it matters to you: ${i.why.join("; ")}` : ""}</div>
                {i.official_summary ? <p className="mt-2 line-clamp-6 text-sm text-fg-2"><span className="text-xs font-medium uppercase text-signal-green">Official summary · </span>{i.official_summary}</p> : null}
                {i.analysis ? (
                  <div className="mt-2 rounded border border-signal-violet/30 bg-signal-violet/5 px-3 py-2 text-sm text-fg-2">
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-signal-violet">AI analysis — verify against the source · citations verified {i.analysis.citations}</div>
                    <p>{i.analysis.executive_summary}</p>
                    {i.analysis.implications.length ? (
                      <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs">
                        {i.analysis.implications.map((x, k) => <li key={k}><span className="text-fg">{x.kind === "potential_implication" ? "Potential implication" : "Analysis"} ({x.category.replace(/_/g, " ")}):</span> {x.analysis}</li>)}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        ) : <p className="text-sm text-muted">No developments matched these criteria in this period.</p>}
        {c.truncated ? <p className="mt-6 text-xs text-signal-amber">This report was limited to the 150 highest-scoring items.</p> : null}
        <p className="mt-8 border-t border-line pt-4 text-[11px] text-faint">
          Prepared with Northline Policy Intelligence from official Government of Canada and Government of Québec publications. Official summaries are reproduced from the source.
          AI analysis is machine-generated, may be incomplete, and is not legal advice.
        </p>
      </Panel>
    </div>
  );
}
