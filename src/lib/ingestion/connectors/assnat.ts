/**
 * Assemblée nationale du Québec — bills of the current legislature.
 *   list:   https://www.assnat.qc.ca/fr/travaux-parlementaires/projets-loi/projets-loi-{leg}-{session}.html
 *   detail: https://www.assnat.qc.ca/fr/travaux-parlementaires/projets-loi/projet-loi-{n}-{leg}-{session}.html
 * The official pages have no API; we parse the published HTML tables politely and
 * fetch a bill's detail page only when its listed stage changes.
 * Content is in French (the authoritative language of publication).
 */
import * as cheerio from "cheerio";
import { fetchText } from "../http";
import type { Connector, NormalizedEvent, NormalizedRecord, NormalizedReference } from "../types";
import { cleanText, parseFrenchDate, parseSourceDate, sha256 } from "../util";
import { normalizeQuebecStage } from "../../legislation/status";

const BASE = "https://www.assnat.qc.ca";

export interface QcListRow { number: string; title: string; type: string; lastStage: string; detailUrl: string; documentUrl: string | null }

export function parseQcBillList(html: string): QcListRow[] {
  const $ = cheerio.load(html);
  const rows: QcListRow[] = [];
  $("#tblListeProjetLoi tbody tr").each((_, tr) => {
    const tds = $(tr).find("td");
    if (tds.length < 4) return;
    const number = cleanText($(tds[0]).text());
    const title = cleanText($(tds[1]).find("span").first().text()) || cleanText($(tds[1]).find("p").text());
    const detail = $(tds[1]).find("ul.ListeLien a").attr("href");
    const doc = $(tds[1]).find("p.lienAssocie a").last().attr("href") ?? null;
    if (!number || !title || !detail) return;
    rows.push({
      number,
      title,
      type: cleanText($(tds[2]).text()),
      lastStage: cleanText($(tds[3]).text()),
      detailUrl: new URL(detail, BASE).toString(),
      documentUrl: doc ? new URL(doc, BASE).toString() : null,
    });
  });
  return rows;
}

export interface QcDetail {
  author: string | null;
  authorRole: string | null;
  stages: { stage: string; dates: string[]; votes: string[] }[];
  sanctionDate: string | null;
  chapter: string | null;
  inForceMode: string | null;
  documents: NormalizedReference[];
}

export function parseQcBillDetail(html: string): QcDetail {
  const $ = cheerio.load(html);
  // The author table lists "Name, First" then the role; after a cabinet change it adds
  // "Nouvel auteur" followed by the current author — the current one is what matters.
  const authorLines = cleanText($("h3:contains('Auteur')").first().next("table").text())
    .split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const changeAt = authorLines.findIndex((l) => /^nouvel auteur/i.test(l));
  const a = changeAt >= 0 ? authorLines.slice(changeAt + 1) : authorLines;
  const author = a[0] ?? null;
  const authorRole = a[1] && !/^date de changement/i.test(a[1]) ? a[1] : null;

  const stages: QcDetail["stages"] = [];
  const documents: NormalizedReference[] = [];
  let reachedStages = false;
  $("h2, h3").each((_, h) => {
    const tag = (h as { tagName?: string }).tagName?.toLowerCase();
    const name = cleanText($(h).text());
    if (tag === "h2") { reachedStages = /tapes de cheminement/.test(name); return; }
    if (!reachedStages || !name) return;
    const list = $(h).nextUntil("h2, h3", "ul.ListeLien");
    const text = cleanText(list.text());
    const dates = [...text.matchAll(/Séance du\s+(\d{1,2}(?:er)?\s+[a-zéû]+\s+\d{4})/gi)].map((m) => parseFrenchDate(m[1])).filter(Boolean) as string[];
    const votes = [...text.matchAll(/\(Vote\s*:[^)]*\)/gi)].map((m) => m[0]);
    list.find("a").each((_, a) => {
      const href = $(a).attr("href");
      const label = cleanText($(a).text());
      if (href && /\.pdf|Media\/Process/i.test(href) && label) {
        documents.push({ label: `${name} — ${label}`, url: new URL(href, BASE).toString(), kind: "document" });
      }
    });
    stages.push({ stage: name, dates, votes });
  });

  const full = cleanText($("body").text());
  const sanction = /Date de la sanction\s*:\s*(\d{1,2}(?:er)?\s+[a-zéû]+\s+\d{4})/i.exec(full);
  const chapter = /Chapitre dans le Recueil annuel des lois du Québec\s*:\s*(\d{4},\s*chapitre\s*\d+)/i.exec(full);
  const inForce = /Mode d'entrée en vigueur\s+(.{3,160}?)(?=\s+Abonnez-vous|\s+Fils RSS|$)/i.exec(full);
  return {
    author, authorRole, stages, documents,
    sanctionDate: sanction ? parseFrenchDate(sanction[1]) : null,
    chapter: chapter ? chapter[1] : null,
    inForceMode: inForce ? inForce[1].trim() : null,
  };
}

