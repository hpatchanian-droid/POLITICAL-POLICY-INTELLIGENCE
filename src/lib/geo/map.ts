/**
 * Map geometry for /app/map. Server-side only: the page is a static SVG, no tile server and
 * no client-side map library.
 *
 * Province outlines: Natural Earth 1:50m admin-1 (public domain), projected at build time by
 * scripts/build-geo.ts with a Lambert conformal conic projection (Statistics Canada's
 * standard parallels 49°N and 77°N). The same projection is rebuilt here to place pins.
 */
import { geoConicConformal } from "d3-geo";
import mapData from "./data/canada-map.json";

export interface ProvinceShape { abbr: string; code: string; en: string; fr: string; d: string; centroid: [number, number] }

const MAP = mapData as unknown as {
  width: number; height: number;
  projection: { parallels: [number, number]; rotate: [number, number]; scale: number; translate: [number, number] };
  provinces: ProvinceShape[];
};

export const MAP_WIDTH = MAP.width;
export const MAP_HEIGHT = MAP.height;
export const PROVINCES = MAP.provinces;

const projection = geoConicConformal()
  .parallels(MAP.projection.parallels)
  .rotate(MAP.projection.rotate)
  .scale(MAP.projection.scale)
  .translate(MAP.projection.translate);

/** Projects a longitude/latitude to map coordinates (the province paths' coordinate space). */
export function project(lon: number, lat: number): [number, number] {
  const p = projection([lon, lat]);
  if (!p) return [NaN, NaN];
  return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
}

type Box = [number, number, number, number]; // x, y, width, height

/** Bounding box of an SVG path made of M/L/Z commands with "x,y" pairs (d3-geo's output). */
export function pathBounds(d: string): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const m of d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)) {
    const x = Number(m[1]), y = Number(m[2]);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return [x0, y0, x1 - x0, y1 - y0];
}

/** Bounding box of a longitude/latitude rectangle once projected (edges sampled: they curve). */
function geoBox(west: number, south: number, east: number, north: number): Box {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 10; i++) {
    const lon = west + ((east - west) * i) / 10, lat = south + ((north - south) * i) / 10;
    pts.push(project(lon, south), project(lon, north), project(west, lat), project(east, lat));
  }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
}

/** Widens a box to the map's aspect ratio and adds a margin, so zoomed views keep their shape. */
function fit([x, y, w, h]: Box, margin = 0.06): Box {
  const aspect = MAP.width / MAP.height;
  let W = w * (1 + 2 * margin), H = h * (1 + 2 * margin);
  if (W / H > aspect) H = W / aspect; else W = H * aspect;
  const cx = x + w / 2, cy = y + h / 2;
  return [cx - W / 2, cy - H / 2, W, H].map((v) => Math.round(v * 10) / 10) as Box;
}

export type MapView = "canada" | "quebec" | "southern-quebec";
const QC = PROVINCES.find((p) => p.code === "CA-QC");

export const VIEWS: Record<MapView, { label: string; box: Box }> = {
  canada: { label: "Canada", box: [0, 0, MAP.width, MAP.height] },
  quebec: { label: "Quebec", box: QC ? fit(pathBounds(QC.d), 0.03) : [0, 0, MAP.width, MAP.height] },
  // Where most of Quebec's population and municipalities are: Gatineau to Gaspé, Abitibi to the border.
  "southern-quebec": { label: "Southern Quebec", box: fit(geoBox(-79.6, 44.95, -64.0, 49.6), 0.02) },
};

export function isMapView(v: string | undefined): v is MapView {
  return v === "canada" || v === "quebec" || v === "southern-quebec";
}
