import { describe, expect, it } from "vitest";
import { classify, matchKeywords } from "@/lib/classify";

describe("classify", () => {
  it("assigns construction and real estate for housing legislation (title match)", () => {
    const c = classify({ title: "Bill C-20: Build Canada Homes Act", summary: "An Act respecting the establishment of Build Canada Homes to increase housing supply." });
    expect(c.topics).toContain("housing");
    expect(c.industries).toEqual(expect.arrayContaining(["construction", "real_estate"]));
    expect(c.matches.find((m) => m.topic === "housing")?.strength).toBe("primary");
  });

  it("classifies French text", () => {
    const c = classify({ title: "Projet de loi n° 2 : Loi prolongeant la limitation du droit d’éviction des locateurs", summary: "Logement locatif et bail résidentiel." });
    expect(c.topics).toContain("housing");
  });

  it("does not let incidental body mentions drive classification when the title has a subject", () => {
    const body = "This program also touches infrastructure, public transit and transit corridors, emissions, carbon and climate.";
    const c = classify({ title: "Government supports companies adopting artificial intelligence", summary: "Funding for AI adoption.", body });
    expect(c.topics).not.toContain("infrastructure");
    expect(c.topics).not.toContain("environment_climate");
  });

  it("keeps at most two strong secondary topics when nothing matches the title or summary", () => {
    const body = "infrastructure, public transit, transit. emissions, carbon, climate. mining, forestry, mines. vehicle, transportation, transport.";
    const c = classify({ title: "Notice", body });
    expect(c.topics.length).toBeLessThanOrEqual(2);
    expect(c.matches.every((m) => m.strength === "secondary")).toBe(true);
  });

  it("generic topics alone do not assign an industry", () => {
    const c = classify({ title: "Government announces funding program grants" });
    expect(c.topics).toContain("government_funding");
    expect(c.industries).toHaveLength(0);
  });

  it("records matched terms and fields for explainability", () => {
    const c = classify({ title: "Regulations Amending the National Building Code" });
    const m = c.matches.find((x) => x.topic === "building_codes");
    expect(m?.terms.length).toBeGreaterThan(0);
    expect(m?.fields).toContain("title");
  });
});

describe("matchKeywords", () => {
  it("matches whole words, case- and accent-insensitively", () => {
    expect(matchKeywords(["prompt payment", "logement"], { title: "Federal Prompt Payment for Construction Work Act", summary: "LOGEMENT abordable" })).toEqual(["prompt payment", "logement"]);
    expect(matchKeywords(["tax"], { title: "Taxonomy update" })).toEqual([]);
  });
});
