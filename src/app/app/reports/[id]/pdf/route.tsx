import { Document, Link, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { requireOrg } from "@/lib/auth/session";
import { withUser } from "@/lib/db";
import type { ReportContent } from "@/lib/reports";
import { billStatusLabel, fmtDate, fmtDateTime, industryName, jurisdictionLabel, typeLabel } from "@/lib/format";

export const runtime = "nodejs";

const s = StyleSheet.create({
  page: { padding: 40, fontSize: 9.5, fontFamily: "Helvetica", color: "#111827", lineHeight: 1.4 },
  eyebrow: { fontSize: 8, color: "#6b7280", textTransform: "uppercase", letterSpacing: 1 },
  h1: { fontSize: 18, fontFamily: "Helvetica-Bold", marginTop: 4 },
  meta: { fontSize: 8.5, color: "#4b5563", marginTop: 6 },
  rule: { borderBottomWidth: 1, borderBottomColor: "#e5e7eb", marginVertical: 12 },
  item: { marginBottom: 12 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginBottom: 2 },
  tag: { fontSize: 7, paddingHorizontal: 3, paddingVertical: 1, borderWidth: 0.5, borderColor: "#9ca3af", borderRadius: 2, color: "#374151" },
  title: { fontSize: 11, fontFamily: "Helvetica-Bold" },
  small: { fontSize: 8, color: "#4b5563" },
  label: { fontSize: 7, fontFamily: "Helvetica-Bold", textTransform: "uppercase" },
  ai: { marginTop: 4, padding: 6, backgroundColor: "#f5f3ff", borderLeftWidth: 2, borderLeftColor: "#7c3aed" },
  footer: { position: "absolute", bottom: 20, left: 40, right: 40, fontSize: 7, color: "#9ca3af", flexDirection: "row", justifyContent: "space-between" },
});
const PRIORITY_COLOR: Record<string, string> = { critical: "#b91c1c", high: "#b45309", medium: "#1d4ed8", low: "#6b7280" };

function ReportPdf({ title, c, p }: { title: string; c: ReportContent; p: { from: string; to: string; minPriority: string; scope: string } }) {
  return (
    <Document title={title} author="Northline Policy Intelligence">
      <Page size="LETTER" style={s.page} wrap>
        <Text style={s.eyebrow}>{c.organization} · Policy intelligence report</Text>
        <Text style={s.h1}>{title}</Text>
        <Text style={s.meta}>
          Period {fmtDate(p.from)} – {fmtDate(p.to)} · {p.minPriority === "low" ? "all priorities" : `${p.minPriority} priority and above`} · {p.scope === "watchlist" ? "watchlist only" : "all relevant developments"} · generated {fmtDateTime(c.generated_at)}
        </Text>
        <Text style={s.meta}>Industries: {c.profile.industries.map(industryName).join(", ") || "—"} · {c.counts.total} items</Text>
        <View style={s.rule} />
        {c.items.map((i, n) => (
          <View key={i.id} style={s.item} wrap={false}>
            <View style={s.tags}>
              <Text style={[s.tag, { color: PRIORITY_COLOR[i.priority ?? "low"], borderColor: PRIORITY_COLOR[i.priority ?? "low"] }]}>{(i.priority ?? "unscored").toUpperCase()}</Text>
              <Text style={s.tag}>{jurisdictionLabel(i.jurisdiction_code)}</Text>
              <Text style={s.tag}>{typeLabel(i.type)}</Text>
              {i.type === "bill" ? <Text style={s.tag}>{billStatusLabel(i.status)}</Text> : null}
              {i.deadline_at ? <Text style={s.tag}>Deadline {fmtDate(i.deadline_at)}</Text> : null}
              {i.effective_at ? <Text style={s.tag}>Effective {fmtDate(i.effective_at)}</Text> : null}
            </View>
            <Text style={s.title}>{n + 1}. {i.title}</Text>
            <Text style={s.small}>
              {fmtDate(i.activity_at)} · <Link src={i.source_url}>Official source</Link>{i.why.length ? ` · Why it matters to you: ${i.why.join("; ")}` : ""}
            </Text>
            {i.official_summary ? (
              <Text style={{ marginTop: 3 }}><Text style={[s.label, { color: "#047857" }]}>Official summary  </Text>{i.official_summary.slice(0, 900)}</Text>
            ) : null}
            {i.analysis ? (
              <View style={s.ai}>
                <Text style={[s.label, { color: "#6d28d9" }]}>AI analysis — verify against the source (citations verified {i.analysis.citations})</Text>
                <Text>{i.analysis.executive_summary}</Text>
                {i.analysis.implications.map((x, k) => (
                  <Text key={k} style={s.small}>• {x.kind === "potential_implication" ? "Potential implication" : "Analysis"} ({x.category.replace(/_/g, " ")}): {x.analysis}</Text>
                ))}
              </View>
            ) : null}
          </View>
        ))}
        {!c.items.length ? <Text>No developments matched these criteria in this period.</Text> : null}
        {c.truncated ? <Text style={s.small}>Limited to the 150 highest-scoring items.</Text> : null}
        <View style={s.rule} />
        <Text style={s.small}>
          Prepared with Northline Policy Intelligence from official Government of Canada and Government of Québec publications. AI analysis is machine-generated, may be incomplete, and is not legal advice.
        </Text>
        <View style={s.footer} fixed>
          <Text>{c.organization} · {title}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireOrg();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const [r] = await withUser(ctx.user.userId, (tx) => tx`select * from public.reports where id = ${id} and organization_id = ${ctx.org.id}`);
  if (!r) return new Response("Not found", { status: 404 });
  const buf = await renderToBuffer(<ReportPdf title={r.title as string} c={r.content as ReportContent} p={r.params as never} />);
  const filename = `${(r.title as string).replace(/[^\w\- ]+/g, "").replace(/\s+/g, "-").slice(0, 60) || "report"}-${fmtDate(r.created_at as Date, { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/\W/g, "")}.pdf`;
  return new Response(new Uint8Array(buf), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "private, no-store" },
  });
}
