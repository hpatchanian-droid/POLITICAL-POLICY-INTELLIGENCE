import { DEVELOPMENT_TYPES, INDUSTRY_BY_SLUG, TOPIC_BY_SLUG, type IndustrySlug } from "./taxonomy";
import { BILL_STATUSES, type BillStatus } from "./legislation/status";

const TZ = "America/Toronto";

export function fmtDate(d: Date | string | null | undefined, opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" }): string {
  if (!d) return "—";
  // A calendar day ("2026-12-02", from a `date` column) is shown as that day, in any time zone.
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
    return new Intl.DateTimeFormat("en-CA", { ...opts, timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  }
  const date = typeof d === "string" ? new Date(d) : d;
  if (isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, ...opts }).format(date);
}

export function fmtDateTime(d: Date | string | null | undefined): string {
  return fmtDate(d, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function relTime(d: Date | string | null | undefined, now = new Date()): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  const diff = (date.getTime() - now.getTime()) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 45) return rtf.format(Math.round(diff / 86400), "day");
  return fmtDate(date);
}

export function daysUntil(d: Date | string | null | undefined, now = new Date()): number | null {
  if (!d) return null;
  const date = typeof d === "string" ? new Date(d) : d;
  return Math.ceil((date.getTime() - now.getTime()) / 86400000);
}

export const JURISDICTION_LABEL: Record<string, string> = { CA: "Federal", "CA-QC": "Quebec", "CA-ON": "Ontario" };
export const jurisdictionLabel = (c: string) => JURISDICTION_LABEL[c] ?? c;
export const typeLabel = (t: string) => DEVELOPMENT_TYPES[t as keyof typeof DEVELOPMENT_TYPES] ?? t;
export const industryLabel = (s: string) => INDUSTRY_BY_SLUG[s as IndustrySlug]?.short ?? s;
export const industryName = (s: string) => INDUSTRY_BY_SLUG[s as IndustrySlug]?.name ?? s;
export const topicLabel = (s: string) => TOPIC_BY_SLUG[s]?.name ?? s;
export const billStatusLabel = (s: string | null) => (s && s in BILL_STATUSES ? BILL_STATUSES[s as BillStatus].label : s ?? "—");

export const SOURCE_LABEL: Record<string, string> = {
  "ca-legisinfo": "LEGISinfo",
  "ca-gazette-p1": "Canada Gazette I",
  "ca-gazette-p2": "Canada Gazette II",
  "ca-news": "Canada.ca",
  "qc-assnat-bills": "Assemblée nationale",
};
export const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s;

export function qs(params: Record<string, string | number | undefined | null | boolean>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "" && v !== false) u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}
