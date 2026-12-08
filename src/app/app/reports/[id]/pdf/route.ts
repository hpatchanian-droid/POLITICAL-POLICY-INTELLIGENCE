import { requireOrg } from "@/lib/auth/session";
import { withUser } from "@/lib/db";
import type { ReportContent } from "@/lib/reports";
import { renderReportPdf } from "@/lib/report-pdf";
import { fmtDate } from "@/lib/format";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireOrg();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const [r] = await withUser(ctx.user.userId, (tx) => tx`select * from public.reports where id = ${id} and organization_id = ${ctx.org.id}`);
  if (!r) return new Response("Not found", { status: 404 });
  const buf = await renderReportPdf(r.title as string, r.content as ReportContent, r.params as never);
  const filename = `${(r.title as string).replace(/[^\w\- ]+/g, "").replace(/\s+/g, "-").slice(0, 60) || "report"}-${fmtDate(r.created_at as Date, { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/\W/g, "")}.pdf`;
  return new Response(new Uint8Array(buf), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "private, no-store" },
  });
}
