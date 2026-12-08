import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, ExternalLink, HelpCircle, ShieldCheck, Sparkles } from "lucide-react";
import { hasRole, requireOrg } from "@/lib/auth/session";
import { getDevelopment } from "@/lib/queries";
import { getProvider } from "@/lib/ai/provider";
import { hasSourceText } from "@/lib/ai/engine";
import { entitlements } from "@/lib/plans";
import type { Analysis } from "@/lib/ai/schema";
import type { VerifiedCitation } from "@/lib/ai/verify";
import type { Reason } from "@/lib/scoring";
import type { TopicMatch } from "@/lib/classify";
import { BillStatusBadge, DeadlineChip, FeedList, JurisdictionBadge, PriorityBadge, ReasonsList, StatusLine, TypeBadge } from "@/components/app/intel";
import { SaveToggle, TrackToggle } from "@/components/app/toggles";
import { AnalysisButton } from "@/components/app/analysis-button";
import { Badge, EmptyState, Notice, Panel, PanelHeader } from "@/components/ui/primitives";
import { fmtDate, fmtDateTime, industryName, relTime, sourceLabel, topicLabel } from "@/lib/format";
import { BILL_STATUSES, type BillStatus } from "@/lib/legislation/status";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireOrg();
  const d = await getDevelopment(ctx.user.userId, ctx.org.id, (await params).id);
  return { title: d?.item.title.slice(0, 80) ?? "Not found" };
}

type StoredAnalysis = Omit<Analysis, "verified_facts" | "industries_affected" | "business_implications" | "what_happens_next"> & {
  verified_facts: { statement: string; citations: VerifiedCitation[] }[];
  industries_affected: (Analysis["industries_affected"][number] & { citations: VerifiedCitation[] })[];
  business_implications: (Analysis["business_implications"][number] & { citations: VerifiedCitation[] })[];
  what_happens_next: (Analysis["what_happens_next"][number] & { citations: VerifiedCitation[] })[];
  _sources: { id: string; title: string; url: string | null; date: string | null }[];
  _checks: { unsupported_facts: number; injection_patterns_detected: string[] };
};

const CATEGORY_LABEL: Record<string, string> = {
  operating_costs: "Operating costs", taxes: "Taxes", compliance_requirements: "Compliance requirements",
  construction_costs: "Construction costs", supply_chains: "Supply chains", investment_decisions: "Investment decisions",
  market_opportunities: "Market opportunities", government_contracts: "Government contracts", business_risks: "Business risks",
};

function Citations({ cs, sources }: { cs: VerifiedCitation[]; sources: StoredAnalysis["_sources"] }) {
  if (!cs.length) return <span className="ml-1 text-[11px] text-signal-amber">(no citation)</span>;
  return (
    <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
      {cs.map((c, i) => {
        const src = sources.find((s) => s.id === c.source_id);
        return (
          <span key={i} title={`${c.verified ? "Quote found verbatim in" : "Quote NOT found in"} ${src?.title ?? c.source_id}: “${c.quote}”`}
            className={`inline-flex cursor-help items-center gap-0.5 rounded border px-1 font-mono text-[10px] ${c.verified ? "border-signal-green/40 text-signal-green" : "border-signal-amber/50 text-signal-amber"}`}>
            {c.verified ? <CheckCircle2 className="h-2.5 w-2.5" /> : <HelpCircle className="h-2.5 w-2.5" />}{c.source_id}
          </span>
        );
      })}
    </span>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="grid grid-cols-[150px_1fr] gap-3 py-1.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="text-fg">{children}</dd>
    </div>
  );
}

const SectionLabel = ({ tone, icon: Icon, children }: { tone: string; icon: typeof ShieldCheck; children: React.ReactNode }) => (
  <span className={`inline-flex items-center gap-1.5 ${tone}`}><Icon className="h-3.5 w-3.5" />{children}</span>
);

