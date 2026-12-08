/**
 * LEGISinfo connector (Parliament of Canada). Official JSON exports:
 *   list:   https://www.parl.ca/legisinfo/en/bills/json[?parlsession=45-1]
 *   detail: https://www.parl.ca/legisinfo/en/bill/{parl}-{session}/{code}/json
 * Detail (stages, events, votes, publications) is fetched only for bills whose
 * list-level fingerprint changed, keeping load on parl.ca low.
 */
import { z } from "zod";
import { fetchJson } from "../http";
import type { Connector, NormalizedEvent, NormalizedRecord, NormalizedReference } from "../types";
import { cleanText, parseSourceDate, sha256, stableStringify } from "../util";
import { normalizeFederalStatus } from "../../legislation/status";

const BASE = "https://www.parl.ca/legisinfo/en";

const ListBill = z.object({
  Id: z.number(),
  NumberCode: z.string(),
  LongTitleEn: z.string(),
  LongTitleFr: z.string().nullable().optional(),
  ShortTitleEn: z.string().nullable().optional(),
  StatusNameEn: z.string().nullable(),
  ParliamentNumber: z.number(),
  SessionNumber: z.number(),
  BillDocumentTypeNameEn: z.string().nullable().optional(),
  IsHouseBill: z.boolean(),
  IsSenateBill: z.boolean(),
  IsSessionOngoing: z.boolean().optional(),
  ReceivedRoyalAssent: z.boolean().optional(),
  LatestCompletedMajorStageNameWithChamberSuffix: z.string().nullable().optional(),
  SponsorPersonName: z.string().nullable().optional(),
  SponsorAffiliationTitleEn: z.string().nullable().optional(),
  PassedHouseFirstReadingDateTime: z.string().nullable().optional(),
  PassedHouseThirdReadingDateTime: z.string().nullable().optional(),
  PassedSenateFirstReadingDateTime: z.string().nullable().optional(),
  PassedSenateThirdReadingDateTime: z.string().nullable().optional(),
  ReceivedRoyalAssentDateTime: z.string().nullable().optional(),
  LatestBillEventDateTime: z.string().nullable().optional(),
  ShortLegislativeSummaryEn: z.string().nullable().optional(),
  StatuteYear: z.number().nullable().optional(),
  StatuteChapter: z.number().nullable().optional(),
}).passthrough();
type ListBill = z.infer<typeof ListBill>;

type Detail = Record<string, unknown> & {
  BillStages?: {
    HouseBillStages?: Stage[];
    SenateBillStages?: Stage[];
    RoyalAssent?: Stage[];
  };
  HouseVoteDetails?: Vote[] | null;
  SenateVoteDetails?: Vote[] | null;
  Publications?: { PublicationTypeNameEn?: string }[] | null;
  WebReferences?: { TitleEn?: string; UrlEn?: string }[] | null;
  ShortLegislativeSummaryEn?: string | null;
};
type Stage = {
  BillStageNameEn?: string;
  SignificantEvents?: { EventNameEn?: string; EventDateTime?: string; AdditionalInformationEn?: string | null }[];
  Sittings?: { NameEn?: string; Date?: string }[];
};
type Vote = {
  DivisionNumber?: number; DivisionSubjectEn?: string; DivisionVotesYeas?: number; DivisionVotesNays?: number;
  DivisionVotePaired?: number; DecisionResultNameEn?: string; DecisionDateTime?: string;
};

function fingerprint(b: ListBill): string {
  return sha256(stableStringify({
    s: b.StatusNameEn, st: b.LatestCompletedMajorStageNameWithChamberSuffix, e: b.LatestBillEventDateTime,
    h1: b.PassedHouseFirstReadingDateTime, h3: b.PassedHouseThirdReadingDateTime, s1: b.PassedSenateFirstReadingDateTime,
    s3: b.PassedSenateThirdReadingDateTime, ra: b.ReceivedRoyalAssentDateTime, t: b.LongTitleEn, sum: b.ShortLegislativeSummaryEn,
  }));
}

const PUBLICATION_SLUGS: Record<string, string> = {
  "first reading": "first-reading",
  "third reading": "third-reading",
  "royal assent": "royal-assent",
};

