/**
 * Reports are immutable snapshots: the content is frozen at generation time so a
 * report sent to a board or client never silently changes. Each item keeps its
 * official source URL and clearly separates official text from AI analysis.
 */
import { z } from "zod";
import type { Tx } from "./db";
import type { Priority } from "./queries";
import type { Reason } from "./scoring";

export const ReportParams = z.object({
  title: z.string().trim().min(1, "Give the report a title.").max(160),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a start date."),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose an end date."),
  minPriority: z.enum(["critical", "high", "medium", "low"]),
  jurisdictions: z.array(z.enum(["CA", "CA-QC"])).min(1, "Choose at least one jurisdiction."),
  scope: z.enum(["all", "watchlist"]),
  includeAnalysis: z.boolean(),
});
export type ReportParamsT = z.infer<typeof ReportParams>;

export interface ReportItem {
  id: string; title: string; type: string; jurisdiction_code: string; status: string | null; status_label: string | null;
  priority: Priority | null; score: number | null; why: string[]; official_summary: string | null; source_url: string; source_id: string;
  activity_at: string | null; deadline_at: string | null; effective_at: string | null;
  analysis: { executive_summary: string; implications: { category: string; kind: string; analysis: string }[]; model: string; generated_at: string; citations: string } | null;
}

export interface ReportContent {
  generated_at: string;
  organization: string;
  profile: { industries: string[]; jurisdictions: string[]; topics: string[] };
  counts: Record<string, number>;
  items: ReportItem[];
  truncated: boolean;
}

const LIMIT = 150;

export async function buildReport(tx: Tx, orgId: string, orgName: string, p: ReportParamsT): Promise<ReportContent> {
  const rank = { critical: 4, high: 3, medium: 2, low: 1 }[p.minPriority];
  const rows = await tx`
    select d.id, d.title, d.type, d.jurisdiction_code, d.status, d.status_label, d.summary, d.source_url, d.source_id,
           coalesce(d.source_updated_at, d.published_at, d.first_seen_at) as activity_at, d.deadline_at, d.effective_at,
           r.priority, r.score, r.reasons,
           a.output as analysis, a.model as analysis_model, a.created_at as analysis_at, a.citations_verified, a.citations_total
    from public.developments d
    join public.relevance_scores r on r.development_id = d.id and r.organization_id = ${orgId}
    left join lateral (select * from public.ai_analyses x where x.development_id = d.id and x.status = 'completed' order by x.version desc limit 1) a on true
    where not d.is_demo
      and d.jurisdiction_code = any(${p.jurisdictions})
      and public.priority_rank(r.priority) >= ${rank}
      and coalesce(d.source_updated_at, d.published_at, d.first_seen_at) >= ${p.from}::date
      and coalesce(d.source_updated_at, d.published_at, d.first_seen_at) < (${p.to}::date + 1)
      ${p.scope === "watchlist" ? tx`and exists (select 1 from public.tracked_items t where t.organization_id = ${orgId} and t.development_id = d.id)` : tx``}
    order by r.score desc, activity_at desc
    limit ${LIMIT + 1}`;
  const [profile] = await tx`select industries, jurisdictions, topics from public.intelligence_profiles where organization_id = ${orgId}`;
  const items: ReportItem[] = rows.slice(0, LIMIT).map((r) => {
    const an = r.analysis as { executive_summary: string; business_implications: { category: string; kind: string; analysis: string }[] } | null;
    return {
      id: r.id, title: r.title, type: r.type, jurisdiction_code: r.jurisdiction_code, status: r.status, status_label: r.status_label,
      priority: r.priority, score: r.score,
      why: ((r.reasons as Reason[]) ?? []).filter((x) => x.points > 0).sort((a, b) => b.points - a.points).slice(0, 3).map((x) => x.label),
      official_summary: r.summary ? String(r.summary).slice(0, 1200) : null,
      source_url: r.source_url, source_id: r.source_id,
      activity_at: r.activity_at ? new Date(r.activity_at).toISOString() : null,
      deadline_at: r.deadline_at ? new Date(r.deadline_at).toISOString() : null,
      effective_at: r.effective_at ? new Date(r.effective_at).toISOString() : null,
      analysis: p.includeAnalysis && an ? {
        executive_summary: an.executive_summary,
        implications: (an.business_implications ?? []).slice(0, 4).map((b) => ({ category: b.category, kind: b.kind, analysis: b.analysis })),
        model: r.analysis_model, generated_at: new Date(r.analysis_at).toISOString(), citations: `${r.citations_verified}/${r.citations_total}`,
      } : null,
    };
  });
  const counts: Record<string, number> = { total: items.length };
  for (const i of items) if (i.priority) counts[i.priority] = (counts[i.priority] ?? 0) + 1;
  return {
    generated_at: new Date().toISOString(), organization: orgName,
    profile: { industries: profile?.industries ?? [], jurisdictions: profile?.jurisdictions ?? [], topics: profile?.topics ?? [] },
    counts, items, truncated: rows.length > LIMIT,
  };
}
