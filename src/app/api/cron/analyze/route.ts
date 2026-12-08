import { NextResponse } from "next/server";
import { cronUnauthorized } from "@/lib/cron";
import { processAnalysisJobs } from "@/lib/ai/queue";
import { getProvider } from "@/lib/ai/provider";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = cronUnauthorized(req);
  if (denied) return denied;
  if (!getProvider()) return NextResponse.json({ ok: true, skipped: "AI provider not configured" });
  const r = await processAnalysisJobs(4);
  return NextResponse.json({ ok: true, ...r });
}
