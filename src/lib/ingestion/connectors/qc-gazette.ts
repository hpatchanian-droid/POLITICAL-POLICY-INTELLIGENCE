/**
 * Gazette officielle du Québec, Partie 2 — Lois et règlements (Publications du Québec).
 *   Issue list: https://www.publicationsduquebec.gouv.qc.ca/gazette-officielle/partie-2-lois-et-reglements/
 *   Each issue page lists its instruments by section ("rubrique") with a link to the
 *   official PDF of each instrument.
 *
 * The index gives section, title, issue, date, page and PDF link. The text of each
 * instrument is then extracted from its official PDF. Those PDFs are encrypted against
 * modification only; their permission flags allow copying and text extraction, and
 * that permission is checked on every file (see ../pdf.ts). A PDF that does not permit
 * extraction is kept as an index-only record.
 *
 * Partie 1 (avis juridiques) is disallowed by the site's robots.txt and is not read.
 *
 * From the text, and only from wording the notice itself uses:
 *   - the comment period of a draft regulation (« délai de 45 jours à compter de la
 *     présente publication »), with the deadline computed from the issue date;
 *   - the coming-into-force date of a regulation or order, when the text gives a single
 *     date or a single rule relative to publication;
 *   - the enabling act(s) named in the heading;
 *   - the purpose and impact sentences of a draft-regulation notice.
 * Each derived value keeps the wording it came from, which the UI shows next to it.
 */
import * as cheerio from "cheerio";
import type { DevelopmentType } from "../../taxonomy";
import { fetchBytes, fetchText } from "../http";
import { extractPdfText } from "../pdf";
import type { Connector, ConnectorContext, NormalizedRecord } from "../types";
import { addDays, cleanText, parseFrenchDate, parseSourceDate } from "../util";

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

// ---------------------------------------------------------------------------
// Instrument text
// ---------------------------------------------------------------------------

/** Stored text is capped like the Canada Gazette's; derived facts use the full text. */
export const QC_GAZETTE_MAX_BODY = 40000;
const MAX_PDF_BYTES = 25 * 1024 * 1024;

