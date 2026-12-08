import { describe, expect, it } from "vitest";
import { decodeBody } from "@/lib/ingestion/http";
import { comingIntoForceDate, extractAnchoredSection, extractCommentPeriod, parsePart1Index, parsePart2Index } from "@/lib/ingestion/connectors/gazette";
import { detectCurrentSession, normalizeQcBill, parseQcBillDetail, parseQcBillList } from "@/lib/ingestion/connectors/assnat";
import { normalizeBill } from "@/lib/ingestion/connectors/legisinfo";
import { fixture, fixtureBytes } from "./helpers";

// Fixtures are real pages saved from the official sites on 2026-12-08.
const html = (name: string) => decodeBody(fixtureBytes(name), "text/html; charset=UTF-8");

describe("Canada Gazette, Part I", () => {
  const base = "https://gazette.gc.ca/rp-pr/p1/2026/2026-11-14/html/index-eng.html";
  const entries = parsePart1Index(html("gazette-p1-index.html"), base);

  it("extracts notice entries with section, department and absolute URLs", () => {
    expect(entries.length).toBeGreaterThan(10);
    for (const e of entries) {
      expect(e.url).toMatch(/^https:\/\/gazette\.gc\.ca\//);
      expect(e.section).toBeTruthy();
      expect(e.label.length).toBeGreaterThan(2);
    }
    expect(entries.some((e) => e.section === "Proposed regulations")).toBe(true);
  });

  it("does not turn section-heading links into records", () => {
    expect(entries.find((e) => e.label === e.section)).toBeUndefined();
  });

  it("decodes typographic apostrophes correctly despite a stray invalid byte in the page", () => {
    const labels = entries.map((e) => `${e.label} ${e.subject ?? ""}`).join(" ");
    expect(labels).not.toMatch(/â€/);
  });

  it("derives the comment deadline from the stated period and publication date", () => {
    const text = extractAnchoredSection(html("gazette-p1-reg.html"), null);
    expect(text.length).toBeGreaterThan(1000);
    const c = extractCommentPeriod(text, "2026-11-14");
    expect(c.days).toBe(30);
    expect(c.deadline).toBe("2026-12-14");
    expect(c.basis).toMatch(/within 30 days after the date of publication/);
  });

  it("parses explicit 'no later than' deadlines only in a comment context", () => {
    expect(extractCommentPeriod("Interested persons may submit comments no later than January 15, 2027.", "2026-12-01").deadline).toBe("2027-01-15");
    expect(extractCommentPeriod("The by-law was made by January 15, 2027 at the meeting.", "2026-12-01").deadline).toBeNull();
  });
});

describe("Canada Gazette, Part II", () => {
  const entries = parsePart2Index(html("gazette-p2-index.html"), "https://gazette.gc.ca/rp-pr/p2/2026/2026-12-02/html/index-eng.html");
  it("extracts registration numbers, dates, enabling acts and single-line labels", () => {
    expect(entries.length).toBeGreaterThan(5);
    for (const e of entries) {
      expect(e.registration).toMatch(/^(SOR|SI)\/\d{4}-\d+$/);
      expect(e.registeredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.label).not.toMatch(/\n/);
      if (e.act) expect(e.act).not.toMatch(/\n/);
    }
  });
  it("reads coming-into-force dates only from orders fixing a day", () => {
    expect(comingIntoForceDate("Order Fixing December 13, 2026 as the Day on Which the Act Comes into Force")).toBe("2026-12-13");
    expect(comingIntoForceDate("Regulations Amending the Explosives Regulations, December 13, 2026")).toBeNull();
  });
});

describe("Assemblée nationale du Québec", () => {
  it("parses the bill list", () => {
    const rows = parseQcBillList(html("assnat-list.html"));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].detailUrl).toMatch(/^https:\/\/www\.assnat\.qc\.ca\/fr\/travaux-parlementaires\/projets-loi\/projet-loi-\d+-\d+-\d+\.html$/);
    expect(rows[0].title).toMatch(/^Loi/);
  });

  it("detects the current legislature and session", () => {
    const s = detectCurrentSession(html("assnat-index.html"));
    expect(s?.leg).toBeGreaterThanOrEqual(43);
  });

  it("parses a sanctioned bill: current author after a change, stages, assent and chapter", () => {
    const d = parseQcBillDetail(html("assnat-detail.html"));
    expect(d.author).toBe("Blouin, Catherine");
    expect(d.authorRole).toBe("Ministre de la Famille");
    expect(d.stages[0].stage).toBe("Présentation");
    expect(d.stages[0].dates[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(d.sanctionDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(d.chapter).toMatch(/^\d{4}, chapitre \d+$/);
  });

  it("marks unsanctioned bills of a previous session as died on the order paper", () => {
    const row = { number: "99", title: "Loi test", type: "Public du gouvernement", lastStage: "Adoption du principe", detailUrl: "https://www.assnat.qc.ca/fr/x.html", documentUrl: null };
    expect(normalizeQcBill(row, null, 43, 3, false).status).toBe("died_on_order_paper");
    expect(normalizeQcBill(row, null, 44, 1, true).status).toBe("in_committee");
  });
});

describe("LEGISinfo", () => {
  const list = JSON.parse(fixture("legisinfo-list.json")) as { NumberCode: string }[];
  const detailRaw = JSON.parse(fixture("legisinfo-c15.json"));
  const detail = Array.isArray(detailRaw) ? detailRaw[0] : detailRaw;

  it("normalizes a bill with Royal Assent, events, votes and official document links", () => {
    const r = normalizeBill(list.find((b) => b.NumberCode === "C-15") as never, detail);
    expect(r.externalId).toBe("45-1/C-15");
    expect(r.title).toMatch(/^Bill C-15: /);
    expect(r.status).toBe("royal_assent");
    expect(r.legislation?.royalAssentAt).toBeTruthy();
    expect(r.events?.length).toBeGreaterThan(3);
    expect(r.references?.every((x) => x.url.startsWith("https://"))).toBe(true);
    expect(r.sourceUrl).toMatch(/^https:\/\/www\.parl\.ca\/legisinfo\//);
  });

  it("never reports a bill as in force from LEGISinfo status alone", () => {
    for (const b of list) expect(normalizeBill(b as never, null).status).not.toBe("in_force");
  });
});
