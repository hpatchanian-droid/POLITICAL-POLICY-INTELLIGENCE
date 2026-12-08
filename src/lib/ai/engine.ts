/**
 * Analysis engine: assembles grounded sources for a development, calls the
 * provider, validates and verifies citations, and stores a versioned analysis
 * tied to the exact source version it was generated from.
 */
import { adminDb } from "../db";
import { getProvider } from "./provider";
import { buildUserPrompt, detectInjection, PROMPT_VERSION, type PromptSource } from "./prompt";
import { verifyAnalysis } from "./verify";

const MAX_SOURCE_CHARS = 60000;

export async function buildSources(developmentId: string): Promise<{ dev: Record<string, unknown>; sources: PromptSource[] } | null> {
  const sql = adminDb();
  const [dev] = await sql`
    select d.*, j.name as jurisdiction_name from public.developments d
    join public.jurisdictions j on j.code = d.jurisdiction_code where d.id = ${developmentId}`;
  if (!dev) return null;
  const events = await sql`select occurred_at, label, chamber, detail from public.development_events where development_id = ${developmentId} order by occurred_at`;
  const sources: PromptSource[] = [];
  const primary = [dev.summary ? `Official summary:\n${dev.summary}` : null, dev.body_text].filter(Boolean).join("\n\n") || String(dev.title);
  sources.push({
    id: "S1",
    title: String(dev.title),
    url: String(dev.source_url),
    date: dev.published_at ? new Date(dev.published_at as string).toISOString().slice(0, 10) : null,
    text: primary.slice(0, MAX_SOURCE_CHARS),
  });
  const meta = [
    `Record type: ${dev.type}`,
    `Jurisdiction: ${dev.jurisdiction_name}`,
    dev.institution_name ? `Institution: ${dev.institution_name}` : null,
    dev.status_label ? `Status (source wording): ${dev.status_label}` : null,
    dev.deadline_at ? `Comment/consultation deadline recorded from source: ${new Date(dev.deadline_at as string).toISOString().slice(0, 10)}` : null,
    dev.effective_at ? `Effective / coming-into-force date recorded from source: ${new Date(dev.effective_at as string).toISOString().slice(0, 10)}` : null,
    events.length ? `Recorded events:\n${events.map((e) => `- ${new Date(e.occurred_at as string).toISOString().slice(0, 10)} ${e.chamber ?? ""} ${e.label}${e.detail ? ` (${e.detail})` : ""}`).join("\n")}` : null,
    `Last retrieved from source: ${new Date(dev.last_retrieved_at as string).toISOString().slice(0, 10)}`,
  ].filter(Boolean).join("\n");
  sources.push({ id: "S2", title: "Structured record metadata (retrieved from the same official source)", url: String(dev.source_url), date: null, text: meta });
  return { dev, sources };
}

/** Analysis is only grounded when the record holds official text beyond its title. */
export function hasSourceText(dev: { body_text?: unknown; summary?: unknown }): boolean {
  return !!(dev.body_text && String(dev.body_text).trim()) || !!(dev.summary && String(dev.summary).trim());
}

export async function analyzeDevelopment(developmentId: string): Promise<{ status: string; id?: string; error?: string }> {
  const provider = getProvider();
  if (!provider) return { status: "not_configured", error: "No AI provider configured (set ANTHROPIC_API_KEY)" };
  const built = await buildSources(developmentId);
  if (!built) return { status: "not_found" };
  const { dev, sources } = built;
  if (!hasSourceText(dev)) return { status: "no_source_text", error: "This record has no stored source text (only index metadata), so there is nothing to ground an analysis on. Read the official document instead." };
  const sql = adminDb();

  const injection = sources.flatMap((s) => detectInjection(s.text));
  const prompt = buildUserPrompt(
    { title: String(dev.title), type: String(dev.type), jurisdiction: String(dev.jurisdiction_name), status: (dev.status_label as string) ?? null },
    sources,
  );
  const result = await provider.analyze(prompt);

  let output: unknown = null, total = 0, verified = 0;
  if (result.status === "completed" && result.output) {
    const v = verifyAnalysis(result.output, new Map(sources.map((s) => [s.id, s.text])));
    total = v.total; verified = v.verified;
    output = {
      ...v.analysis,
      _sources: sources.map(({ id, title, url, date }) => ({ id, title, url, date })),
      _checks: { unsupported_facts: v.unsupportedFacts, injection_patterns_detected: injection },
    };
  }
  const [row] = await sql`
    insert into public.ai_analyses (development_id, version, status, provider, model, prompt_version,
      source_content_hash, source_version, output, citations_total, citations_verified, error, usage)
    values (${developmentId},
      (select coalesce(max(version), 0) + 1 from public.ai_analyses where development_id = ${developmentId}),
      ${result.status}, ${provider.name}, ${result.model}, ${PROMPT_VERSION}, ${dev.content_hash as string},
      ${dev.version as number}, ${output ? sql.json(output as never) : null}, ${total}, ${verified},
      ${result.error ?? null}, ${result.usage ? sql.json(result.usage as never) : null})
    returning id`;
  return { status: result.status, id: row.id as string, error: result.error };
}
