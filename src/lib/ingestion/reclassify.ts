/** Re-applies the (versioned) taxonomy and significance rules to stored developments. */
import { adminDb } from "../db";
import { classify } from "../classify";
import { computeSignificance } from "../scoring";
import { writePlaces } from "../geo/store";

export async function reclassifyAll(): Promise<number> {
  const sql = adminDb();
  const rows = await sql`
    select d.id, d.source_id, d.body_text, d.type, d.title, d.title_alt, d.summary, left(d.body_text, 15000) as body, d.institution_name, d.status,
           l.is_government_bill, ri.section
    from public.developments d left join public.legislation l on l.development_id = d.id
    left join public.regulatory_items ri on ri.development_id = d.id`;
  for (const r of rows) {
    const cls = classify({ title: r.title, titleAlt: r.title_alt, summary: r.summary, body: r.body, institution: r.institution_name });
    const sig = computeSignificance({ type: r.type, status: r.status, isGovernmentBill: r.is_government_bill, title: r.title, summary: r.summary, topicsCount: cls.topics.length, section: r.section });
    await sql`update public.developments set topics = ${cls.topics}, industries = ${cls.industries},
      classification = ${sql.json({ matches: cls.matches, industryReasons: cls.industryReasons } as never)},
      significance = ${sig.score}, significance_reasons = ${sql.json(sig.reasons as never)} where id = ${r.id}`;
    await sql.begin((tx) => writePlaces(tx as never, r.id, { title: r.title, summary: r.summary, body: r.body_text, sourceId: r.source_id }));
  }
  return rows.length;
}
