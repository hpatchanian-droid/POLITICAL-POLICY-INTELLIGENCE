/**
 * Computes and stores per-organization relevance for developments.
 * Triggered after ingestion (changed developments × all orgs) and when an org
 * changes its intelligence profile (all developments × that org).
 */
import { adminDb } from "./db";
import { computeRelevance, type RelevanceProfile } from "./scoring";

interface DevRow {
  id: string; title: string; title_alt: string | null; summary: string | null; body: string | null;
  institution_name: string | null; jurisdiction_code: string; industries: string[]; topics: string[];
  significance: number; deadline_at: Date | null; last_changed_at: Date | null; type: string; status: string | null;
  industry_reasons: Record<string, string[]> | null;
  secondary_topics: string[];
}

export async function recomputeRelevance(opts: { orgIds?: string[]; developmentIds?: string[] } = {}): Promise<number> {
  const sql = adminDb();
  const profiles = await sql<{ organization_id: string; industries: string[]; jurisdictions: string[]; topics: string[]; keywords: string[] }[]>`
    select organization_id, industries, jurisdictions, topics, keywords || regulatory_areas as keywords from public.intelligence_profiles
    where ${opts.orgIds ? sql`organization_id = any(${opts.orgIds})` : sql`true`}`;
  if (!profiles.length) return 0;
  if (opts.developmentIds && opts.developmentIds.length === 0) return 0;

  const devs = await sql<DevRow[]>`
    select id, title, title_alt, summary, left(body_text, 15000) as body, institution_name, jurisdiction_code,
           industries, topics, significance, deadline_at, last_changed_at, type, status,
           classification->'industryReasons' as industry_reasons,
           (select coalesce(array_agg(m->>'topic'), '{}') from jsonb_array_elements(coalesce(classification->'matches', '[]'::jsonb)) m where m->>'strength' = 'secondary') as secondary_topics
    from public.developments
    where not is_demo and ${opts.developmentIds ? sql`id = any(${opts.developmentIds})` : sql`true`}`;

  const now = new Date();
  let written = 0;
  for (const p of profiles) {
    const profile: RelevanceProfile = { industries: p.industries, jurisdictions: p.jurisdictions, topics: p.topics, keywords: p.keywords };
    const rows = devs.map((d) => {
      const r = computeRelevance({
        title: d.title, titleAlt: d.title_alt, summary: d.summary, body: d.body, institution: d.institution_name,
        jurisdictionCode: d.jurisdiction_code, industries: d.industries, topics: d.topics, significance: d.significance,
        deadlineAt: d.deadline_at, lastChangedAt: d.last_changed_at, type: d.type, status: d.status,
        industryReasons: d.industry_reasons, secondaryTopics: d.secondary_topics,
      }, profile, now);
      return { development_id: d.id, score: r.score, priority: r.priority, reasons: JSON.stringify(r.reasons) };
    });
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      await sql`
        insert into public.relevance_scores (organization_id, development_id, score, priority, reasons, computed_at)
        select ${p.organization_id}, x.development_id::uuid, x.score::int, x.priority, x.reasons::jsonb, now()
        from unnest(${chunk.map((c) => c.development_id)}::text[], ${chunk.map((c) => c.score)}::int[],
                    ${chunk.map((c) => c.priority)}::text[], ${chunk.map((c) => c.reasons)}::text[])
             as x(development_id, score, priority, reasons)
        on conflict (organization_id, development_id) do update set
          score = excluded.score, priority = excluded.priority, reasons = excluded.reasons, computed_at = excluded.computed_at`;
      written += chunk.length;
    }
  }
  return written;
}
