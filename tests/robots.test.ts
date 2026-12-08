import { describe, expect, it, beforeEach } from "vitest";
import { clearRobotsCache, isAllowed, parseRobots, robotsAllows } from "../src/lib/ingestion/robots";
import { retryAfterMs } from "../src/lib/ingestion/http";

// Excerpt of the Assemblée nationale du Québec robots.txt as served on 2026-12-08.
const ASSNAT = `﻿# Fichier "robots.txt" du site de l'Assemblee nationale du Quebec
User-agent: PetalBot
Disallow: /

User-agent: COAST
User-agent: Web+Link+Validator
Disallow:

User-agent: *
Disallow: /fr/fils-rss.html
Disallow: /fr/rss/
Disallow: /fr/travaux-parlementaires/journaux-debats/index-jd/recherche.html

User-agent: *
Disallow: /de/
`;

describe("robots.txt parsing", () => {
  it("applies the * groups (merged) when no group names our product", () => {
    const rules = parseRobots(ASSNAT);
    expect(rules.disallow).toContain("/fr/rss/");
    expect(rules.disallow).toContain("/de/");
    expect(rules.disallow).not.toContain("/"); // PetalBot's group must not apply to us
    expect(isAllowed(rules, "/fr/travaux-parlementaires/projets-loi/projets-loi-43-4.html")).toBe(true);
    expect(isAllowed(rules, "/fr/rss/SyndicationRSS-210.html")).toBe(false);
    expect(isAllowed(rules, "/de/index.html")).toBe(false);
  });

  it("prefers a group that names our product token", () => {
    const rules = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: NorthlinePolicyIntelligence\nAllow: /bills\nDisallow: /\n");
    expect(isAllowed(rules, "/bills/C-15")).toBe(true);
    expect(isAllowed(rules, "/other")).toBe(false);
  });

  it("uses longest match, Allow on ties, and supports * and $ wildcards", () => {
    const rules = parseRobots("User-agent: *\nDisallow: /docs/\nAllow: /docs/public/\nDisallow: /*.pdf$\nDisallow: /search?q=*\n");
    expect(isAllowed(rules, "/docs/private/a.html")).toBe(false);
    expect(isAllowed(rules, "/docs/public/a.html")).toBe(true);
    expect(isAllowed(rules, "/files/x.pdf")).toBe(false);
    expect(isAllowed(rules, "/files/x.pdf?download=1")).toBe(true);
    expect(isAllowed(rules, "/search?q=tax")).toBe(false);
    const tie = parseRobots("User-agent: *\nDisallow: /a\nAllow: /a\n");
    expect(isAllowed(tie, "/a")).toBe(true);
  });

  it("treats an empty Disallow as no restriction", () => {
    expect(isAllowed(parseRobots("User-agent: *\nDisallow:\n"), "/anything")).toBe(true);
  });
});

describe("robots.txt fetching", () => {
  beforeEach(() => clearRobotsCache());
  const respond = (status: number, body = "") => (async () => new Response(body, { status })) as unknown as typeof fetch;

  it("allows everything when robots.txt is missing (4xx)", async () => {
    expect(await robotsAllows("https://a.example/x", "ua", respond(404))).toBe(true);
  });

  it("disallows everything when robots.txt errors (5xx) or is unreachable", async () => {
    expect(await robotsAllows("https://b.example/x", "ua", respond(503))).toBe(false);
    const failing = (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch;
    expect(await robotsAllows("https://c.example/x", "ua", failing)).toBe(false);
  });

  it("caches rules per origin", async () => {
    let calls = 0;
    const f = (async () => { calls++; return new Response("User-agent: *\nDisallow: /private\n", { status: 200 }); }) as unknown as typeof fetch;
    expect(await robotsAllows("https://d.example/public", "ua", f)).toBe(true);
    expect(await robotsAllows("https://d.example/private/1", "ua", f)).toBe(false);
    expect(calls).toBe(1);
  });
});

describe("Retry-After", () => {
  it("parses seconds and caps long waits", () => {
    expect(retryAfterMs("5")).toBe(5000);
    expect(retryAfterMs("3600")).toBe(120_000);
    expect(retryAfterMs(null)).toBeNull();
    expect(retryAfterMs("garbage")).toBeNull();
  });
});