/** Detects the current legislature/session from the official bills index (or ASSNAT_SESSION override). */
export function detectCurrentSession(indexHtml: string): { leg: number; session: number } | null {
  const found = [...indexHtml.matchAll(/projets-loi-(\d{2})-(\d)\.html/g)].map((m) => ({ leg: Number(m[1]), session: Number(m[2]) }));
  if (!found.length) return null;
  return found.sort((a, b) => b.leg - a.leg || b.session - a.session)[0];
}

async function legislatureSession(): Promise<{ leg: number; session: number }> {
  if (process.env.ASSNAT_SESSION) {
    const [leg, session] = process.env.ASSNAT_SESSION.split("-").map(Number);
    return { leg, session };
  }
  const detected = detectCurrentSession(await fetchText(`${BASE}/fr/travaux-parlementaires/projets-loi/index.html`));
  if (!detected) throw new Error("Could not detect the current legislature from the National Assembly bills index");
  return detected;
}

export function normalizeQcBill(row: QcListRow, detail: QcDetail | null, leg: number, session: number, isCurrentSession = true): NormalizedRecord {
  const stageStatus = normalizeQuebecStage(row.lastStage);
  // Bills not sanctioned when their legislature/session ended did not become law.
  const status = !isCurrentSession && stageStatus !== "royal_assent" && stageStatus !== "in_force" ? "died_on_order_paper" : stageStatus;
  const events: NormalizedEvent[] = [];
  for (const st of detail?.stages ?? []) {
    st.dates.forEach((d, i) => {
      const at = parseSourceDate(d);
      if (at) events.push({ occurredAt: at, label: st.stage, chamber: "Assemblée nationale", detail: st.votes[i] ?? null, url: row.detailUrl });
    });
  }
  if (detail?.sanctionDate) {
    const at = parseSourceDate(detail.sanctionDate);
    if (at) events.push({ occurredAt: at, label: "Sanction", chamber: "Assemblée nationale", detail: detail.chapter, url: row.detailUrl });
  }
  events.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const inForceDate = detail?.inForceMode ? parseFrenchDate(detail.inForceMode) : null;
  const introducedAt = events.find((e) => /présentation/i.test(e.label))?.occurredAt ?? null;
  const last = events.at(-1)?.occurredAt ?? null;
  const references: NormalizedReference[] = [{ label: "Page officielle du projet de loi (Assemblée nationale)", url: row.detailUrl, kind: "source" }];
  if (row.documentUrl) references.push({ label: status === "royal_assent" ? "Loi sanctionnée (Publications du Québec)" : "Texte du projet de loi", url: row.documentUrl, kind: "bill_text" });
  for (const d of (detail?.documents ?? []).slice(0, 15)) references.push(d);

  const sponsor = detail?.author ? `${detail.author}${detail.authorRole ? ` (${detail.authorRole})` : ""}` : null;
  const bodyText = [
    `Projet de loi n° ${row.number} (${leg}e législature, ${session}e session) : ${row.title}`,
    `Type : ${row.type}. Dernière étape franchie : ${row.lastStage}.`,
    sponsor ? `Auteur : ${sponsor}.` : null,
    events.length ? `Étapes :\n${events.map((e) => `- ${e.occurredAt.toISOString().slice(0, 10)} ${e.label}${e.detail ? ` ${e.detail}` : ""}`).join("\n")}` : null,
    detail?.sanctionDate ? `Date de la sanction : ${detail.sanctionDate}.` : null,
    detail?.chapter ? `Chapitre : ${detail.chapter}.` : null,
    detail?.inForceMode ? `Mode d'entrée en vigueur (selon la source) : ${detail.inForceMode}.` : null,
  ].filter(Boolean).join("\n");

  return {
    externalId: `${leg}-${session}/${row.number}`,
    type: "bill",
    title: `Projet de loi n° ${row.number} : ${row.title}`,
    summary: null,
    bodyText,
    language: "fr",
    jurisdictionCode: "CA-QC",
    institutionName: detail?.authorRole ?? "Assemblée nationale du Québec",
    status,
    statusLabel: `Dernière étape franchie : ${row.lastStage}`,
    sourceUrl: row.detailUrl,
    publishedAt: introducedAt,
    sourceUpdatedAt: last,
    effectiveAt: inForceDate ? parseSourceDate(inForceDate) : null,
    raw: { row, detail, _meta: { fingerprint: sha256(`${row.lastStage}|${row.title}|${row.documentUrl}`) } },
    legislation: {
      legislature: "Assemblée nationale du Québec",
      parliament: leg,
      session,
      billNumber: row.number,
      billType: row.type,
      isGovernmentBill: /gouvernement/i.test(row.type),
      originatingChamber: "Assemblée nationale",
      sponsor,
      stage: row.lastStage,
      status,
      introducedAt,
      passedFirstChamberAt: events.find((e) => /^adoption$/i.test(e.label.trim()))?.occurredAt ?? null,
      royalAssentAt: detail?.sanctionDate ? parseSourceDate(detail.sanctionDate) : null,
      statuteReference: detail?.chapter ? `RLRQ/LQ ${detail.chapter}` : null,
      votes: (detail?.stages ?? []).flatMap((s) => s.votes.map((v) => ({ chamber: "Assemblée nationale", subject: s.stage, result: v }))),
    },
    events,
    references,
  };
}

