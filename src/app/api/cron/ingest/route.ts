import { NextResponse } from "next/server";
import { cronUnauthorized } from "@/lib/cron";
import { adminDb } from "@/lib/db";
import { runSource } from "@/lib/ingestion/pipeline";
import { connectorIds } from "@/lib/ingestion/registry";
import { recomputeRelevance } from "@/lib/relevance";
import { enqueueAnalysisForChanged } from "@/lib/ai/queue";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** Runs every source whose refresh interval has elapsed, within a time budget. */
export async function GET(req: Request) {
  const denied = cronUnauthorized(req);
  if (denied) return denied;
  const started = Date.now();
  const budgetMs = 240_000;
  const due = await adminDb()<{ id: string }[]>`
    select id from public.sources
    where enabled and connection_status <> 'planned'
      and (last_run_at is null or last_run_at < now() - make_interval(mins => refresh_minutes))
    order by last_run_at asc nulls first`;
  const available = new Set(connectorIds());
  const results = [];
  const changed: string[] = [];
  for (const { id } of due) {
    if (!available.has(id)) continue;
    if (Date.now() - started > budgetMs) { results.push({ source: id, skipped: "time budget" }); continue; }
    const r = await runSource(id, { trigger: "cron" });
    changed.push(...r.changedIds);
    results.push({ source: id, status: r.status, fetched: r.fetched, created: r.created, updated: r.updated, errors: r.errors.length });
  }
  let relevance = 0, queued = 0;
  if (changed.length) {
    relevance = await recomputeRelevance({ developmentIds: changed });
    queued = await enqueueAnalysisForChanged(changed);
  }
  return NextResponse.json({ ok: true, results, relevance, analysisQueued: queued, ms: Date.now() - started });
}