export default async function DevelopmentPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireOrg();
  const data = await getDevelopment(ctx.user.userId, ctx.org.id, (await params).id);
  if (!data) notFound();
  const { item, full, legislation: leg, regulatory: reg, events, references, changes, analysis, related, places, versions } = data;
  const ent = entitlements(ctx.org.plan);
  const aiConfigured = !!getProvider();
  const hasText = hasSourceText({ body_text: full.body_text, summary: item.summary });
  const a = analysis?.status === "completed" ? (analysis.output as StoredAnalysis) : null;
  const analysisStale = analysis && analysis.source_content_hash !== full.content_hash;
  const classification = full.classification as { matches?: TopicMatch[]; industryReasons?: Record<string, string[]> } | null;
  const votes = (leg?.votes ?? []) as { chamber: string; division: number; date: string | null; subject: string; result: string; yeas: number; nays: number; url: string | null }[];
  const implications = a?.business_implications ?? [];

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <div className="min-w-0 space-y-6">
        {/* Header */}
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <PriorityBadge priority={item.priority} />
            <JurisdictionBadge code={item.jurisdiction_code} />
            <TypeBadge type={item.type} />
            <StatusLine item={item} />
            {item.deadline_at ? <DeadlineChip date={item.deadline_at} /> : null}
            {item.is_demo ? <Badge tone="red">DEMO — not a real government record</Badge> : null}
          </div>
          <h1 className="text-xl font-semibold leading-snug tracking-tight text-fg">{item.title}</h1>
          {item.title_alt ? <p className="mt-1 text-sm italic text-muted">{item.title_alt}</p> : null}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
            <a href={item.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-signal-blue hover:underline">
              Official source: {full.source_name as string}<ExternalLink className="h-3 w-3" />
            </a>
            <span>{item.institution_name ?? (full.publisher as string)}</span>
            <span>Retrieved {relTime(full.last_retrieved_at as Date)} · record version {full.version as number}</span>
            <div className="ml-auto flex items-center gap-2">
              <SaveToggle developmentId={item.id} saved={item.saved} />
              <TrackToggle developmentId={item.id} tracked={item.tracked} canEdit={hasRole(ctx, "analyst")} />
            </div>
          </div>
        </div>

        {/* VERIFIED FACTS */}
        <Panel>
          <PanelHeader
            title={<SectionLabel tone="text-signal-green" icon={ShieldCheck}>Verified facts</SectionLabel>}
            description="Taken directly from the official source record. No AI involved."
          />
          <div className="px-4 py-3">
            <dl className="divide-y divide-line/60">
              {leg ? (
                <>
                  <Fact label="Bill">{leg.bill_number as string} · {leg.legislature as string}{leg.parliament ? ` · ${leg.parliament}${leg.session ? `-${leg.session}` : ""}` : ""}</Fact>
                  <Fact label="Status">
                    <span className="flex flex-wrap items-center gap-2"><BillStatusBadge status={leg.status as string} /><span className="text-xs text-muted">{BILL_STATUSES[leg.status as BillStatus]?.description}</span></span>
                  </Fact>
                  <Fact label="Latest stage (source)">{leg.stage as string}</Fact>
                  <Fact label="Bill type">{leg.bill_type as string}</Fact>
                  <Fact label="Sponsor">{leg.sponsor as string}</Fact>
                  <Fact label="Introduced">{leg.introduced_at ? fmtDate(leg.introduced_at as Date) : null}</Fact>
                  <Fact label="Royal assent">{leg.royal_assent_at ? fmtDate(leg.royal_assent_at as Date) : (leg.status === "royal_assent" || leg.status === "in_force") ? null : "Not received"}</Fact>
                  <Fact label="Statute">{leg.statute_reference as string}</Fact>
                </>
              ) : null}
              {reg ? (
                <>
                  <Fact label="Publication">{reg.publication as string}{reg.issue_date ? ` · ${fmtDate(reg.issue_date as string)}` : ""}</Fact>
                  <Fact label="Section">{reg.section as string}</Fact>
                  <Fact label="Enabling act">{reg.enabling_act as string}</Fact>
                  <Fact label="Registration">{reg.registration_number as string}</Fact>
                  <Fact label="Comment period">{reg.comment_period_days ? (
                    <>
                      {`${reg.comment_period_days} days${reg.comment_deadline ? ` — closes ${fmtDate(reg.comment_deadline as string)} (computed from the publication date)` : ""}`}
                      {reg.comment_basis ? <span className="mt-0.5 block text-xs text-muted">Notice wording: « {reg.comment_basis as string} »</span> : null}
                    </>
                  ) : null}</Fact>
                  <Fact label="Earlier draft">{(() => {
                    const linked = versions.filter((v) => v.relation === "earlier_draft");
                    if (linked.length) return linked.map((v) => (
                      <Link key={v.id} href={`/app/developments/${v.id}`} className="block text-signal-blue hover:underline">
                        Published as a draft on {fmtDate(v.issue_date)}{v.gazette_page ? `, page ${v.gazette_page}` : ""}: {v.title}
                      </Link>
                    ));
                    if (!reg.draft_issue_date) return null;
                    return (
                      <>
                        Published as a draft in the issue of {fmtDate(reg.draft_issue_date as string)}{reg.draft_page ? `, page ${reg.draft_page}` : ""}, as this text states.
                        <span className="mt-0.5 block text-xs text-muted">That draft could not be matched to a stored record.</span>
                      </>
                    );
                  })()}</Fact>
                  <Fact label="Later version">{versions.some((v) => v.relation === "later_version") ? versions.filter((v) => v.relation === "later_version").map((v) => (
                    <Link key={v.id} href={`/app/developments/${v.id}`} className="block text-signal-blue hover:underline">
                      {v.type === "regulation_final" ? "Made as a final regulation" : "Published again as a draft"} on {fmtDate(v.issue_date)}: {v.title}
                    </Link>
                  )) : null}</Fact>
                </>
              ) : null}
              {!leg && !reg ? <Fact label="Published">{fmtDate(item.published_at)}</Fact> : null}
              <Fact label="In force / effective">{item.effective_at ? (
                reg?.effective_basis ? (
                  <>
                    {fmtDate(item.effective_at)}
                    {reg.issue_date && new Date(item.effective_at) < new Date(reg.issue_date as string) ? " — earlier than the publication date (retroactive, as the text states)" : ""}
                    <span className="mt-0.5 block text-xs text-muted">{reg.effective_basis as string}</span>
                  </>
                ) : `${fmtDate(item.effective_at)} (as stated in the source)`
              ) : null}</Fact>
              <Fact label="Jurisdiction">{full.jurisdiction_name as string}</Fact>
            </dl>
            {item.summary ? (
              <div className="mt-4">
                <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">{item.source_id === "qc-gazette-officielle" ? "Purpose and impact, as stated in the notice" : "Official summary"}</div>
                <div className="prose-intel whitespace-pre-line text-sm">{item.summary}</div>
              </div>
            ) : null}
            {full.body_text ? (
              <details className="mt-4 rounded border border-line bg-ink-900/60">
                <summary className="cursor-pointer px-3 py-2 text-xs text-muted hover:text-fg">Source text as retrieved ({(full.body_text as string).length.toLocaleString("en-CA")} characters)</summary>
                {(full.body_text as string).length >= 40000 ? (
                  <p className="px-3 pb-2 text-xs text-signal-amber">Stored text stops at 40,000 characters. The official document has the complete text.</p>
                ) : null}
                <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap px-3 pb-3 font-sans text-xs leading-relaxed text-fg-2">{full.body_text as string}</pre>
              </details>
            ) : null}
            {!hasText ? (
              <div className="mt-4">
                <Notice tone="blue" title="The text of this instrument is not stored here">
                  Only the official index entry is recorded (title, publication, section and date){item.source_id === "qc-gazette-officielle" ? ": this PDF's text has not been extracted (the file does not permit it, or retrieval has not completed)" : ""}. Read the full text in the{" "}
                  <a href={item.source_url} target="_blank" rel="noopener noreferrer" className="text-signal-blue hover:underline">official document</a>.
                </Notice>
              </div>
            ) : null}
          </div>
        </Panel>

        {/* AI ANALYSIS */}
        <Panel>
          <PanelHeader
            title={<SectionLabel tone="text-signal-violet" icon={Sparkles}>AI analysis</SectionLabel>}
            description="Machine-generated interpretation of the sources above. Check it against the official text before relying on it."
            actions={a && aiConfigured && ent.aiAnalysis && analysisStale ? <AnalysisButton developmentId={item.id} label="Re-analyze current version" /> : null}
          />
          <div className="px-4 py-4">
            {!a ? (
              analysis?.status === "failed" || analysis?.status === "refused" ? (
                <Notice tone="amber" title="The last analysis attempt did not complete">
                  {analysis.error as string}
                  {aiConfigured && ent.aiAnalysis ? <div className="mt-2"><AnalysisButton developmentId={item.id} label="Try again" /></div> : null}
                </Notice>
              ) : !hasText ? (
                <EmptyState title="No AI analysis for index-only records">
                  An analysis must be grounded in the official text, and only the index entry of this item is stored. Read the official document for its content.
                </EmptyState>
              ) : !ent.aiAnalysis ? (
                <EmptyState title="AI analysis is not included in your plan">The verified facts above come straight from the official source.</EmptyState>
              ) : !aiConfigured ? (
                <EmptyState title="AI analysis is not configured on this deployment">
                  An administrator needs to set ANTHROPIC_API_KEY. Verified facts above are unaffected.
                </EmptyState>
              ) : (
                <EmptyState title="No analysis has been generated for this item yet" action={<AnalysisButton developmentId={item.id} />}>
                  Analyses are generated automatically for significant items; you can request one now.
                </EmptyState>
              )
            ) : (
              <div className="space-y-5">
                {analysisStale ? (
                  <Notice tone="amber" title="The source has changed since this analysis was generated">
                    This analysis is based on record version {analysis.source_version as number}; the current version is {full.version as number}.
                  </Notice>
                ) : null}
                {a._checks?.injection_patterns_detected?.length ? (
                  <Notice tone="amber" title="Unusual text detected in the source">
                    The source contained text resembling instructions ({a._checks.injection_patterns_detected.join(", ")}). It was treated as data only.
                  </Notice>
                ) : null}
                <div>
                  <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Executive summary</h3>
                  <p className="text-sm leading-relaxed text-fg">{a.executive_summary}</p>
                </div>
                <div className="grid gap-5 md:grid-cols-2">
                  <div><h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">What changed</h3><p className="text-sm leading-relaxed text-fg-2">{a.what_changed}</p></div>
                  <div><h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Why it matters</h3><p className="text-sm leading-relaxed text-fg-2">{a.why_it_matters}</p></div>
                </div>
                <div className="rounded border border-line bg-ink-900/60 px-3 py-2.5 text-sm">
                  <div className="mb-1.5 flex flex-wrap gap-1.5">
                    <Badge tone={a.legal_status.is_enacted === "yes" ? "green" : "neutral"}>Enacted: {a.legal_status.is_enacted.replace("_", " ")}</Badge>
                    <Badge tone={a.legal_status.in_force === "yes" ? "green" : "neutral"}>In force: {a.legal_status.in_force}</Badge>
                    {a.legal_status.funding_status !== "not_applicable" ? <Badge tone="amber">Funding: {a.legal_status.funding_status.replace(/_/g, " ")}</Badge> : null}
                  </div>
                  <p className="text-fg-2">{a.legal_status.description}</p>
                </div>
                {a.verified_facts.length ? (
                  <div>
                    <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">Source-cited facts</h3>
                    <ul className="space-y-1.5 text-sm text-fg-2">
                      {a.verified_facts.map((f, i) => (
                        <li key={i} className="flex gap-2">
                          {f.citations.some((c) => c.verified) ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-signal-green" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-signal-amber" />}
                          <span>{f.statement}<Citations cs={f.citations} sources={a._sources} /></span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {a.industries_affected.length ? (
                  <div>
                    <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">Industries affected</h3>
                    <ul className="space-y-2 text-sm">
                      {a.industries_affected.map((x, i) => (
                        <li key={i}>
                          <span className="font-medium text-fg">{industryName(x.industry)}</span>{" "}
                          <Badge tone="muted">{x.confidence} confidence</Badge>
                          <p className="mt-0.5 text-fg-2">{x.rationale}<Citations cs={x.citations} sources={a._sources} /></p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[11px] text-faint">
                  <span>Confidence: <span className="text-fg-2">{a.confidence.overall}</span> — {a.confidence.explanation}</span>
                  <span>Citations verified: {analysis.citations_verified as number}/{analysis.citations_total as number}</span>
                  <span>Generated {fmtDateTime(analysis.created_at as Date)} · model {analysis.model as string} · prompt {analysis.prompt_version as string} · source v{analysis.source_version as number}</span>
                  <span>Sources: {a._sources.map((s) => `${s.id} ${s.title}`).join("; ")}</span>
                </div>
              </div>
            )}
          </div>
        </Panel>

        {/* POTENTIAL IMPLICATIONS */}
        {a ? (
          <Panel>
            <PanelHeader
              title={<SectionLabel tone="text-signal-amber" icon={AlertTriangle}>Potential business implications</SectionLabel>}
              description="Possible consequences inferred by AI. These are not facts; confirm with counsel or the issuing department before acting."
            />
            <div className="space-y-5 px-4 py-4">
              {implications.length ? (
                <ul className="grid gap-3 md:grid-cols-2">
                  {implications.map((b, i) => (
                    <li key={i} className="rounded border border-line bg-ink-900/60 p-3">
                      <div className="mb-1 flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium text-fg">{CATEGORY_LABEL[b.category] ?? b.category}</span>
                        <Badge tone={b.kind === "analysis" ? "violet" : "amber"}>{b.kind === "analysis" ? "Analysis" : "Potential implication"}</Badge>
                        <Badge tone="muted">{b.confidence}</Badge>
                      </div>
                      <p className="text-sm text-fg-2">{b.analysis}<Citations cs={b.citations} sources={a._sources} /></p>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">No specific business implications were identified from the sources.</p>}
              {a.what_happens_next.length ? (
                <div>
                  <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">What happens next</h3>
                  <ul className="space-y-1.5 text-sm text-fg-2">
                    {a.what_happens_next.map((w, i) => (
                      <li key={i}>
                        {w.item}{w.timing ? <span className="text-fg"> — {w.timing}</span> : null}{" "}
                        <Badge tone={w.basis === "stated_in_source" ? "green" : w.basis === "standard_procedure" ? "blue" : "muted"}>{w.basis.replace(/_/g, " ")}</Badge>
                        <Citations cs={w.citations} sources={a._sources} />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="grid gap-5 md:grid-cols-2">
                {a.monitoring_recommendations.length ? (
                  <div><h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">What to monitor</h3>
                    <ul className="list-disc space-y-1 pl-4 text-sm text-fg-2">{a.monitoring_recommendations.map((m, i) => <li key={i}>{m}</li>)}</ul></div>
                ) : null}
                {a.missing_information.length ? (
                  <div><h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">Not established by the sources</h3>
                    <ul className="list-disc space-y-1 pl-4 text-sm text-fg-2">{a.missing_information.map((m, i) => <li key={i}>{m}</li>)}</ul></div>
                ) : null}
              </div>
            </div>
          </Panel>
        ) : null}

        {/* Timeline & votes */}
        {events.length || votes.length ? (
          <Panel>
            <PanelHeader title="Timeline" description="Events recorded by the official source" />
            <div className="px-4 py-3">
              {events.length ? (
                <ol className="relative ml-2 border-l border-line">
                  {events.map((e, i) => (
                    <li key={i} className="mb-3 ml-4">
                      <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full border border-line-strong bg-ink-800" />
                      <div className="text-xs text-muted">{fmtDate(e.occurred_at as Date)}{e.chamber ? ` · ${e.chamber}` : ""}</div>
                      <div className="text-sm text-fg">{e.url ? <a href={e.url as string} target="_blank" rel="noopener noreferrer" className="hover:text-signal-blue">{e.label as string}</a> : e.label as string}</div>
                      {e.detail ? <div className="text-xs text-fg-2">{e.detail as string}</div> : null}
                    </li>
                  ))}
                </ol>
              ) : null}
              {votes.length ? (
                <div className="mt-2 overflow-x-auto">
                  <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">Recorded votes</h3>
                  <table className="w-full text-left text-xs">
                    <thead className="text-muted"><tr><th className="py-1 pr-3 font-normal">Chamber</th><th className="pr-3 font-normal">Division</th><th className="pr-3 font-normal">Date</th><th className="pr-3 font-normal">Subject</th><th className="pr-3 font-normal">Result</th><th className="font-normal">Yeas / Nays</th></tr></thead>
                    <tbody className="divide-y divide-line">
                      {votes.map((v, i) => (
                        <tr key={i} className="text-fg-2">
                          <td className="py-1.5 pr-3">{v.chamber}</td>
                          <td className="pr-3">{v.url ? <a className="text-signal-blue hover:underline" href={v.url} target="_blank" rel="noopener noreferrer">#{v.division}</a> : `#${v.division}`}</td>
                          <td className="pr-3">{fmtDate(v.date)}</td>
                          <td className="max-w-[320px] pr-3">{v.subject}</td>
                          <td className="pr-3">{v.result}</td>
                          <td className="tabular">{v.yeas} / {v.nays}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          </Panel>
        ) : null}

        {related.length ? (
          <Panel>
            <PanelHeader title="Related developments" description="Same jurisdiction, overlapping topics" />
            <FeedList items={related} />
          </Panel>
        ) : null}
      </div>

      {/* Sidebar */}
      <aside className="space-y-6">
        <Panel>
          <PanelHeader title="Relevance to you" description={item.score !== null ? `Score ${item.score}/100 against your intelligence profile` : undefined} />
          <div className="px-4 py-3">
            {item.reasons?.length ? <ReasonsList reasons={item.reasons} compact /> : <p className="text-xs text-muted">Not scored yet for your profile.</p>}
            <p className="mt-3 text-[11px] text-faint">Scores are computed from your industries, topics, keywords and jurisdictions. Update them in <Link href="/app/settings" className="text-signal-blue">settings</Link>.</p>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Classification" description="Automatic, based on terms in the official text" />
          <div className="space-y-3 px-4 py-3 text-xs">
            <div className="flex flex-wrap gap-1">{item.industries.length ? item.industries.map((i) => <Badge key={i} tone="blue">{industryName(i)}</Badge>) : <span className="text-muted">No industry matched</span>}</div>
            {classification?.matches?.length ? (
              <ul className="space-y-1 text-fg-2">
                {classification.matches.map((m) => (
                  <li key={m.topic}><span className="text-fg">{topicLabel(m.topic)}</span> <span className="text-faint">— matched {m.terms.slice(0, 4).map((t) => `“${t}”`).join(", ")} in {m.fields.join(", ")}</span></li>
                ))}
              </ul>
            ) : <p className="text-muted">No topic terms matched.</p>}
            <div className="border-t border-line pt-2">
              <div className="mb-1 text-muted">General significance {item.significance}/100</div>
              <ReasonsList reasons={full.significance_reasons as Reason[]} compact />
            </div>
          </div>
        </Panel>

        {places.length ? (
          <Panel>
            <PanelHeader title="Places named" description="Found automatically in the official text; check the passage" />
            <ul className="divide-y divide-line text-xs">
              {places.map((p) => (
                <li key={p.place_id} className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Link href={`/app/map?period=all&place=${encodeURIComponent(p.place_id)}${p.province_code === "CA-QC" ? "&view=quebec" : ""}`} className="text-sm text-fg hover:text-signal-blue">
                      {p.place_name}
                    </Link>
                    <Badge tone={p.mention === "dateline" ? "blue" : "neutral"}>{p.mention === "dateline" ? "Dateline" : "Named"}</Badge>
                  </div>
                  <p className="mt-1 leading-relaxed text-muted">{p.evidence}</p>
                </li>
              ))}
            </ul>
            <div className="border-t border-line px-4 py-2 text-xs"><Link href="/app/map" className="text-signal-blue hover:underline">Open the map →</Link></div>
          </Panel>
        ) : null}

        {references.length ? (
          <Panel>
            <PanelHeader title="Official documents" />
            <ul className="divide-y divide-line text-[13px]">
              {references.map((r, i) => (
                <li key={i} className="px-4 py-2">
                  <a href={r.url as string} target="_blank" rel="noopener noreferrer" className="inline-flex items-start gap-1 text-signal-blue hover:underline">
                    <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" />{r.label as string}
                  </a>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        <Panel>
          <PanelHeader title="Change history" description="Detected by Northline monitoring" />
          {changes.length ? (
            <ul className="divide-y divide-line text-xs">
              {changes.map((c, i) => (
                <li key={i} className="px-4 py-2">
                  <div className="text-fg-2">{c.summary as string}</div>
                  <div className="text-faint">{fmtDateTime(c.detected_at as Date)}</div>
                </li>
              ))}
            </ul>
          ) : <p className="px-4 py-3 text-xs text-muted">No changes recorded.</p>}
          <div className="border-t border-line px-4 py-2 text-[11px] text-faint">
            First seen {fmtDate(full.first_seen_at as Date)} · source {sourceLabel(item.source_id)} · last updated at source {fmtDate(full.source_updated_at as Date)}
          </div>
        </Panel>
      </aside>
    </div>
  );
}
