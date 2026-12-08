/**
 * Canada Gazette connectors (official RSS → issue index → item pages).
 *   Part I  — proposed regulations, government notices, consultations, commission decisions, orders in council.
 *   Part II — registered (final) regulations (SOR) and statutory instruments (SI), incl. coming-into-force orders.
 * Item pages are fetched once (published Gazette text does not change) and reused from storage afterwards.
 */
import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
import { fetchText } from "../http";
import type { Connector, ConnectorContext, NormalizedRecord } from "../types";
import { addDays, cleanText, parseSourceDate } from "../util";
import type { DevelopmentType } from "../../taxonomy";

const MAX_BODY = 40000;

interface Issue { title: string; link: string; date: string }

export async function readGazetteRss(url: string): Promise<Issue[]> {
  const xml = await fetchText(url, { accept: "application/rss+xml, application/xml" });
  const parsed = new XMLParser({ ignoreAttributes: true }).parse(xml);
  const items = parsed?.rss?.channel?.item;
  if (!items) throw new Error("Gazette RSS had no items — format may have changed");
  const list = (Array.isArray(items) ? items : [items]) as { title: string; link: string; pubDate: string }[];
  return list
    .filter((i) => typeof i.link === "string" && /\/html\/index-eng\.html$/.test(i.link))
    .map((i) => ({ title: String(i.title), link: i.link, date: /(\d{4}-\d{2}-\d{2})/.exec(i.link)?.[1] ?? new Date(i.pubDate).toISOString().slice(0, 10) }));
}

const EN_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
export function parseEnglishDate(s: string): string | null {
  const m = /(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})/i.exec(s.replace(/ /g, " "));
  if (!m) return null;
  return `${m[3]}-${String(EN_MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

/** Derives a comment deadline from official wording. Returns the derivation for transparency. */
export function extractCommentPeriod(text: string, issueDate: string): { days: number | null; deadline: string | null; basis: string | null } {
  const t = text.replace(/\s+/g, " ");
  const within = /within (\d{1,3}) days after the date of publication of this notice/i.exec(t);
  if (within) {
    const days = Number(within[1]);
    return { days, deadline: addDays(issueDate, days), basis: within[0] };
  }
  const noLater = /(?:no later than|not later than|on or before|by)\s+((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4})/i.exec(t);
  if (noLater && /comment|submi|representation|consultation/i.test(t.slice(Math.max(0, noLater.index - 300), noLater.index + 50))) {
    const deadline = parseEnglishDate(noLater[1]);
    if (deadline) return { days: null, deadline, basis: noLater[0] };
  }
  return { days: null, deadline: null, basis: null };
}

function deadlineDate(iso: string | null): Date | null {
  return iso ? parseSourceDate(`${iso}T23:59:00`) : null;
}

const oneLine = (s: string) => cleanText(s).replace(/\s+/g, " ").trim();

function text($el: { text(): string }): string {
  return cleanText($el.text());
}

interface IndexEntry { section: string; department: string | null; subject: string | null; label: string; url: string }

export function parsePart1Index(html: string, baseUrl: string): IndexEntry[] {
  const $ = cheerio.load(html);
  const main = $("main").first();
  const out: IndexEntry[] = [];
  let section = "", department: string | null = null, subject: string | null = null;
  main.find("h2, h3, h4, a").each((_, el) => {
    const tag = (el as { tagName?: string }).tagName?.toLowerCase();
    const t = cleanText($(el).text());
    if (tag === "h2") { section = t; department = null; subject = null; }
    else if (tag === "h3") { department = t; subject = null; }
    else if (tag === "h4") { subject = t; }
    else if (tag === "a") {
      const href = $(el).attr("href");
      if (!href || href.startsWith("#") || /^https?:/.test(href) && !href.includes("gazette.gc.ca")) return;
      if ($(el).closest("h2, h3, h4").length) return; // section-heading links point to whole pages, not to a notice
      if (!section || /footnote|supplement/i.test(section)) return;
      out.push({ section, department, subject, label: t, url: new URL(href, baseUrl).toString() });
    }
  });
  return out;
}

function part1Type(section: string, label: string, body: string): DevelopmentType | null {
  const s = section.toLowerCase();
  if (s.includes("miscellaneous")) return null; // private-sector notices (e.g. letters patent) — not government developments
  if (s.includes("proposed regulation")) return "regulation_proposed";
  if (/consultation/i.test(label) || /public consultation|submit (their )?comments|make representations/i.test(body.slice(0, 4000))) return "consultation";
  if (s.includes("orders in council")) return "order";
  if (s.includes("commission")) return /decision|finding|order/i.test(label) ? "order" : "notice";
  return "notice";
}

/** Extracts the text of one notice on a multi-notice page, from its anchor to the next anchored heading. */
export function extractAnchoredSection(html: string, anchor: string | null): string {
  const $ = cheerio.load(html);
  if (!anchor) return text($("main").first());
  const start = $(`#${anchor.replace(/[^\w-]/g, "")}`).first();
  if (!start.length) return "";
  const parts = [text(start)];
  let node = start.next();
  while (node.length && !(node.is("h2[id], h3[id]") && node.attr("id") !== anchor)) {
    parts.push(text(node));
    node = node.next();
  }
  return parts.filter(Boolean).join("\n");
}

