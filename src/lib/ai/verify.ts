/**
 * Mechanical citation verification: a citation counts as verified only if its
 * quote appears (whitespace/quote-normalized, case-insensitive) in the cited source.
 */
import type { Analysis, CitationT } from "./schema";

export function normalizeForMatch(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[’‘`´]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function verifyCitation(c: CitationT, sources: Map<string, string>): boolean {
  const src = sources.get(c.source_id);
  if (!src) return false;
  const q = normalizeForMatch(c.quote).replace(/^\.{3}|\.{3}$/g, "").trim();
  if (q.length < 8) return false;
  return normalizeForMatch(src).includes(q);
}

export type VerifiedCitation = CitationT & { verified: boolean };

/** Annotates every citation with `verified` and returns counts. */
export function verifyAnalysis(a: Analysis, sources: Map<string, string>) {
  let total = 0, verified = 0;
  const mark = (cs: CitationT[]): VerifiedCitation[] => cs.map((c) => {
    const ok = verifyCitation(c, sources);
    total++; if (ok) verified++;
    return { ...c, verified: ok };
  });
  const out = {
    ...a,
    verified_facts: a.verified_facts.map((f) => ({ ...f, citations: mark(f.citations) })),
    industries_affected: a.industries_affected.map((i) => ({ ...i, citations: mark(i.citations) })),
    business_implications: a.business_implications.map((b) => ({ ...b, citations: mark(b.citations) })),
    what_happens_next: a.what_happens_next.map((w) => ({ ...w, citations: mark(w.citations) })),
  };
  // A "verified fact" with no verified citation is demoted: it stays visible but flagged.
  const unsupportedFacts = out.verified_facts.filter((f) => !f.citations.some((c) => c.verified)).length;
  return { analysis: out, total, verified, unsupportedFacts };
}