export const assnatConnector: Connector = {
  sourceId: "qc-assnat-bills",
  async *fetch(ctx) {
    const current = await legislatureSession();
    const extra = (process.env.ASSNAT_PREVIOUS_SESSIONS ?? "43-3").split(",").map((x) => x.trim()).filter(Boolean)
      .map((x) => { const [leg, session] = x.split("-").map(Number); return { leg, session }; })
      .filter((x) => x.leg && x.session && !(x.leg === current.leg && x.session === current.session));
    let fetches = 0;
    for (const { leg, session } of [current, ...extra]) {
      const isCurrent = leg === current.leg && session === current.session;
      const listUrl = `${BASE}/fr/travaux-parlementaires/projets-loi/projets-loi-${leg}-${session}.html`;
      let rows: QcListRow[];
      try {
        rows = parseQcBillList(await fetchText(listUrl));
      } catch (e) {
        if (isCurrent) throw e;
        ctx.reportError({ url: listUrl, message: (e as Error).message });
        continue;
      }
      if (!rows.length) {
        if (isCurrent) throw new Error("No bills parsed from the National Assembly list — page structure may have changed");
        continue;
      }
      ctx.log(`Assemblée nationale ${leg}-${session}${isCurrent ? " (current)" : " (previous)"}: ${rows.length} bills`);
      for (const row of rows) {
        // Bills reinstated from an earlier session link to that session's page; key them by the session listing them.
        const externalId = `${leg}-${session}/${row.number}`;
        try {
          const fp = sha256(`${row.lastStage}|${row.title}|${row.documentUrl}`);
          const prev = ctx.knownHashes.has(externalId) ? ((await ctx.loadRaw(externalId)) as { detail?: QcDetail; _meta?: { fingerprint?: string } } | null) : null;
          let detail = prev?.detail ?? null;
          if ((!detail || prev?._meta?.fingerprint !== fp) && fetches < ctx.limits.maxDetailFetches) {
            fetches++;
            try {
              detail = parseQcBillDetail(await fetchText(row.detailUrl));
            } catch (e) {
              ctx.reportError({ externalId, message: `detail fetch failed: ${(e as Error).message}` });
            }
          }
          yield normalizeQcBill(row, detail, leg, session, isCurrent);
        } catch (e) {
          ctx.reportError({ externalId, message: (e as Error).message });
        }
      }
    }
  },
};
