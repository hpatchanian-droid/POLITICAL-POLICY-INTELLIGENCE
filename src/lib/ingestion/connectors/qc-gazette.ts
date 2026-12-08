/**
 * Gazette officielle du Québec, Partie 2 — Lois et règlements (Publications du Québec).
 *   Issue list: https://www.publicationsduquebec.gouv.qc.ca/gazette-officielle/partie-2-lois-et-reglements/
 *   Each issue page lists its instruments by section ("rubrique") with a link to the
 *   official PDF of each instrument.
 *
 * Only the official HTML index is read: section, title, issue number and date, page
 * and PDF link. The instrument PDFs are distributed as protected files, so their text
 * is not extracted. Records say so and link to the official PDF. Comment deadlines of
 * draft regulations are therefore not computed — the notice in the PDF states them.
 */
import * as cheerio from "cheerio";
import type { DevelopmentType } from "../../taxonomy";
import { fetchText } from "../http";
import type { Connector, NormalizedRecord } from "../types";
import { cleanText } from "../util";

export const QC_GAZETTE_BASE = "https://www.publicationsduquebec.gouv.qc.ca";
export const QC_GAZETTE_LIST = `${QC_GAZETTE_BASE}/gazette-officielle/partie-2-lois-et-reglements/`;
export const QC_GAZETTE_PUBLICATION = "Gazette officielle du Québec, Partie 2";

export interface QcGazetteIssue { number: string; date: string; detailUrl: string; pdfUrl: string | null }
export interface QcGazetteEntry { section: string; title: string; pdfUrl: string; page: number | null }

/** dd-mm-yyyy → yyyy-mm-dd */
function isoFromDmy(s: string): string | null {
  const m = /(\d{2})-(\d{2})-(\d{4})/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export function parseQcGazetteList(html: string, base = QC_GAZETTE_BASE): QcGazetteIssue[] {
  const $ = cheerio.load(html);
  const issues: QcGazetteIssue[] = [];
  $("a[href*='action%5D=detail']").each((_, a) => {
    const href = $(a).attr("href");
    const date = isoFromDmy($(a).text());
    if (!href || !date) return;
    // The whole-issue PDF link ("no 48") follows the detail link in the same row.
    const pdfA = $(a).closest("li, tr, div").find("a[href$='.pdf']").first();
    const pdfHref = pdfA.attr("href") ?? $(a).nextAll("a[href$='.pdf']").first().attr("href") ?? null;
    const label = cleanText(pdfA.text());
    const number = /no\s*([0-9]+[A-Z]?)/i.exec(label)?.[1] ?? /(\d+[A-Z]?)-F\.pdf$/.exec(pdfHref ?? "")?.[1]?.slice(2) ?? "";
    issues.push({ number, date, detailUrl: new URL(href, base).toString(), pdfUrl: pdfHref ? new URL(pdfHref, base).toString() : null });
  });
  // De-duplicate (a page may link an issue twice) while keeping list order (newest first).
  const seen = new Set<string>();
  return issues.filter((i) => (seen.has(i.detailUrl) ? false : (seen.add(i.detailUrl), true)));
}

export function parseQcGazetteIssue(html: string, base = QC_GAZETTE_BASE): { label: string; entries: QcGazetteEntry[] } {
  const $ = cheerio.load(html);
  const label = cleanText($(".gazetteTitre").first().text());
  const entries: QcGazetteEntry[] = [];
  $(".rubriqueSection").each((_, sec) => {
    const section = cleanText($(sec).find(".rubriqueTitre").first().text());
    $(sec).find(".rubriqueElement").each((__, el) => {
      const a = $(el).find("a.pdfLink, a[href$='.pdf']").first();
      const href = a.attr("href");
      const title = cleanText($(el).find(".titre").first().text() || a.text());
      if (!href || !title) return;
      const details = cleanText($(el).find(".details").first().text());
      const page = Number(/page\s+(\d+)/i.exec(details)?.[1]) || null;
      entries.push({ section, title, pdfUrl: new URL(href, base).toString(), page });
    });
  });
  return { label, entries };
}

export function qcGazetteType(section: string): { type: DevelopmentType; status: string; label: string } {
  const s = section.toLowerCase();
  if (/projets? de r[èe]glement/.test(s)) return { type: "regulation_proposed", status: "draft_published", label: "Projet de règlement" };
  if (/r[èe]glements? et autres actes|^r[èe]glements?$/.test(s)) return { type: "regulation_final", status: "published", label: "Règlement" };
  if (/d[ée]crets?|arr[êe]t[ée]s?|d[ée]cisions?/.test(s)) return { type: "order", status: "published", label: section };
  return { type: "notice", status: "published", label: section || "Avis" };
}

const issuesToRead = () => Number(process.env.QC_GAZETTE_ISSUES ?? 6);

export const qcGazetteConnector: Connector = {
  sourceId: "qc-gazette-officielle",
  async *fetch(ctx) {
    const issues = parseQcGazetteList(await fetchText(QC_GAZETTE_LIST)).slice(0, issuesToRead());
    if (!issues.length) throw new Error("No issues found on the Gazette officielle Partie 2 list — format may have changed");
    for (const issue of issues) {
      let parsed: ReturnType<typeof parseQcGazetteIssue>;
      try {
        parsed = parseQcGazetteIssue(await fetchText(issue.detailUrl), QC_GAZETTE_BASE);
      } catch (e) {
        ctx.reportError({ url: issue.detailUrl, message: `issue page failed: ${(e as Error).message}` });
        continue;
      }
      ctx.log(`Gazette officielle no ${issue.number} (${issue.date}): ${parsed.entries.length} entries`);
      for (const en of parsed.entries) {
        try {
          const t = qcGazetteType(en.section);
          const record: NormalizedRecord = {
            externalId: en.pdfUrl,
            type: t.type,
            title: en.title,
            summary: null, // the official index has no summary; nothing is composed in its place
            bodyText: null,
            language: "fr",
            jurisdictionCode: "CA-QC",
            institutionName: null,
            status: t.status,
            statusLabel: `${t.label} — ${QC_GAZETTE_PUBLICATION}`,
            sourceUrl: en.pdfUrl,
            publishedAt: new Date(`${issue.date}T12:00:00Z`),
            raw: { issue, entry: en, textExtracted: false },
            regulatory: {
              publication: QC_GAZETTE_PUBLICATION,
              issueDate: issue.date,
              section: en.section,
            },
            references: [
              { label: `${QC_GAZETTE_PUBLICATION} — no ${issue.number} (${issue.date}), table des matières`, url: issue.detailUrl, kind: "publication" },
              ...(issue.pdfUrl ? [{ label: `Numéro complet (PDF) — no ${issue.number}`, url: issue.pdfUrl, kind: "publication" }] : []),
            ],
          };
          yield record;
        } catch (e) {
          ctx.reportError({ externalId: en.pdfUrl, message: (e as Error).message });
        }
      }
    }
  },
};
