/**
 * Gouvernement du Québec press releases — official RSS feed of quebec.ca:
 *   https://www.quebec.ca/fil-de-presse.rss
 * Each item carries the full release text and its publishing body (<category>).
 * The feed also carries statements from parliamentary party caucuses ("Aile
 * parlementaire de …"). Those are party communications, not government
 * announcements, so they are excluded rather than presented as government news.
 * Announcements are stored as type 'announcement': they express intent and are
 * never treated as enacted policy or allocated funding.
 */
import { XMLParser } from "fast-xml-parser";
import type { Connector, NormalizedRecord } from "../types";
import { fetchText } from "../http";
import { cleanText, parseSourceDate } from "../util";

export const QC_NEWS_FEED = "https://www.quebec.ca/fil-de-presse.rss";

/** Publishers whose releases are political-party communications, not government. */
const PARTY_PUBLISHER = /aile parlementaire|parti (libéral|québécois|conservateur)|québec solidaire|coalition avenir québec|opposition officielle/i;

export interface QcNewsItem {
  title: string;
  link: string;
  publisher: string | null;
  publishedAt: Date | null;
  text: string;
  /** The feed's own <description> (publisher's teaser). */
  teaser: string | null;
  isMediaAdvisory: boolean;
  isRepost: boolean;
}

function htmlToText(html: string): string {
  return cleanText(
    html
      .replace(/<\/(p|div|li|h\d)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&#0?39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&"),
  );
}

export function parseQcNewsRss(xml: string): { items: QcNewsItem[]; excluded: { title: string; publisher: string | null }[] } {
  const parsed = new XMLParser({ ignoreAttributes: true, cdataPropName: "__cdata", processEntities: true, htmlEntities: true }).parse(xml);
  const raw = parsed?.rss?.channel?.item;
  if (!raw) throw new Error("Quebec news RSS had no items — format may have changed");
  const list = (Array.isArray(raw) ? raw : [raw]) as Record<string, unknown>[];
  const items: QcNewsItem[] = [];
  const excluded: { title: string; publisher: string | null }[] = [];
  for (const it of list) {
    const link = String(it.link ?? "").trim();
    if (!/^https:\/\/www\.quebec\.ca\//.test(link)) continue;
    const cat = it.category;
    const publisher = cleanText(String((Array.isArray(cat) ? cat[0] : cat) ?? "")) || null;
    const title = cleanText(String(it.title ?? "")).replace(/^\/?\s*R\s?E\s?P\s?R\s?I\s?S\s?E\s*--\s*/i, "");
    if (publisher && PARTY_PUBLISHER.test(publisher)) {
      excluded.push({ title, publisher });
      continue;
    }
    const content = it["content:encoded"] as { __cdata?: string } | string | undefined;
    const contentHtml = typeof content === "string" ? content : content?.__cdata ?? "";
    const description = typeof it.description === "string" ? it.description : "";
    items.push({
      title,
      link,
      publisher,
      publishedAt: parseSourceDate(it.pubDate),
      text: htmlToText(contentHtml) || cleanText(description),
      teaser: cleanText(description) || null,
      isMediaAdvisory: /^avis (aux )?m[ée]dias/i.test(title),
      isRepost: /^\/?\s*R\s?E\s?P\s?R\s?I\s?S\s?E/i.test(String(it.title ?? "")),
    });
  }
  return { items, excluded };
}

export const qcNewsConnector: Connector = {
  sourceId: "qc-news",
  async *fetch(ctx) {
    const { items, excluded } = parseQcNewsRss(await fetchText(QC_NEWS_FEED, { accept: "application/rss+xml, application/xml" }));
    ctx.log(`Québec RSS: ${items.length} government releases, ${excluded.length} party statements excluded`);
    for (const i of items) {
      try {
        const record: NormalizedRecord = {
          externalId: i.link,
          type: "announcement",
          title: i.title,
          summary: i.teaser,
          bodyText: i.text.slice(0, 30000) || null,
          language: "fr",
          jurisdictionCode: "CA-QC",
          institutionName: i.publisher,
          status: "published",
          statusLabel: i.isMediaAdvisory ? "Avis aux médias — Gouvernement du Québec" : "Communiqué — Gouvernement du Québec",
          sourceUrl: i.link,
          publishedAt: i.publishedAt,
          raw: { item: { ...i, publishedAt: i.publishedAt?.toISOString() ?? null } },
          references: [{ label: "Québec.ca — Fil de presse", url: i.link, kind: "source" }],
        };
        yield record;
      } catch (err) {
        ctx.reportError({ externalId: i.link, message: (err as Error).message });
      }
    }
  },
};