async function cachedPage(ctx: ConnectorContext, externalId: string, url: string, cache: Map<string, string>): Promise<{ body: string; reused: boolean }> {
  if (ctx.knownHashes.has(externalId)) {
    const raw = (await ctx.loadRaw(externalId)) as { pageText?: string } | null;
    if (raw?.pageText) return { body: raw.pageText, reused: true };
  }
  const pageUrl = url.split("#")[0];
  let html = cache.get(pageUrl);
  if (html === undefined) {
    html = await fetchText(pageUrl);
    cache.set(pageUrl, html);
  }
  const anchor = url.includes("#") ? url.split("#")[1] : null;
  return { body: extractAnchoredSection(html, anchor).slice(0, MAX_BODY), reused: false };
}

const issuesToRead = (part: string) => Number(process.env[`GAZETTE_${part}_ISSUES`] ?? 6);

export const gazettePart1Connector: Connector = {
  sourceId: "ca-gazette-p1",
  async *fetch(ctx) {
    const issues = (await readGazetteRss("https://gazette.gc.ca/rss/p1-eng.xml")).slice(0, issuesToRead("P1"));
    if (!issues.length) throw new Error("No regular Part I issues found in RSS");
    for (const issue of issues) {
      let entries: IndexEntry[];
      try {
        entries = parsePart1Index(await fetchText(issue.link), issue.link);
      } catch (e) {
        ctx.reportError({ url: issue.link, message: `issue index failed: ${(e as Error).message}` });
        continue;
      }
      ctx.log(`Gazette I ${issue.date}: ${entries.length} index entries`);
      const pageCache = new Map<string, string>();
      for (const en of entries) {
        if (/miscellaneous/i.test(en.section)) continue;
        try {
          const { body } = await cachedPage(ctx, en.url, en.url, pageCache);
          const type = part1Type(en.section, en.label, body);
          if (!type) continue;
          const genericLabel = en.label.length < 45 && (en.subject || en.department);
          const title = genericLabel ? `${en.subject ?? en.department} — ${en.label}` : en.label;
          const period = type === "regulation_proposed" || type === "consultation" ? extractCommentPeriod(body, issue.date) : { days: null, deadline: null, basis: null };
          const record: NormalizedRecord = {
            externalId: en.url,
            type,
            title,
            summary: null,
            bodyText: body || null,
            language: "en",
            jurisdictionCode: "CA",
            institutionName: en.department,
            status: type === "regulation_proposed" ? "proposed" : type === "consultation" ? "open_consultation" : "published",
            statusLabel: type === "regulation_proposed" ? "Proposed — published for comment (Canada Gazette, Part I)" : `Published in Canada Gazette, Part I — ${en.section}`,
            sourceUrl: en.url,
            publishedAt: parseSourceDate(issue.date),
            deadlineAt: deadlineDate(period.deadline),
            raw: { issue, entry: en, pageText: body, commentPeriodBasis: period.basis },
            regulatory: {
              publication: "Canada Gazette, Part I",
              issueDate: issue.date,
              section: en.section,
              enablingAct: en.subject,
              commentPeriodDays: period.days,
              commentDeadline: period.deadline,
            },
            references: [{ label: `Canada Gazette, Part I — ${issue.title.replace(/^Canada Gazette - Part I,\s*/, "")}`, url: issue.link, kind: "publication" }],
          };
          yield record;
        } catch (e) {
          ctx.reportError({ externalId: en.url, message: (e as Error).message });
        }
      }
    }
  },
};

