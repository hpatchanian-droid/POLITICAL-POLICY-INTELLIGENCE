import { describe, expect, it } from "vitest";
import { extractPlaces, placeById, placeKey } from "@/lib/geo/places";
import { PROVINCES, VIEWS, pathBounds, project } from "@/lib/geo/map";
import placesData from "@/lib/geo/data/places.json";

const names = (input: Parameters<typeof extractPlaces>[0]) => extractPlaces(input).map((m) => `${m.place.name}/${m.mention}`);
const body = (text: string) => names({ title: "Test", body: text });

describe("place extraction", () => {
  it("reads Government of Canada datelines, dashes or not, date first or last", () => {
    expect(body("News release December 4, 2026 – Abbotsford, British Columbia – Today, the Government…")).toEqual(["Abbotsford/dateline"]);
    expect(body("December 3, 2026 Moncton, NB The Honourable…")).toEqual(["Moncton/dateline"]);
    expect(body("News release Yarmouth, Nova Scotia, December 4, 2026 — Today…")).toEqual(["Yarmouth/dateline"]);
  });

  it("reads Gouvernement du Québec datelines", () => {
    expect(body("MONTRÉAL, le 8 déc. 2026 /CNW/ - La ministre…")).toEqual(["Montréal/dateline"]);
  });

  it("skips datelines from seats of government, wherever they sit", () => {
    expect(body("December 7, 2026 – Ottawa, Ontario – Department of Finance Canada")).toEqual([]);
    expect(body("QUÉBEC, le 8 déc. 2026 /CNW/ - Le gouvernement…")).toEqual([]);
    expect(body("December 3, 2026 Gatineau, Quebec Employment and Social Development Canada")).toEqual([]);
    expect(body("Some teaser text first. October 28, 2026 | Ottawa, ON | Public Health Agency of Canada")).toEqual([]);
    expect(body("Lead paragraph. Ottawa, ON – Today, the Honourable…")).toEqual([]);
    // Named otherwise, they count.
    expect(body("Funded projects: City of Ottawa ($700,000) to expand…")).toEqual(["Ottawa/named"]);
    expect(names({ title: "Projet de loi n° 204 : Loi concernant la Ville de Gatineau" })).toEqual(["Gatineau/named"]);
  });

  it("reads municipal designations, English and French", () => {
    expect(body("The Township of Nipigon is receiving $297,675 to…")).toEqual(["Nipigon/named"]);
    expect(body("travaux dans la municipalité de Percé et la MRC du Domaine-du-Roy")).toEqual(expect.arrayContaining(["Percé/named", "Le Domaine-du-Roy/named"]));
  });

  it("reads Place, Province pairs", () => {
    expect(body("a three-berth container terminal at Roberts Bank in Delta, British Columbia, that would")).toEqual(["Delta/named"]);
    expect(body("tolls on the Victoria Bridge in Montréal, Quebec, in consideration")).toEqual(["Montréal/named"]);
  });

  it("does not treat lists of provinces, addresses or signing lines as places", () => {
    expect(body("in British Columbia, Ontario and Quebec, the program…")).toEqual([]);
    expect(body("Send comments to 50 Victoria Street, Gatineau, Quebec K1A 0H3.")).toEqual([]);
    expect(body("Given at Gatineau, October 29, 2026.")).toEqual([]);
    expect(body("At the City of Ottawa, on August 28, 2026, in the fourth year of Our Reign")).toEqual([]);
    expect(body("THE ABC FOUNDATION, MONTRÉAL, QC 123456789RR0001")).toEqual([]);
  });

  it("does not treat institutions, ridings, portfolios or agreements as places", () => {
    expect(body("researchers at Université Laval found that")).toEqual([]);
    expect(body("the Montreal Protocol on Substances that Deplete")).toEqual([]);
    expect(body("Le député de Laval a déposé")).toEqual([]);
    expect(body("the Minister responsible for the Toronto file")).toEqual([]);
    expect(body("a victim at Polytechnique Montréal")).toEqual([]);
  });

  it("finds large cities named on their own", () => {
    expect(body("projects on federal lands in Toronto, Dartmouth and Winnipeg")).toEqual(expect.arrayContaining(["Toronto/named", "Winnipeg/named"]));
  });

  it("keeps the passage each place came from", () => {
    const [m] = extractPlaces({ title: "T", body: "The Township of Nipigon is receiving $297,675 to update its plan" });
    expect(m.evidence).toContain("Township of Nipigon");
  });

  it("stays linear on long capitalized text (no catastrophic backtracking)", () => {
    const text = ("Adjoint Parlementaire Du Ministre De La Santé Et Des Services Sociaux, ").repeat(400) + "Quebec";
    const t = performance.now();
    extractPlaces({ title: "Adjoints parlementaires", body: text });
    expect(performance.now() - t).toBeLessThan(1000);
  });

  it("normalizes names for lookup", () => {
    expect(placeKey("Ste-Anne-des-Monts")).toBe(placeKey("Sainte Anne des Monts"));
    expect(placeKey("Montréal")).toBe(placeKey("MONTREAL"));
  });
});

describe("gazetteer and map data", () => {
  const places = placesData as { id: string; kind: string; province: string; lat: number; lon: number }[];

  it("has every province and territory outline", () => {
    expect(PROVINCES.map((p) => p.code).sort()).toEqual(
      ["CA-AB", "CA-BC", "CA-MB", "CA-NB", "CA-NL", "CA-NS", "CA-NT", "CA-NU", "CA-ON", "CA-PE", "CA-QC", "CA-SK", "CA-YT"],
    );
  });

  it("has Quebec's municipalities, MRCs and regions, with unique ids and coordinates in Canada", () => {
    expect(places.filter((p) => p.kind === "municipality").length).toBeGreaterThan(1000);
    expect(places.filter((p) => p.kind === "mrc").length).toBeGreaterThan(80);
    expect(places.filter((p) => p.kind === "region").length).toBe(17);
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length);
    for (const p of places) {
      expect(p.lat).toBeGreaterThan(41); expect(p.lat).toBeLessThan(84);
      expect(p.lon).toBeGreaterThan(-142); expect(p.lon).toBeLessThan(-52);
    }
  });

  it("resolves the curated large-city ids", () => {
    for (const id of ["qc-mun-66023", "qc-mun-65005", "qc-mun-81017", "qc-mun-23027", "gn-on-toronto", "gn-on-ottawa", "gn-bc-vancouver", "gn-ns-halifax"]) {
      expect(placeById(id), id).toBeDefined();
    }
  });

  it("projects places inside their province and the zoomed views", () => {
    const qc = PROVINCES.find((p) => p.code === "CA-QC")!;
    const [x, y, w, h] = pathBounds(qc.d);
    const mtl = project(-73.57, 45.5);
    expect(mtl[0]).toBeGreaterThan(x); expect(mtl[0]).toBeLessThan(x + w);
    expect(mtl[1]).toBeGreaterThan(y); expect(mtl[1]).toBeLessThan(y + h);
    for (const v of ["quebec", "southern-quebec"] as const) {
      const [vx, vy, vw, vh] = VIEWS[v].box;
      expect(mtl[0]).toBeGreaterThan(vx); expect(mtl[0]).toBeLessThan(vx + vw);
      expect(mtl[1]).toBeGreaterThan(vy); expect(mtl[1]).toBeLessThan(vy + vh);
    }
    const van = project(-123.12, 49.28);
    expect(van[0]).toBeLessThan(mtl[0]);
  });
});
