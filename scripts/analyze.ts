/**
 * Process queued AI analysis jobs. Usage: npm run analyze [-- <limit>]
 * Requires ANTHROPIC_API_KEY; without it jobs stay queued and nothing is fabricated.
 */
import "dotenv/config";
import { processAnalysisJobs } from "../src/lib/ai/queue";
import { getProvider } from "../src/lib/ai/provider";
import { closeDb } from "../src/lib/db";

async function main() {
  if (!getProvider()) {
    console.log("AI provider not configured (ANTHROPIC_API_KEY missing). Jobs remain queued.");
    return;
  }
  const limit = Number(process.argv[2]) || 10;
  const r = await processAnalysisJobs(limit);
  console.log(`[analyze] processed=${r.processed} failed=${r.failed}`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => closeDb());