interface Part2Entry { label: string; act: string | null; registration: string | null; registeredOn: string | null; url: string }

export function parsePart2Index(html: string, baseUrl: string): Part2Entry[] {
  const $ = cheerio.load(html);
  const out: Part2Entry[] = [];
  $("main li").each((_, li) => {
    const a = $(li).find("a").first();
    const href = a.attr("href");
    if (!href || !/(sor-dors|si-tr)\d+/.test(href)) return;
    const aHtml = a.html() ?? "";
    const [namePart, actPart] = aHtml.split(/<br\s*\/?>/i);
    const liText = cleanText($(li).text());
    const reg = /\b(SOR|SI)\/\d{4}-\d+/.exec(liText)?.[0] ?? null;
    const dm = /\b(\d{2})\/(\d{2})\/(\d{2})\b/.exec(liText);
    out.push({
      label: oneLine(namePart),
      act: actPart ? oneLine(actPart) : null,
      registration: reg,
      registeredOn: dm ? `20${dm[3]}-${dm[2]}-${dm[1]}` : null,
      url: new URL(href, baseUrl).toString(),
    });
  });
  return out;
}

/** "Order Fixing December 13, 2026 as the Day on Which …" → 2026-12-13 */
export function comingIntoForceDate(label: string): string | null {
  if (!/order fixing/i.test(label)) return null;
  return parseEnglishDate(label);
}

export const gazettePart2Connector: Connector = {
  sourceId: "ca-gazette-p2",
  async *fetch(ctx) {
    const issues = (await readGazetteRss("https://gazette.gc.ca/rss/p2-eng.xml")).slice(0, issuesToRead("P2"));
    if (!issues.length) throw new Error("No regular Part II issues found in RSS");
    for (const issue of issues) {
      let entries: Part2Entry[];
      try {
        entries = parsePart2Index(await fetchText(issue.link), issue.link);
      } catch (e) {
        ctx.reportError({ url: issue.link, message: `issue index failed: ${(e as Error).message}` });
        continue;
      }
      ctx.log(`Gazette II ${issue.date}: ${entries.length} instruments`);
      for (const en of entries) {
        try {
          const { body } = await cachedPage(ctx, en.url, en.url, new Map());
          const cif = comingIntoForceDate(en.label);
          const isSor = en.registration?.startsWith("SOR");
          const record: NormalizedRecord = {
            externalId: en.url,
            type: isSor ? "regulation_final" : "order",
            title: en.registration ? `${en.label} (${en.registration})` : en.label,
            summary: null,
            bodyText: body || null,
            language: "en",
            jurisdictionCode: "CA",
            institutionName: /Sponsoring agency\s+(.{3,120}?)\s+(?:REGULATORY|Regulatory|$)/.exec(body)?.[1]?.trim() ?? null,
            status: isSor ? "registered" : cif ? "coming_into_force_order" : "registered",
            statusLabel: isSor ? `Registered regulation ${en.registration ?? ""} — Canada Gazette, Part II`.trim() : `Statutory instrument ${en.registration ?? ""} — Canada Gazette, Part II`.trim(),
            sourceUrl: en.url,
            publishedAt: parseSourceDate(issue.date),
            sourceUpdatedAt: en.registeredOn ? parseSourceDate(en.registeredOn) : null,
            effectiveAt: cif ? parseSourceDate(cif) : null,
            raw: { issue, entry: en, pageText: body },
            regulatory: {
              publication: "Canada Gazette, Part II",
              issueDate: issue.date,
              section: isSor ? "Regulations (SOR)" : "Statutory instruments (SI)",
              enablingAct: en.act,
              registrationNumber: en.registration,
            },
            references: [{ label: `Canada Gazette, Part II — ${issue.title.replace(/^Canada Gazette - Part II,\s*/, "")}`, url: issue.link, kind: "publication" }],
          };
          yield record;
        } catch (e) {
          ctx.reportError({ externalId: en.url, message: (e as Error).message });
        }
      }
    }
  },
};
