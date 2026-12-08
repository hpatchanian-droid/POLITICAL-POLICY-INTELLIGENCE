/**
 * Usage: npm run ingest [-- <sourceId> ...]   (default: all enabled sources with connectors)
 *        npm run ingest -- --reclassify        (re-apply taxonomy + scoring to stored records)
 *        npm run ingest -- <id> --refresh      (re-fetch detail pages rather than reusing stored copies)
 * Runs connectors, then recomputes relevance for changed developments and queues AI analysis.
 */
import "dotenv/config";
import { runSource } from "../src/lib/ingestion/pipeline";
import { connectorIds } from "../src/lib/ingestion/registry";
import { recomputeRelevance } from "../src/lib/relevance";
import { enqueueAnalysisForChanged } from "../src/lib/ai/queue";
import { adminDb, closeDb } from "../src/lib/db";
import { reclassifyAll } from "../src/lib/ingestion/reclassify";

async function main() {
  if (process.argv.includes("--reclassify")) {
    console.log(`Reclassified ${await reclassifyAll()} developments`);
    console.log(`Relevance rows updated: ${await recomputeRelevance()}`);
    return;
  }
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const enabled = (await adminDb()`select id from public.sources where enabled`).map((r) => r.id as string);
  const ids = args.length ? args : connectorIds().filter((id) => enabled.includes(id));
  const changed: string[] = [];
  for (const id of ids) {
    console.log(`\n▶ ${id}`);
    const r = await runSource(id, { trigger: "manual", refresh: process.argv.includes("--refresh"), log: (m) => console.log(`  ${m}`) });
    console.log(`  ${r.status.toUpperCase()} fetched=${r.fetched} created=${r.created} updated=${r.updated} unchanged=${r.unchanged} errors=${r.errors.length} (${(r.durationMs / 1000).toFixed(1)}s)`);
    changed.push(...r.changedIds);
  }
  if (changed.length) {
    const n = await recomputeRelevance({ developmentIds: changed });
    console.log(`\nRelevance rows updated: ${n}`);
    const q = await enqueueAnalysisForChanged(changed);
    console.log(`AI analysis jobs queued: ${q}`);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => closeDb());
