import { describe, expect, it } from "vitest";
import { classify, matchKeywords, stripPortfolioTitles, normalizeText } from "@/lib/classify";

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

describe("ministerial portfolio titles", () => {
  it("do not make a release about something else look like a housing item", () => {
    const c = classify({
      title: "La ministre de la Condition féminine lance l'appel de candidatures du prix Égalité",
      summary: "La ministre de l'Enseignement supérieur, ministre responsable de l'Habitation et ministre responsable de la Condition féminine, Mme Elsie Lefebvre, lance l'appel de candidatures du prix",
    });
    expect(c.topics).not.toContain("housing");
  });

  it("keep the substance of the sentence that follows the title", () => {
    const text = stripPortfolioTitles(normalizeText("La ministre de l'Habitation annonce un investissement pour la construction de 300 logements abordables"));
    expect(text).toContain("logements abordables");
    expect(text).not.toContain("habitation");
    const c = classify({ title: "Investissement en habitation", summary: "La ministre de l'Habitation annonce la construction de 300 logements abordables" });
    expect(c.topics).toContain("housing");
  });
});

describe("ministerial offices as publishers", () => {
  it("are not used as topic or industry evidence", () => {
    const c = classify({
      title: "Lancement de l'appel de candidatures des prix Égalité",
      institution: "Cabinet de la ministre de l'Enseignement supérieur, ministre responsable de l'Habitation et ministre responsable de la Condition féminine",
    });
    expect(c.topics).not.toContain("housing");
    expect(Object.keys(c.industryReasons)).toHaveLength(0);
  });

  it("a ministry (not a minister's office) still counts", () => {
    const c = classify({ title: "Nouvelle mesure", institution: "Société d'habitation du Québec" });
    expect(c.topics).toContain("housing");
  });
  it("a ministry's name is not a subject, but the measure's own words are", () => {
    const appointment = classify({ title: "Nomination de monsieur X comme sous-ministre adjoint au ministère du Développement économique, de l'Innovation et de l'Énergie" });
    expect(appointment.topics).not.toContain("energy");
    const trucks = classify({
      title: "Suspension de l'interdiction de transporter des matières dangereuses à l'égard des camions citernes train double",
      body: "Arrêté du ministre des Transports et de la Mobilité durable. VU l'article 633.2 du Code de la sécurité routière",
    });
    expect(trucks.topics).toContain("transportation_vehicles");
    expect(trucks.matches.find((m) => m.topic === "transportation_vehicles")?.strength).toBe("primary");
  });
});