// Words that keep their hyphen when split across lines ("sous-\nministre", "ci-\ndessous").
const HYPHEN_PREFIXES = /(?:^|[\s(«'’])(?:sous|vice|ex|demi|mi|semi|quasi|non|arrière|avant|après|chef|grand|grande|porte|garde|haut|haute|basse|bas|nord|sud|est|ouest|saint|sainte|rez|vis|libre|peut|est-ce|c'est|celui|celle|ceux|celles|là|au|ci)$/i;
const HYPHEN_SUFFIXES = /^(?:ci|là|dessous|dessus|dedans|dehors|même|mêmes|être|dire|à|t-il|t-elle|il|elle|ils|elles|on)\b/i;

/** True for table rows and other lines that are mostly figures. */
function isFigureLine(line: string): boolean {
  const compact = line.replace(/\s/g, "");
  if (compact.length < 6) return false;
  return (compact.match(/[\d$%,.\-"]/g)?.length ?? 0) / compact.length > 0.6;
}

const isCapsLine = (l: string) => l.length > 2 && /[A-ZÀ-Ý]/.test(l) && !/[a-zà-ÿ]/.test(l);
const BREAK_BEFORE = /^(?:\d+(?:\.\d+)*\.\s|\d+°\s|[a-z]\)\s|[ivx]+\.\s|—|•|Avis est donné|CONCERNANT\b|VU\b|ATTENDU\b|CONSIDÉRANT\b|IL EST\b|QUE\b|ARRÊTE\b|DÉCRÈTE\b|ANNEXE\b|CHAPITRE\b|SECTION\b)/;

/**
 * Cleans text extracted from an instrument PDF: drops running page headers, the trailing
 * document number and separator, and the section heading cut from the top of the page;
 * re-joins words hyphenated across lines; reflows visual lines into paragraphs while
 * keeping enumerations and tables on their own lines.
 */
export function cleanQcGazetteText(raw: string): string {
  let lines = raw.replace(/\f/g, "\n").split("\n").map((l) => l.replace(/\s+/g, " ").trim());
  lines = lines.filter((l) => l && !/GAZETTE OFFICIELLE DU QUÉBEC,.*\d{4}.*(?:année|Partie\s*2)/i.test(l) && !/^[♦\s]+$/.test(l));
  while (lines.length && /^\d{4,6}$/.test(lines[lines.length - 1])) lines.pop(); // document number
  // Section heading(s) printed above the first instrument on the page ("PROJETS DE RÈGLEMENT").
  while (lines.length > 1 && lines[0].length <= 60 && !/[a-zà-ÿ\d]/.test(lines[0])) lines.shift();

  const out: string[] = [];
  for (const line of lines) {
    const prev = out[out.length - 1];
    if (prev === undefined) { out.push(line); continue; }
    const hy = /^(.*?)([A-Za-zÀ-ÿœŒ'’]+)-$/.exec(prev);
    if (hy && /^[a-zà-ÿœ]/.test(line)) {
      const keepHyphen = HYPHEN_PREFIXES.test(` ${hy[2]}`) || HYPHEN_SUFFIXES.test(line);
      out[out.length - 1] = keepHyphen ? `${prev}${line}` : `${prev.slice(0, -1)}${line}`;
      continue;
    }
    const prevEnds = /[.;:!?»]$/.test(prev) || /[.;:]\)$/.test(prev) || (/\)$/.test(prev) && /^[A-ZÀ-Ý]/.test(line));
    const prevIsHeading = prev.length < 30 && !/[,(]$|\b(?:de|du|des|la|le|les|et|à|au|aux|sur|en)$/i.test(prev);
    const breaks = prevEnds || prevIsHeading || BREAK_BEFORE.test(line) || isCapsLine(line) || isCapsLine(prev) || isFigureLine(line) || isFigureLine(prev);
    if (breaks) out.push(line);
    else out[out.length - 1] = `${prev} ${line}`;
  }
  return out.join("\n").trim();
}

const FR_NUMBERS: Record<string, number> = {
  dix: 10, quinze: 15, vingt: 20, trente: 30, quarante: 40, "quarante-cinq": 45, cinquante: 50,
  soixante: 60, "soixante-quinze": 75, "quatre-vingt-dix": 90,
};
const daysOf = (s: string): number | null => (/^\d+$/.test(s) ? Number(s) : FR_NUMBERS[s.toLowerCase()] ?? null);

const oneLine = (t: string) => t.replace(/\s+/g, " ").replace(/’/g, "'");

/**
 * Comment period of a draft regulation: the enactment delay « à compter de la présente
 * publication », when the notice also invites comments within that delay. The deadline is
 * the issue date plus that many days.
 */
export function extractQcCommentPeriod(text: string, issueDate: string): { days: number; deadline: string; basis: string } | null {
  const t = oneLine(text);
  const m = /délai de (\d{1,3}|[a-z-]+) jours à compter de (?:la date de )?(?:la présente publication|la publication du présent avis)/i.exec(t);
  if (!m) return null;
  const days = daysOf(m[1]);
  if (!days) return null;
  if (!/commentaires?.{0,300}(?:avant l'expiration|dans (?:ce|le) délai|délai de)/i.test(t)) return null;
  return { days, deadline: addDays(issueDate, days), basis: m[0] };
}

const ORDINALS: Record<string, number> = { quinzième: 15, trentième: 30, dixième: 10, soixantième: 60, quarante: 40, "quarante-cinquième": 45 };

/**
 * Coming into force, only when the instrument states one rule for the whole instrument:
 * a date, the day of publication, or the Nth day after publication. Anything with
 * exceptions or several clauses is left unset (the text is there to read).
 */
export function extractQcComingIntoForce(text: string, issueDate: string): { date: string; basis: string; computed: boolean } | null {
  const t = oneLine(text);
  const clauses = [...t.matchAll(/(?:Le présent (?:règlement|décret|arrêté)|La présente (?:décision|ordonnance)|Les présentes règles) entr(?:e|ent) en vigueur ([^.]{0,220}?)\.(?:\s|$)/gi)];
  if (clauses.length !== 1) return null;
  const [whole, rest] = clauses[0];
  if (/exception|sauf|toutefois|à l'égard|selon le cas|ou (?:le|à la) date/i.test(rest)) return null;
  const basis = whole.trim();
  const nth = /^le ([a-zà-ÿ-]+) jour qui suit (?:celui de )?(?:la date de )?(?:sa|leur) publication à la Gazette officielle du Québec$/i.exec(rest.trim());
  if (nth && ORDINALS[nth[1].toLowerCase()]) return { date: addDays(issueDate, ORDINALS[nth[1].toLowerCase()]), basis, computed: true };
  if (/^(?:à compter du |à compter de la |le |à la )?(?:jour|date) de (?:sa|leur) publication à la Gazette officielle du Québec$/i.test(rest.trim())) {
    return { date: issueDate, basis, computed: true };
  }
  // "le 7 décembre 2026" — optionally "et cesse d'avoir effet …" (the quoted basis shows the expiry).
  const dated = /^le (\d{1,2}(?:er)? [a-zéû]+ \d{4})(?: et cesse d'avoir effet .*)?$/i.exec(rest.trim());
  if (dated) {
    const iso = parseFrenchDate(dated[1]);
    if (iso) return { date: iso, basis, computed: false };
  }
  return null;
}

/** The enabling act(s) named in the heading, before the notice or recitals begin. */
export function extractQcEnablingActs(text: string): string | null {
  const t = oneLine(text);
  const end = t.search(/Avis est donné|\bVU\b|\bATTENDU\b|CONSIDÉRANT|Règlement (?:modifiant|sur|concernant)|Décret \d/);
  const head = end > 0 ? t.slice(0, end) : t.slice(0, 600);
  const acts = [...head.matchAll(/(Loi (?:sur|concernant|visant|instituant|favorisant|portant|relative|constituant|sur l)[^()]{2,220}?)\s*\((chapitre [A-Z]-[\d.]+(?:, [^)]{1,40})?|RLRQ, c\. [A-Z]-[\d.]+)\)/g)]
    .map((m) => `${m[1].trim()} (${m[2].trim()})`);
  const unique = [...new Set(acts)].slice(0, 3);
  return unique.length ? unique.join("; ") : null;
}

/**
 * The notice's own statement of purpose and of regulatory impact, verbatim. Draft
 * regulations carry them (« Ce projet de règlement vise à … », « L'analyse d'impact
 * réglementaire … »). Nothing is composed: if neither sentence is found, null.
 */
export function extractQcNoticePurpose(text: string): string | null {
  const t = text.replace(/\s+/g, " ");
  const sentence = (re: RegExp) => {
    const m = re.exec(t);
    if (!m) return null;
    const from = t.slice(m.index);
    const stop = /\.\s(?=[A-ZÀ-Ý«])(?<!\b(?:M|Mme|art|c|r|a|al|par|no|L\.R\.Q|RLRQ)\.\s)/.exec(from);
    const s = stop ? from.slice(0, stop.index + 1) : from.slice(0, 600);
    return s.length > 900 ? null : s.trim();
  };
  const parts = [
    sentence(/(?:Ce|Le) projet de règlement (?:vise|propose|a pour (?:objet|but)|prévoit|permet|modifie|introduit|établit|actualise|précise)/),
    sentence(/L[’']analyse d[’']impact réglementaire/),
  ].filter((x): x is string => !!x);
  return parts.length ? parts.join("\n\n") : null;
}

/**
 * Where an instrument's earlier draft was published, as its text states:
 *   "le projet de règlement a été publié à la page 3812 de la Gazette officielle du Québec du 30 juin 2026"
 *   "Un projet de ce règlement a été publié conformément aux articles 10 et 11 de la Loi sur les
 *    règlements (RLRQ, c. R-18.1), à la Partie 2 de la Gazette officielle du Québec du 12 août 2026"
 */
export function extractQcDraftReference(text: string): { issueDate: string; page: number | null; basis: string } | null {
  const m = /\b(?:un\s+|le\s+)?projet(?:\s+de\s+(?:ce\s+)?r[èe]glement)?\s+a\s+[ée]t[ée]\s+publi[ée][\s\S]{0,220}?(?:[àa]\s+la\s+page\s+(\d(?:[\d\u00a0\u202f ]{0,6}\d)?)\s+de\s+la\s+|[àa]\s+la\s+Partie\s+2\s+de\s+la\s+)Gazette\s+officielle\s+du\s+Qu[ée]bec\s+du\s+(\d{1,2}(?:er)?\s+[a-zéû]+\s+\d{4})/i.exec(text);
  if (!m) return null;
  const issueDate = parseFrenchDate(m[2]);
  if (!issueDate) return null;
  return { issueDate, page: m[1] ? Number(m[1].replace(/\D/g, "")) : null, basis: m[0].replace(/\s+/g, " ").trim() };
}

export interface QcGazetteText {
  status: "ok" | "copy_not_permitted" | "too_large" | "error" | "not_attempted";
  text: string | null;
  truncated: boolean;
  pages: number | null;
  comment: ReturnType<typeof extractQcCommentPeriod>;
  comingIntoForce: ReturnType<typeof extractQcComingIntoForce>;
  enablingActs: string | null;
  purpose: string | null;
  error?: string;
}

/** Derives everything from the full cleaned text; stores at most QC_GAZETTE_MAX_BODY characters. */
export function analyzeQcGazetteText(cleaned: string, pages: number, type: DevelopmentType, issueDate: string): QcGazetteText {
  return {
    status: "ok",
    text: cleaned.slice(0, QC_GAZETTE_MAX_BODY),
    truncated: cleaned.length > QC_GAZETTE_MAX_BODY,
    pages,
    comment: type === "regulation_proposed" || type === "notice" ? extractQcCommentPeriod(cleaned, issueDate) : null,
    comingIntoForce: type === "regulation_final" || type === "order" ? extractQcComingIntoForce(cleaned, issueDate) : null,
    enablingActs: extractQcEnablingActs(cleaned),
    purpose: type === "regulation_proposed" ? extractQcNoticePurpose(cleaned) : null,
  };
}

async function instrumentText(ctx: ConnectorContext, pdfUrl: string, type: DevelopmentType, issueDate: string, budget: { left: number }): Promise<{ result: QcGazetteText; backfill: boolean }> {
  const empty = (status: QcGazetteText["status"], error?: string): QcGazetteText =>
    ({ status, text: null, truncated: false, pages: null, comment: null, comingIntoForce: null, enablingActs: null, purpose: null, error });
  if (ctx.knownHashes.has(pdfUrl)) {
    const prev = (await ctx.loadRaw(pdfUrl)) as { text?: QcGazetteText } | null;
    // Published Gazette text does not change: reuse what was extracted. Files that do not
    // permit extraction, or are too large, are not fetched again.
    if (prev?.text && ["ok", "copy_not_permitted", "too_large"].includes(prev.text.status)) return { result: prev.text, backfill: false };
  }
  if (budget.left <= 0) return { result: empty("not_attempted", "detail fetch budget for this run reached"), backfill: false };
  budget.left--;
  try {
    const { bytes } = await fetchBytes(pdfUrl, { accept: "application/pdf", maxBytes: MAX_PDF_BYTES, timeoutMs: 60000 });
    const pdf = await extractPdfText(bytes);
    if (pdf.status === "copy_not_permitted") return { result: { ...empty("copy_not_permitted"), pages: pdf.pages }, backfill: false };
    // Published Gazette text does not change, so whatever this read adds or corrects is a
    // retrieval, never a change at the source.
    return { result: analyzeQcGazetteText(cleanQcGazetteText(pdf.text), pdf.pages, type, issueDate), backfill: true };
  } catch (e) {
    const msg = (e as Error).message;
    if (/too large/i.test(msg)) return { result: empty("too_large", msg), backfill: false };
    ctx.reportError({ url: pdfUrl, message: `PDF text: ${msg}` });
    return { result: empty("error", msg), backfill: false };
  }
}

const issuesToRead = () => Number(process.env.QC_GAZETTE_ISSUES ?? 6);
/**
 * Older issues read for draft regulations only (about six months of weekly issues), so a
 * final regulation can be linked to the draft it cites: drafts precede finals by at least
 * the 45-day comment period, usually by several months.
 */
const draftIssuesToRead = () => Number(process.env.QC_GAZETTE_DRAFT_ISSUES ?? 26);

export const qcGazetteConnector: Connector = {
  sourceId: "qc-gazette-officielle",
  async *fetch(ctx) {
    const full = issuesToRead();
    const issues = parseQcGazetteList(await fetchText(QC_GAZETTE_LIST)).slice(0, Math.max(full, draftIssuesToRead()));
    if (!issues.length) throw new Error("No issues found on the Gazette officielle Partie 2 list — format may have changed");
    const budget = { left: ctx.limits.maxDetailFetches };
    for (const [index, issue] of issues.entries()) {
      const draftsOnly = index >= full;
      let parsed: ReturnType<typeof parseQcGazetteIssue>;
      try {
        parsed = parseQcGazetteIssue(await fetchText(issue.detailUrl), QC_GAZETTE_BASE);
      } catch (e) {
        ctx.reportError({ url: issue.detailUrl, message: `issue page failed: ${(e as Error).message}` });
        continue;
      }
      const entries = draftsOnly ? parsed.entries.filter((e) => qcGazetteType(e.section).type === "regulation_proposed") : parsed.entries;
      ctx.log(`Gazette officielle no ${issue.number} (${issue.date}): ${entries.length} ${draftsOnly ? "draft regulations (older issue, drafts only)" : "entries"}`);
      for (const en of entries) {
        try {
          const t = qcGazetteType(en.section);
          const { result: tx, backfill } = await instrumentText(ctx, en.pdfUrl, t.type, issue.date, budget);
          const cif = tx.comingIntoForce;
          // Finals cite their draft; a draft re-published for government approval cites the
          // body's earlier draft.
          const draft = (t.type === "regulation_final" || t.type === "regulation_proposed") && tx.text
            ? extractQcDraftReference(tx.text) : null;
          const record: NormalizedRecord = {
            externalId: en.pdfUrl,
            type: t.type,
            title: en.title,
            // Only the notice's own purpose/impact sentences, verbatim; never a composed summary.
            summary: tx.purpose,
            bodyText: tx.text,
            language: "fr",
            jurisdictionCode: "CA-QC",
            institutionName: null,
            status: t.status,
            statusLabel: `${t.label} — ${QC_GAZETTE_PUBLICATION}`,
            sourceUrl: en.pdfUrl,
            publishedAt: new Date(`${issue.date}T12:00:00Z`),
            deadlineAt: tx.comment ? parseSourceDate(`${tx.comment.deadline}T23:59:00`) : null,
            effectiveAt: cif ? new Date(`${cif.date}T12:00:00Z`) : null,
            raw: { issue, entry: en, textExtracted: tx.status === "ok", text: tx },
            backfill,
            regulatory: {
              publication: QC_GAZETTE_PUBLICATION,
              issueDate: issue.date,
              section: en.section,
              enablingAct: tx.enablingActs,
              commentPeriodDays: tx.comment?.days ?? null,
              commentDeadline: tx.comment?.deadline ?? null,
              commentBasis: tx.comment?.basis ?? null,
              effectiveBasis: cif ? `${cif.computed ? "Computed from the publication date: " : ""}« ${cif.basis} »` : null,
              gazettePage: en.page,
              draftIssueDate: draft?.issueDate ?? null,
              draftPage: draft?.page ?? null,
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
