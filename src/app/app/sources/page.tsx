import { ExternalLink } from "lucide-react";
import { requireOrg } from "@/lib/auth/session";
import { getRecentRuns, getSources } from "@/lib/queries";
import { Badge, type BadgeTone, Notice, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { fmtDateTime, jurisdictionLabel, relTime, sourceLabel } from "@/lib/format";

export const metadata = { title: "Sources & coverage" };

const STATUS: Record<string, { tone: BadgeTone; label: string }> = {
  operational: { tone: "green", label: "Operational" },
  degraded: { tone: "amber", label: "Degraded" },
  failing: { tone: "red", label: "Failing" },
  not_connected: { tone: "muted", label: "Not yet run" },
  planned: { tone: "muted", label: "Planned — not connected" },
};

export default async function SourcesPage() {
  const ctx = await requireOrg();
  const [sources, runs] = await Promise.all([getSources(ctx.user.userId), getRecentRuns(ctx.user.userId, 25)]);
  return (
    <>
      <PageHeader
        title="Sources & coverage"
        description="Every development in Northline comes from one of these official sources. Connection status is updated on each monitoring run."
      />
      <div className="mb-4">
        <Notice tone="blue" title="Current coverage">
          Connected: {sources.filter((s) => s.connection_status !== "planned").map((s) => s.name).join(" · ") || "none yet"}.
          {sources.some((s) => s.connection_status === "planned") ? (
            <> Planned and not connected: {sources.filter((s) => s.connection_status === "planned").map((s) => s.name).join(" · ")}. Northline does not claim coverage of planned sources.</>
          ) : null}
          {" "}Gazette officielle du Québec entries come from the official issue index, with each instrument&apos;s text extracted from its official PDF (the PDFs permit text extraction; the official PDF remains the authoritative version). Partie 1 is excluded by the site&apos;s robots.txt.
        </Notice>
      </div>
      <Panel className="mb-6 overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-sm">
          <thead className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            <tr><th className="px-4 py-2 font-medium">Source</th><th className="px-2 py-2 font-medium">Jurisdiction</th><th className="px-2 py-2 font-medium">Status</th><th className="px-2 py-2 font-medium">Records</th><th className="px-2 py-2 font-medium">Last success</th><th className="px-4 py-2 font-medium">Refresh</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {sources.map((s) => {
              const st = STATUS[s.connection_status] ?? STATUS.not_connected;
              return (
                <tr key={s.id} className="align-top">
                  <td className="px-4 py-2.5">
                    <a href={s.homepage_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-fg hover:text-signal-blue">{s.name}<ExternalLink className="h-3 w-3 text-faint" /></a>
                    <div className="text-xs text-muted">{s.publisher} · {s.kind.toUpperCase()}</div>
                    {s.description ? <div className="mt-0.5 max-w-[420px] text-xs text-faint">{s.description}</div> : null}
                    {s.last_error && s.connection_status !== "operational" ? <div className="mt-1 max-w-[420px] text-xs text-signal-red">{s.last_error}</div> : null}
                  </td>
                  <td className="px-2 py-2.5 text-xs text-fg-2">{jurisdictionLabel(s.jurisdiction_code)}</td>
                  <td className="px-2 py-2.5"><Badge tone={st.tone}>{st.label}</Badge></td>
                  <td className="tabular px-2 py-2.5 text-xs text-fg-2">{s.connection_status === "planned" ? "—" : s.record_count.toLocaleString("en-CA")}</td>
                  <td className="px-2 py-2.5 text-xs text-fg-2" title={fmtDateTime(s.last_success_at)}>{s.connection_status === "planned" ? "—" : relTime(s.last_success_at)}</td>
                  <td className="px-4 py-2.5 text-xs text-muted">{s.connection_status === "planned" ? "—" : `every ${s.refresh_minutes >= 60 ? `${Math.round(s.refresh_minutes / 60)}h` : `${s.refresh_minutes}m`}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
      <Panel className="overflow-x-auto">
        <PanelHeader title="Recent monitoring runs" />
        <table className="w-full min-w-[760px] text-left text-xs">
          <thead className="text-muted"><tr><th className="px-4 py-2 font-normal">Started</th><th className="px-2 font-normal">Source</th><th className="px-2 font-normal">Result</th><th className="px-2 font-normal">Fetched</th><th className="px-2 font-normal">New</th><th className="px-2 font-normal">Updated</th><th className="px-2 font-normal">Unchanged</th><th className="px-2 font-normal">Errors</th><th className="px-4 font-normal">Duration</th></tr></thead>
          <tbody className="divide-y divide-line text-fg-2">
            {runs.map((r) => (
              <tr key={r.id as string}>
                <td className="px-4 py-1.5" title={fmtDateTime(r.started_at as Date)}>{relTime(r.started_at as Date)}</td>
                <td className="px-2">{sourceLabel(r.source_id as string)}</td>
                <td className="px-2"><Badge tone={r.status === "success" ? "green" : r.status === "partial" ? "amber" : r.status === "running" ? "blue" : "red"}>{r.status as string}</Badge></td>
                <td className="tabular px-2">{r.fetched as number}</td>
                <td className="tabular px-2">{r.created as number}</td>
                <td className="tabular px-2">{r.updated as number}</td>
                <td className="tabular px-2">{r.unchanged as number}</td>
                <td className="tabular px-2">{r.error_count as number}</td>
                <td className="tabular px-4">{r.duration_ms ? `${(Number(r.duration_ms) / 1000).toFixed(1)}s` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
