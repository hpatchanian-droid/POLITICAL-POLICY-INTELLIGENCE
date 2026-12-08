/**
 * Generates the map's static geodata (run rarely; the output is committed):
 *
 *   npx tsx scripts/build-geo.ts
 *
 * Inputs, all openly licensed:
 *   - Province and territory boundaries: Natural Earth 1:50m admin-1 (public domain),
 *     via the `sane-topojson` package (dev dependency).
 *   - Quebec municipalities, MRCs and administrative regions: Institut de la statistique du
 *     Québec, "CP Territoires" (CC BY 4.0), downloaded from Données Québec. Each place's
 *     position is the centre of its postal-code points weighted by address count.
 *   - Other Canadian cities and towns: GeoNames (CC BY 4.0), via the `cities.json` package
 *     (dev dependency).
 *
 * Outputs (src/lib/geo/data/):
 *   - canada-map.json  projected SVG paths for the 13 provinces and territories, plus the
 *                      projection parameters used to place points.
 *   - places.json      the gazetteer used to match place names in records.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { geoConicConformal, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import type { FeatureCollection, Geometry } from "geojson";
import type { Topology, GeometryCollection } from "topojson-specification";

const require = createRequire(import.meta.url);
const OUT = join(import.meta.dirname, "..", "src", "lib", "geo", "data");
const CP_URL = "https://www.donneesquebec.ca/recherche/dataset/1a6267da-82ed-4ea0-b35d-9e9618a58ce7/resource/bbd5521c-120f-494b-b2a3-a6a682d8d458/download/cp_territoires.csv";
const CP_CACHE = join(import.meta.dirname, "..", ".local", "cp_territoires.csv");

export const PROVINCES: Record<string, { code: string; en: string; fr: string; geonames: string }> = {
  AB: { code: "CA-AB", en: "Alberta", fr: "Alberta", geonames: "01" },
  BC: { code: "CA-BC", en: "British Columbia", fr: "Colombie-Britannique", geonames: "02" },
  MB: { code: "CA-MB", en: "Manitoba", fr: "Manitoba", geonames: "03" },
  NB: { code: "CA-NB", en: "New Brunswick", fr: "Nouveau-Brunswick", geonames: "04" },
  NL: { code: "CA-NL", en: "Newfoundland and Labrador", fr: "Terre-Neuve-et-Labrador", geonames: "05" },
  NS: { code: "CA-NS", en: "Nova Scotia", fr: "Nouvelle-Écosse", geonames: "07" },
  ON: { code: "CA-ON", en: "Ontario", fr: "Ontario", geonames: "08" },
  PE: { code: "CA-PE", en: "Prince Edward Island", fr: "Île-du-Prince-Édouard", geonames: "09" },
  QC: { code: "CA-QC", en: "Quebec", fr: "Québec", geonames: "10" },
  SK: { code: "CA-SK", en: "Saskatchewan", fr: "Saskatchewan", geonames: "11" },
  YT: { code: "CA-YT", en: "Yukon", fr: "Yukon", geonames: "12" },
  NT: { code: "CA-NT", en: "Northwest Territories", fr: "Territoires du Nord-Ouest", geonames: "13" },
  NU: { code: "CA-NU", en: "Nunavut", fr: "Nunavut", geonames: "14" },
};

// Statistics Canada Lambert conformal conic: standard parallels 49°N and 77°N, central meridian 91°52'W.
export const WIDTH = 1000, HEIGHT = 860;
const round = (n: number) => Math.round(n * 10) / 10;

function buildMap() {
  const topo = JSON.parse(readFileSync(require.resolve("sane-topojson/dist/north-america_50m.json"), "utf8")) as Topology;
  const subunits = topo.objects.subunits as GeometryCollection<{ gu: string }>;
  const fc = feature(topo, subunits) as unknown as FeatureCollection<Geometry, { gu: string }>;
  const canada = { type: "FeatureCollection", features: fc.features.filter((f) => f.properties.gu === "CAN") } as FeatureCollection<Geometry, { gu: string }>;
  if (canada.features.length !== 13) throw new Error(`expected 13 provinces/territories, got ${canada.features.length}`);
  const projection = geoConicConformal().parallels([49, 77]).rotate([91.866667, 0]).fitExtent([[10, 10], [WIDTH - 10, HEIGHT - 10]], canada);
  const path = geoPath(projection);
  const provinces = canada.features.map((f) => {
    const abbr = String(f.id);
    const d = (path(f) ?? "").replace(/-?\d+\.\d+/g, (m) => String(round(Number(m))));
    const [cx, cy] = path.centroid(f);
    return { abbr, ...PROVINCES[abbr], d, centroid: [round(cx), round(cy)] };
  });
  return { width: WIDTH, height: HEIGHT, projection: { parallels: [49, 77], rotate: [91.866667, 0], scale: projection.scale(), translate: projection.translate() }, provinces };
}

interface Acc { name: string; designation: string; mrc: string; mrcCode: string; region: string; regionCode: string; w: number; lat: number; lon: number }

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}

async function quebecPlaces() {
  if (!existsSync(CP_CACHE)) {
    console.log(`Downloading ${CP_URL}`);
    const res = await fetch(CP_URL, { headers: { "user-agent": process.env.INGEST_USER_AGENT ?? "NorthlinePolicyIntelligence/0.1 (official-source monitoring)" } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${CP_URL}`);
    mkdirSync(join(CP_CACHE, ".."), { recursive: true });
    writeFileSync(CP_CACHE, Buffer.from(await res.arrayBuffer()));
  }
  const lines = readFileSync(CP_CACHE, "utf8").replace(/^﻿/, "").split(/\r?\n/);
  const head = parseCsvLine(lines[0]);
  const ix = (k: string) => { const i = head.indexOf(k); if (i < 0) throw new Error(`column ${k} missing`); return i; };
  const c = { mun: ix("CO_MUN"), des: ix("DES_MUN"), name: ix("NOM_MUN"), mrc: ix("CO_MRC"), mrcName: ix("NOM_MRC"), ra: ix("CO_RA"), raName: ix("NOM_RA"), units: ix("NB_UNITE_AD"), lat: ix("LAT"), lon: ix("LONG") };
  const mun = new Map<string, Acc>(), mrc = new Map<string, Acc>(), ra = new Map<string, Acc>();
  const add = (m: Map<string, Acc>, key: string, base: Omit<Acc, "w" | "lat" | "lon">, w: number, lat: number, lon: number) => {
    const a = m.get(key) ?? { ...base, w: 0, lat: 0, lon: 0 };
    a.w += w; a.lat += lat * w; a.lon += lon * w;
    m.set(key, a);
  };
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const r = parseCsvLine(line);
    const lat = Number(r[c.lat]), lon = Number(r[c.lon]);
    if (!r[c.mun] || !Number.isFinite(lat) || !Number.isFinite(lon) || !lat) continue;
    const w = Math.max(1, Number(r[c.units]) || 1);
    const base = { name: r[c.name], designation: r[c.des], mrc: r[c.mrcName], mrcCode: r[c.mrc], region: r[c.raName], regionCode: r[c.ra] };
    add(mun, r[c.mun], base, w, lat, lon);
    if (r[c.mrc]) add(mrc, r[c.mrc], { ...base, name: r[c.mrcName] }, w, lat, lon);
    if (r[c.ra]) add(ra, r[c.ra], { ...base, name: r[c.raName] }, w, lat, lon);
  }
  const pt = (a: Acc) => ({ lat: Math.round((a.lat / a.w) * 1e4) / 1e4, lon: Math.round((a.lon / a.w) * 1e4) / 1e4 });
  return [
    ...[...mun].map(([code, a]) => ({ id: `qc-mun-${code}`, kind: "municipality", name: a.name, designation: a.designation, province: "CA-QC", mrc: a.mrc, region: a.region, ...pt(a), source: "isq" })),
    ...[...mrc].map(([code, a]) => ({ id: `qc-mrc-${code}`, kind: "mrc", name: a.name, province: "CA-QC", region: a.region, ...pt(a), source: "isq" })),
    ...[...ra].map(([code, a]) => ({ id: `qc-ra-${code}`, kind: "region", name: a.name, province: "CA-QC", ...pt(a), source: "isq" })),
  ];
}

function otherCanadianPlaces() {
  const cities = require("cities.json") as { name: string; lat: string; lng: string; country: string; admin1: string }[];
  const byGeonames = Object.fromEntries(Object.values(PROVINCES).map((p) => [p.geonames, p.code]));
  const seen = new Set<string>();
  const out = [];
  for (const c of cities) {
    if (c.country !== "CA" || c.admin1 === "10") continue; // Quebec comes from ISQ
    const province = byGeonames[c.admin1];
    if (!province) continue;
    const slug = c.name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const id = `gn-${province.slice(3).toLowerCase()}-${slug}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, kind: "city", name: c.name, province, lat: Number(c.lat), lon: Number(c.lng), source: "geonames" });
  }
  return out;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const map = buildMap();
  writeFileSync(join(OUT, "canada-map.json"), JSON.stringify(map));
  const places = [...(await quebecPlaces()), ...otherCanadianPlaces()];
  writeFileSync(join(OUT, "places.json"), JSON.stringify(places));
  const count = (k: string) => places.filter((p) => p.kind === k).length;
  console.log(`canada-map.json: ${map.provinces.length} provinces/territories`);
  console.log(`places.json: ${count("municipality")} Quebec municipalities, ${count("mrc")} MRCs, ${count("region")} regions, ${count("city")} other Canadian places`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
