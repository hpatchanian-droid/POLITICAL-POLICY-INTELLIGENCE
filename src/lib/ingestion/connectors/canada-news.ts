/**
 * Government of Canada news (Canada.ca news API, official JSON):
 *   https://api.io.canada.ca/io-server/gc/news/en/v2?type=newsreleases&sort=publishedDate&orderBy=desc&pick=N&format=json
 * Article pages are fetched once (for department, type and full text) and reused thereafter.
 * Announcements are stored as type 'announcement' — they express intent and are
 * never treated as enacted policy or allocated funding.
 */
import * as cheerio from "cheerio";
import { z } from "zod";
import { fetchJson, fetchText } from "../http";
import type { Connector, NormalizedRecord } from "../types";
import { cleanText, parseSourceDate } from "../util";

const Feed = z.object({
  feed: z.object({
    entry: z.array(z.object({
      link: z.string().url(),
      title: z.string(),
      teaser: z.string().optional().default(""),
      publishedDate: z.string(),
    })).default([]),
  }),
});

const TYPES = [
  { key: "newsreleases", label: "News release" },
  { key: "backgrounders", label: "Backgrounder" },
  { key: "statements", label: "Statement" },
];

/** Validates a feed response from the Canada.ca news API and returns its entries. */
export function parseFeed(json: unknown): z.infer<typeof Feed>["feed"]["entry"] {
  const parsed = Feed.safeParse(json);
  if (!parsed.success) throw new Error(`unexpected feed shape: ${parsed.error.issues[0]?.message}`);
  return parsed.data.feed.entry;
}

export function parseArticle(html: string) {
  const $ = cheerio.load(html);
  const meta = (n: string) => $(`meta[name="${n}"]`).attr("content")?.trim() || null;
  const main = $("main").first().clone();
  main.find("script, style, nav, .pagedetails, #wb-dtmd, .gc-pg-hlpfl, aside").remove();
  return {
    department: meta("dcterms.creator"),
    docType: meta("dcterms.type"),
    keywords: meta("keywords"),
    body: cleanText(main.text()).slice(0, 30000),
  };
}

export const canadaNewsConnector: Connector = {
  sourceId: "ca-news",
  async *fetch(ctx) {
    const pick = Number(process.env.CANADA_NEWS_PICK ?? 60);
    let articleFetches = 0;
    let anyOk = false;
    for (const t of TYPES) {
      const url = `https://api.io.canada.ca/io-server/gc/news/en/v2?type=${t.key}&sort=publishedDate&orderBy=desc&pick=${pick}&format=json`;
      let entries: z.infer<typeof Feed>["feed"]["entry"];
      try {
        entries = parseFeed(await fetchJson(url));
        anyOk = true;
      } catch (e) {
        ctx.reportError({ url, message: (e as Error).message });
        continue;
      }
      for (const e of entries) {
        if (!/^https:\/\/www\.canada\.ca\//.test(e.link)) continue;
        try {
          let article: ReturnType<typeof parseArticle> | null = null;
          if (ctx.knownHashes.has(e.link)) {
            const raw = (await ctx.loadRaw(e.link)) as { article?: ReturnType<typeof parseArticle> } | null;
            article = raw?.article ?? null;
          }
          if (!article && articleFetches < ctx.limits.maxDetailFetches) {
            articleFetches++;
            try {
              article = parseArticle(await fetchText(e.link));
            } catch (err) {
              ctx.reportError({ externalId: e.link, message: `article fetch failed (teaser used): ${(err as Error).message}` });
            }
          }
          const dept = article?.department ?? /canada\.ca\/en\/([^/]+)\/news/.exec(e.link)?.[1]?.replace(/-/g, " ") ?? null;
          const record: NormalizedRecord = {
            externalId: e.link,
            type: "announcement",
            title: cleanText(e.title),
            summary: cleanText(e.teaser) || null,
            bodyText: article?.body || cleanText(e.teaser) || null,
            language: "en",
            jurisdictionCode: "CA",
            institutionName: dept ? dept.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bOf\b|\bAnd\b|\bThe\b|\bFor\b/g, (w) => w.toLowerCase()) : null,
            status: "published",
            statusLabel: `${t.label} — Government of Canada`,
            sourceUrl: e.link,
            publishedAt: parseSourceDate(e.publishedDate),
            raw: { entry: e, feedType: t.key, article },
            references: [{ label: `Canada.ca — ${t.label}`, url: e.link, kind: "source" }],
          };
          yield record;
        } catch (err) {
          ctx.reportError({ externalId: e.link, message: (err as Error).message });
        }
      }
    }
    if (!anyOk) throw new Error("All Canada.ca news feeds failed");
  },
};
