/**
 * Background job queue (Postgres-backed, SKIP LOCKED). Used for AI analysis so
 * ingestion never blocks on model latency. Reprocessing: a changed source
 * produces a new content hash, hence a new job and a new analysis version.
 */
import { adminDb } from "../db";
import { getProvider } from "./provider";
import { analyzeDevelopment } from "./engine";

const MIN_SIGNIFICANCE = Number(process.env.AI_MIN_SIGNIFICANCE ?? 40);

export async function enqueueAnalysis(developmentId: string, contentHash: string, priority = false) {
  await adminDb()`
    insert into public.jobs (kind, payload, dedupe_key, run_after)
    values ('analyze', ${adminDb().json({ developmentId })}, ${`analyze:${developmentId}:${contentHash}`},
            ${priority ? new Date(0) : new Date()})
    on conflict do nothing`;
}

/** Queues analysis for changed developments that are significant or relevant to some org (high+). */
export async function enqueueAnalysisForChanged(ids: string[]): Promise<number> {
  if (!getProvider() || !ids.length) return 0;
  const sql = adminDb();
  const rows = await sql`
    select d.id, d.content_hash from public.developments d
    where d.id = any(${ids}) and not d.is_demo
      and (coalesce(d.body_text, '') <> '' or coalesce(d.summary, '') <> '')
      and (d.significance >= ${MIN_SIGNIFICANCE}
           or exists (select 1 from public.relevance_scores r where r.development_id = d.id and r.priority in ('critical','high')))
      and not exists (select 1 from public.ai_analyses a where a.development_id = d.id and a.source_content_hash = d.content_hash and a.status = 'completed')`;
  for (const r of rows) await enqueueAnalysis(r.id as string, r.content_hash as string);
  return rows.length;
}

export async function processAnalysisJobs(limit = 5): Promise<{ processed: number; failed: number }> {
  const sql = adminDb();
  let processed = 0, failed = 0;
  for (let i = 0; i < limit; i++) {
    const [job] = await sql`
      update public.jobs set status = 'running', locked_at = now(), attempts = attempts + 1
      where id = (select id from public.jobs where kind = 'analyze' and status = 'queued' and run_after <= now()
                  order by run_after limit 1 for update skip locked)
      returning id, payload, attempts`;
    if (!job) break;
    const devId = (job.payload as { developmentId: string }).developmentId;
    try {
      const r = await analyzeDevelopment(devId);
      if (r.status === "completed" || r.status === "refused" || r.status === "not_found") {
        await sql`update public.jobs set status = 'done', finished_at = now(), last_error = ${r.error ?? null} where id = ${job.id}`;
      } else {
        throw new Error(r.error ?? r.status);
      }
      processed++;
    } catch (e) {
      failed++;
      const attempts = job.attempts as number;
      await sql`update public.jobs set status = ${attempts >= 3 ? "failed" : "queued"}, last_error = ${(e as Error).message.slice(0, 500)},
                run_after = now() + (${attempts * 10} || ' minutes')::interval, locked_at = null where id = ${job.id}`;
    }
  }
  return { processed, failed };
}