export function normalizeBill(b: ListBill, detail: Detail | null): NormalizedRecord {
  const session = `${b.ParliamentNumber}-${b.SessionNumber}`;
  const pageUrl = `${BASE}/bill/${session}/${b.NumberCode}`;
  const isGov = /government/i.test(b.BillDocumentTypeNameEn ?? "");
  const status = normalizeFederalStatus({
    statusName: b.StatusNameEn ?? "", isHouseBill: b.IsHouseBill,
    isSessionOngoing: b.IsSessionOngoing, receivedRoyalAssent: b.ReceivedRoyalAssent,
  });
  const origin = b.IsHouseBill ? "House of Commons" : "Senate";
  const introducedAt = parseSourceDate(b.IsHouseBill ? b.PassedHouseFirstReadingDateTime : b.PassedSenateFirstReadingDateTime);
  const passedFirst = parseSourceDate(b.IsHouseBill ? b.PassedHouseThirdReadingDateTime : b.PassedSenateThirdReadingDateTime);
  const passedSecond = parseSourceDate(b.IsHouseBill ? b.PassedSenateThirdReadingDateTime : b.PassedHouseThirdReadingDateTime);
  const royalAssentAt = parseSourceDate(b.ReceivedRoyalAssentDateTime);

  const events: NormalizedEvent[] = [];
  const pushStages = (stages: Stage[] | undefined, chamber: string) => {
    for (const st of stages ?? []) {
      for (const ev of st.SignificantEvents ?? []) {
        const at = parseSourceDate(ev.EventDateTime);
        if (at && ev.EventNameEn) {
          events.push({ occurredAt: at, label: ev.EventNameEn, chamber, detail: cleanText(ev.AdditionalInformationEn) || null, url: pageUrl });
        }
      }
    }
  };
  pushStages(detail?.BillStages?.HouseBillStages, "House of Commons");
  pushStages(detail?.BillStages?.SenateBillStages, "Senate");
  for (const ra of detail?.BillStages?.RoyalAssent ?? []) {
    for (const s of ra.Sittings ?? []) {
      const at = parseSourceDate(s.Date);
      if (at) events.push({ occurredAt: at, label: "Royal assent", chamber: "Senate", url: pageUrl });
    }
  }
  if (!detail) {
    // Without detail, fall back to the milestone dates in the list export.
    const milestones: [string | null | undefined, string, string][] = [
      [b.PassedHouseFirstReadingDateTime, "First reading", "House of Commons"],
      [b.PassedHouseThirdReadingDateTime, "Third reading", "House of Commons"],
      [b.PassedSenateFirstReadingDateTime, "First reading", "Senate"],
      [b.PassedSenateThirdReadingDateTime, "Third reading", "Senate"],
      [b.ReceivedRoyalAssentDateTime, "Royal assent", "Senate"],
    ];
    for (const [d, label, chamber] of milestones) {
      const at = parseSourceDate(d);
      if (at) events.push({ occurredAt: at, label, chamber, url: pageUrl });
    }
  }
  events.sort((a, b2) => a.occurredAt.getTime() - b2.occurredAt.getTime());

  const votes = [
    ...(detail?.HouseVoteDetails ?? []).map((v) => ({ ...v, chamber: "House of Commons" })),
    ...(detail?.SenateVoteDetails ?? []).map((v) => ({ ...v, chamber: "Senate" })),
  ].map((v) => ({
    chamber: v.chamber,
    division: v.DivisionNumber ?? null,
    subject: v.DivisionSubjectEn ?? null,
    yeas: v.DivisionVotesYeas ?? null,
    nays: v.DivisionVotesNays ?? null,
    paired: v.DivisionVotePaired ?? null,
    result: v.DecisionResultNameEn ?? null,
    date: parseSourceDate(v.DecisionDateTime)?.toISOString() ?? null,
    url: v.chamber === "House of Commons" && v.DivisionNumber
      ? `https://www.ourcommons.ca/members/en/votes/${b.ParliamentNumber}/${b.SessionNumber}/${v.DivisionNumber}`
      : null,
  }));

  const references: NormalizedReference[] = [{ label: "LEGISinfo bill page", url: pageUrl, kind: "source" }];
  for (const p of detail?.Publications ?? []) {
    const slug = PUBLICATION_SLUGS[(p.PublicationTypeNameEn ?? "").toLowerCase()];
    if (slug) {
      references.push({
        label: `Bill text — ${p.PublicationTypeNameEn}`,
        url: `https://www.parl.ca/DocumentViewer/en/${session}/bill/${b.NumberCode}/${slug}`,
        kind: "bill_text",
      });
    }
  }
  for (const w of detail?.WebReferences ?? []) {
    if (w.UrlEn && /^https:\/\//.test(w.UrlEn) && w.TitleEn) references.push({ label: w.TitleEn, url: w.UrlEn, kind: "related" });
  }

  const summary = cleanText(detail?.ShortLegislativeSummaryEn ?? b.ShortLegislativeSummaryEn) || null;
  const titleCore = b.ShortTitleEn?.trim() ? `${b.ShortTitleEn.trim()} (${b.LongTitleEn})` : b.LongTitleEn;
  const sponsor = b.SponsorPersonName?.trim() ? b.SponsorPersonName.trim() : null;
  const lastActivity = [...events.map((e) => e.occurredAt), introducedAt, royalAssentAt].filter(Boolean).sort((x, y) => y!.getTime() - x!.getTime())[0] ?? null;
  const statute = b.StatuteYear && b.StatuteChapter ? `S.C. ${b.StatuteYear}, c. ${b.StatuteChapter}` : null;

  const bodyText = [
    `Bill ${b.NumberCode} (${session}): ${b.LongTitleEn}`,
    b.ShortTitleEn ? `Short title: ${b.ShortTitleEn}` : null,
    `Bill type: ${b.BillDocumentTypeNameEn ?? "unknown"}. Originating chamber: ${origin}.`,
    sponsor ? `Sponsor: ${sponsor}${b.SponsorAffiliationTitleEn ? `, ${b.SponsorAffiliationTitleEn}` : ""}.` : null,
    `Current status (LEGISinfo): ${b.StatusNameEn ?? "unknown"}.`,
    b.LatestCompletedMajorStageNameWithChamberSuffix ? `Latest completed major stage: ${b.LatestCompletedMajorStageNameWithChamberSuffix}.` : null,
    royalAssentAt ? `Royal assent received on ${royalAssentAt.toISOString().slice(0, 10)}${statute ? ` (${statute})` : ""}.` : null,
    events.length ? `Legislative events:\n${events.map((e) => `- ${e.occurredAt.toISOString().slice(0, 10)} ${e.chamber}: ${e.label}`).join("\n")}` : null,
    votes.length ? `Recorded votes:\n${votes.map((v) => `- ${v.chamber} division ${v.division}: ${v.subject} — ${v.result} (yeas ${v.yeas}, nays ${v.nays})`).join("\n")}` : null,
    summary ? `Legislative summary (Library of Parliament):\n${summary}` : null,
  ].filter(Boolean).join("\n");

  return {
    externalId: `${session}/${b.NumberCode}`,
    type: "bill",
    title: `Bill ${b.NumberCode}: ${titleCore}`,
    titleAlt: b.LongTitleFr ? `Projet de loi ${b.NumberCode} : ${b.LongTitleFr}` : null,
    summary,
    bodyText,
    language: "en",
    jurisdictionCode: "CA",
    institutionName: b.SponsorAffiliationTitleEn?.trim() || origin,
    status,
    statusLabel: b.StatusNameEn ?? null,
    sourceUrl: pageUrl,
    publishedAt: introducedAt,
    sourceUpdatedAt: lastActivity,
    raw: { list: b, detail, _meta: { fingerprint: fingerprint(b), detailFetched: !!detail } },
    legislation: {
      legislature: "Parliament of Canada",
      parliament: b.ParliamentNumber,
      session: b.SessionNumber,
      billNumber: b.NumberCode,
      billType: b.BillDocumentTypeNameEn ?? null,
      isGovernmentBill: isGov,
      originatingChamber: origin,
      sponsor: sponsor ? `${sponsor}${b.SponsorAffiliationTitleEn ? ` (${b.SponsorAffiliationTitleEn})` : ""}` : null,
      stage: b.LatestCompletedMajorStageNameWithChamberSuffix ?? null,
      status,
      introducedAt,
      passedFirstChamberAt: passedFirst,
      passedSecondChamberAt: passedSecond,
      royalAssentAt,
      statuteReference: statute,
      votes,
    },
    events,
    references,
  };
}

export const legisinfoConnector: Connector = {
  sourceId: "ca-legisinfo",
  async *fetch(ctx) {
    const session = process.env.LEGISINFO_SESSION; // e.g. "45-1"; default = current session
    const url = `${BASE}/bills/json${session ? `?parlsession=${encodeURIComponent(session)}` : ""}`;
    const data = await fetchJson<unknown>(url, { timeoutMs: 60000 });
    const parsed = z.array(z.unknown()).safeParse(data);
    if (!parsed.success || parsed.data.length === 0) throw new Error("LEGISinfo list export was empty or not an array — format may have changed");
    ctx.log(`LEGISinfo: ${parsed.data.length} bills in export`);

    let detailFetches = 0;
    for (const item of parsed.data) {
      const b = ListBill.safeParse(item);
      if (!b.success) {
        ctx.reportError({ url, message: `invalid bill record: ${b.error.issues[0]?.path.join(".")} ${b.error.issues[0]?.message}` });
        continue;
      }
      const bill = b.data;
      const externalId = `${bill.ParliamentNumber}-${bill.SessionNumber}/${bill.NumberCode}`;
      const fp = fingerprint(bill);
      let detail: Detail | null = null;
      const prev = ctx.knownHashes.has(externalId) ? ((await ctx.loadRaw(externalId)) as { detail?: Detail; _meta?: { fingerprint?: string } } | null) : null;
      const prevDetail = prev?.detail ?? null;
      const needDetail = !prevDetail || prev?._meta?.fingerprint !== fp;
      if (needDetail && detailFetches < ctx.limits.maxDetailFetches) {
        detailFetches++;
        try {
          const durl = `${BASE}/bill/${bill.ParliamentNumber}-${bill.SessionNumber}/${bill.NumberCode}/json`;
          const d = await fetchJson<unknown>(durl);
          detail = (Array.isArray(d) ? d[0] : d) as Detail;
        } catch (e) {
          ctx.reportError({ externalId, message: `detail fetch failed: ${(e as Error).message}` });
          detail = prevDetail;
        }
      } else {
        detail = prevDetail;
      }
      yield normalizeBill(bill, detail);
    }
    ctx.log(`LEGISinfo: fetched ${detailFetches} bill detail records`);
  },
};
