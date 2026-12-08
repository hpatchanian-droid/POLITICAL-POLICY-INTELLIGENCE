/**
 * Links a Gazette officielle du Québec instrument to the earlier draft it cites.
 *
 * A final regulation's notice states where its draft appeared: "le projet de règlement a été
 * publié à la page 3812 de la Gazette officielle du Québec du 30 juin 2026", or only the
 * issue ("… à la Partie 2 de la Gazette officielle du Québec du 12 août 2026"). The draft is
 * found among stored drafts by that issue and page, or, when no page is given, by an
 * identical title in that issue. Anything other than exactly one candidate is not linked.
 *
 * Finals cite their draft. A regulation made by a body (an order, a commission) and then
 * re-published as a draft for government approval cites the body's earlier draft too.
 *
 * Relations (both directions are stored): `earlier_draft` (related_id is the draft that
 * development_id cites) and `later_version` (related_id cites development_id as its draft).
 */
import type { Tx } from "../db";

export const QC_GAZETTE_SOURCE = "qc-gazette-officielle";

const titleKey = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "'").toLowerCase().replace(/\s+/g, " ").trim();

export interface DraftCandidate { id: string; title: string; page: number | null }

/** The draft a final cites, or null when none or several candidates fit. */
export function matchQcDraft(final: { title: string; draftPage: number | null }, drafts: DraftCandidate[]): string | null {
  const fits = final.draftPage != null
    ? drafts.filter((d) => d.page === final.draftPage)
    : drafts.filter((d) => titleKey(d.title) === titleKey(final.title));
  return fits.length === 1 ? fits[0].id : null;
}

async function linkCiting(tx: Tx, finalId: string): Promise<number> {
  const [f] = await tx<{ title: string; draft_issue_date: string | null; draft_page: number | null }[]>`
    select d.title, r.draft_issue_date, r.draft_page from public.developments d
    join public.regulatory_items r on r.development_id = d.id
    where d.id = ${finalId} and d.source_id = ${QC_GAZETTE_SOURCE}`;
  if (!f?.draft_issue_date) return 0;
  const drafts = await tx<DraftCandidate[]>`
    select d.id, d.title, r.gazette_page as page from public.developments d
    join public.regulatory_items r on r.development_id = d.id
    where d.source_id = ${QC_GAZETTE_SOURCE} and d.type = 'regulation_proposed' and r.issue_date = ${f.draft_issue_date}`;
  const draftId = matchQcDraft({ title: f.title, draftPage: f.draft_page }, drafts);
  if (!draftId || draftId === finalId) return 0;
  await tx`
    insert into public.development_relations (development_id, related_id, relation)
    values (${finalId}, ${draftId}, 'earlier_draft'), (${draftId}, ${finalId}, 'later_version')
    on conflict do nothing`;
  return 1;
}

/** Links the record to the draft it cites, and the records citing it as their draft. */
export async function linkQcDrafts(tx: Tx, id: string): Promise<number> {
  const [me] = await tx<{ type: string; issue_date: string | null }[]>`
    select d.type, r.issue_date from public.developments d join public.regulatory_items r on r.development_id = d.id
    where d.id = ${id} and d.source_id = ${QC_GAZETTE_SOURCE}`;
  if (!me) return 0;
  let n = await linkCiting(tx, id);
  if (me.type === "regulation_proposed" && me.issue_date) {
    const citing = await tx<{ development_id: string }[]>`
      select r.development_id from public.regulatory_items r join public.developments d on d.id = r.development_id
      where d.source_id = ${QC_GAZETTE_SOURCE} and r.draft_issue_date = ${me.issue_date} and r.development_id <> ${id}`;
    for (const c of citing) n += await linkCiting(tx, c.development_id);
  }
  return n;
}
