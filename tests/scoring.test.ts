import { describe, expect, it } from "vitest";
import { computeRelevance, computeSignificance, priorityFor, type RelevanceDevelopment, isAdministrativeInstrument } from "@/lib/scoring";

const now = new Date("2026-12-08T12:00:00Z");
const profile = { industries: ["construction"], jurisdictions: ["CA", "CA-QC"], topics: ["housing", "infrastructure"], keywords: ["prompt payment"] };
const dev = (o: Partial<RelevanceDevelopment> = {}): RelevanceDevelopment => ({
  title: "Bill C-99: Housing Supply Act", summary: "Measures to accelerate housing construction.", jurisdictionCode: "CA",
  industries: ["construction", "real_estate"], topics: ["housing"], significance: 70, type: "bill", status: "in_committee", ...o,
});
const sum = (r: { reasons: { points: number }[] }) => r.reasons.reduce((s, x) => s + x.points, 0);

describe("computeRelevance", () => {
  it("is explainable: reason points add up to the score (before clamping)", () => {
    const r = computeRelevance(dev(), profile, now);
    expect(Math.max(0, Math.min(100, sum(r)))).toBe(r.score);
    expect(r.reasons.map((x) => x.factor)).toEqual(expect.arrayContaining(["industry", "topic", "jurisdiction", "significance"]));
  });

  it("caps items with no subject match at low priority", () => {
    const r = computeRelevance(dev({ industries: ["financial_services"], topics: ["financial_regulation"], title: "Bank Act amendments", summary: "" }), profile, now);
    expect(r.priority).toBe("low");
    expect(r.score).toBeLessThanOrEqual(25);
    expect(r.reasons.some((x) => x.factor === "gate")).toBe(true);
  });

  it("caps correlated subject signals instead of triple-counting them", () => {
    const r = computeRelevance(dev({ title: "Prompt payment for housing construction", topics: ["housing", "infrastructure"] }), profile, now);
    const subject = r.reasons.filter((x) => ["industry", "topic", "keyword", "overlap"].includes(x.factor)).reduce((s, x) => s + x.points, 0);
    expect(subject).toBeLessThanOrEqual(50);
  });

  it("reserves Critical for items with legal or regulatory force", () => {
    const announcement = computeRelevance(dev({ type: "announcement", significance: 32, title: "Government invests in housing infrastructure", lastChangedAt: now }), profile, now);
    expect(announcement.priority).not.toBe("critical");
    const bill = computeRelevance(dev({ significance: 75, lastChangedAt: now, title: "Bill C-99: Prompt Payment and Housing Act" }), profile, now);
    expect(bill.priority).toBe("critical");
  });

  it("gives less weight to topics found only in the full text", () => {
    const strong = computeRelevance(dev(), profile, now);
    const weak = computeRelevance(dev({ secondaryTopics: ["housing"], industryReasons: { construction: ["topic:housing"] } }), profile, now);
    expect(weak.score).toBeLessThan(strong.score);
    expect(weak.reasons.find((x) => x.factor === "topic")?.label).toMatch(/Full text/);
  });

  it("penalizes items outside the selected jurisdictions and dead bills", () => {
    const qcOnly = { ...profile, jurisdictions: ["CA-QC"] };
    const on = computeRelevance(dev({ jurisdictionCode: "CA-QC" }), qcOnly, now);
    const off = computeRelevance(dev({ jurisdictionCode: "CA-ON" }), qcOnly, now);
    expect(off.score).toBeLessThan(on.score);
    const dead = computeRelevance(dev({ status: "died_on_order_paper" }), profile, now);
    expect(dead.reasons.some((x) => x.factor === "stage" && x.points < 0)).toBe(true);
  });

  it("adds urgency for near deadlines", () => {
    const r = computeRelevance(dev({ deadlineAt: new Date("2026-12-12T00:00:00Z") }), profile, now);
    expect(r.reasons.find((x) => x.factor === "urgency")?.points).toBeGreaterThan(0);
  });
});

describe("computeSignificance", () => {
  it("ranks government bills at Royal Assent above private members' bills at first reading", () => {
    const gov = computeSignificance({ type: "bill", status: "royal_assent", isGovernmentBill: true, title: "x", topicsCount: 1 });
    const pmb = computeSignificance({ type: "bill", status: "introduced", isGovernmentBill: false, title: "x", topicsCount: 1 });
    expect(gov.score).toBeGreaterThan(pmb.score);
  });
  it("notes that announced dollar amounts are not approved funding", () => {
    const a = computeSignificance({ type: "announcement", title: "Government announces $50 million for housing", topicsCount: 1 });
    expect(a.reasons.find((r) => r.factor === "financial")?.label).toMatch(/not necessarily approved/);
  });
});

describe("priorityFor", () => {
  it("uses documented thresholds", () => {
    expect([priorityFor(80), priorityFor(60), priorityFor(40), priorityFor(10)]).toEqual(["critical", "high", "medium", "low"]);
  });
});

describe("administrative instruments", () => {
  it("get low significance and are recognized by section or title", () => {
    const admin = computeSignificance({ type: "order", title: "Composition et mandat de la délégation officielle du Québec à la rencontre des ministres responsables du logement", section: "Décrets administratifs", topicsCount: 1 });
    const normal = computeSignificance({ type: "order", title: "Décret concernant les normes de construction des ponts", section: "Règlements et autres actes", topicsCount: 1 });
    expect(admin.score).toBeLessThan(20);
    expect(normal.score).toBeGreaterThanOrEqual(35);
    expect(isAdministrativeInstrument({ title: "Ministre responsable de l'Habitation" })).toBe(true);
    expect(isAdministrativeInstrument({ title: "Nomination de monsieur X comme sous-ministre" })).toBe(true);
    expect(isAdministrativeInstrument({ title: "Règlement sur la qualité de l'atmosphère" })).toBe(false);
  });

  it("describe final regulations without naming a single jurisdiction's gazette", () => {
    const r = computeSignificance({ type: "regulation_final", title: "Règlement", topicsCount: 0 });
    expect(r.reasons[0].label).not.toMatch(/Canada Gazette/);
  });
});

describe("high gate", () => {
  it("caps strongly matching but administrative items at medium", () => {
    const r = computeRelevance(dev({ type: "order", significance: 12, lastChangedAt: now, title: "Composition et mandat de la délégation officielle (logement, construction)" }), profile, now);
    expect(r.priority).toBe("medium");
    expect(r.reasons.some((x) => x.factor === "gate" && /capped at Medium/.test(x.label))).toBe(true);
    const normal = computeRelevance(dev({ type: "order", significance: 35, lastChangedAt: now, title: "Composition et mandat de la délégation officielle (logement, construction)" }), profile, now);
    expect(normal.score).toBeGreaterThan(r.score);
  });

  it("keeps administrative items Low when they mention your subjects only in their full text", () => {
    const appointment = dev({
      type: "order", significance: 12, lastChangedAt: now, title: "Nomination de monsieur X comme sous-ministre adjoint", summary: null,
      industries: ["construction"], topics: ["housing"], secondaryTopics: ["housing"], industryReasons: { construction: ["topic:housing"] }, jurisdictionCode: "CA-QC",
    });
    const r = computeRelevance(appointment, profile, now);
    expect(r.priority).toBe("low");
    expect(r.reasons.some((x) => x.factor === "gate" && /only in its full text/.test(x.label))).toBe(true);
    // The same full-text evidence on a substantive instrument still counts.
    expect(computeRelevance({ ...appointment, significance: 35 }, profile, now).priority).not.toBe("low");
  });
});
