import { NextResponse } from "next/server";
import { cronUnauthorized } from "@/lib/cron";
import { runNotificationCycle } from "@/lib/notify";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = cronUnauthorized(req);
  if (denied) return denied;
  return NextResponse.json({ ok: true, ...(await runNotificationCycle()) });
}
