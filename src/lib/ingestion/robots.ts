/**
 * robots.txt support (RFC 9309). Every ingestion request is checked against the
 * target host's rules before it is sent.
 *  - The group for our product token is used if present, otherwise the `*` group.
 *  - Longest matching rule wins; on a tie, Allow wins. `*` and `$` wildcards are supported.
 *  - 4xx when fetching robots.txt → no restrictions (per RFC 9309).
 *  - 5xx or network failure → treat the host as fully disallowed for a short while.
 */
export interface RobotsRules { allow: string[]; disallow: string[] }

const PRODUCT_TOKEN = "northlinepolicyintelligence";
const OK_TTL_MS = 24 * 60 * 60 * 1000;
const ERROR_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { rules: RobotsRules | "deny-all"; expires: number }>();

export function parseRobots(text: string, productToken = PRODUCT_TOKEN): RobotsRules {
  const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" && value) current.allow.push(value);
    if (key === "disallow" && value) current.disallow.push(value);
  }
  const token = productToken.toLowerCase();
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && token.includes(a)));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
  return {
    allow: chosen.flatMap((g) => g.allow),
    disallow: chosen.flatMap((g) => g.disallow),
  };
}

function ruleRegex(rule: string): RegExp {
  const anchored = rule.endsWith("$");
  const body = (anchored ? rule.slice(0, -1) : rule)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Returns whether `pathAndQuery` (e.g. "/a/b?c=1") may be fetched under `rules`. */
export function isAllowed(rules: RobotsRules, pathAndQuery: string): boolean {
  const target = safeDecode(pathAndQuery);
  let best: { len: number; allow: boolean } | null = null;
  const consider = (rule: string, allow: boolean) => {
    if (!ruleRegex(safeDecode(rule)).test(target)) return;
    const len = rule.length;
    if (!best || len > best.len || (len === best.len && allow)) best = { len, allow };
  };
  for (const r of rules.disallow) consider(r, false);
  for (const r of rules.allow) consider(r, true);
  return best ? (best as { allow: boolean }).allow : true;
}

/** Checks a URL against its host's robots.txt, fetching and caching the file as needed. */
export async function robotsAllows(url: string, userAgent: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const u = new URL(url);
  if (u.pathname === "/robots.txt") return true;
  const origin = u.origin;
  let entry = cache.get(origin);
  if (!entry || entry.expires < Date.now()) {
    let rules: RobotsRules | "deny-all";
    let ttl = OK_TTL_MS;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const res = await fetchImpl(`${origin}/robots.txt`, { headers: { "user-agent": userAgent }, signal: ctrl.signal, redirect: "follow" })
        .finally(() => clearTimeout(timer));
      if (res.ok) rules = parseRobots(await res.text());
      else if (res.status >= 400 && res.status < 500) rules = { allow: [], disallow: [] };
      else { rules = "deny-all"; ttl = ERROR_TTL_MS; }
    } catch {
      rules = "deny-all";
      ttl = ERROR_TTL_MS;
    }
    entry = { rules, expires: Date.now() + ttl };
    cache.set(origin, entry);
  }
  if (entry.rules === "deny-all") return false;
  return isAllowed(entry.rules, u.pathname + u.search);
}

/** Test helper. */
export function clearRobotsCache() {
  cache.clear();
}
