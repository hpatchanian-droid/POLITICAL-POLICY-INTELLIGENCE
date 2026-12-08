/**
 * Deterministic, explainable topic and industry classification.
 * Every assignment carries the exact terms and fields that produced it.
 */
import { INSTITUTION_HINTS, TOPICS, type IndustrySlug } from "./taxonomy";

/** Topics too broad to assign an industry on their own. */
const GENERIC_TOPICS = new Set(["government_funding", "labour_employment", "taxation"]);

export interface ClassificationInput {
  title: string;
  titleAlt?: string | null;
  summary?: string | null;
  body?: string | null;
  institution?: string | null;
}

export interface TopicMatch {
  topic: string;
  score: number;
  terms: string[];
  fields: string[];
  strength?: "primary" | "secondary";
}

export interface Classification {
  topics: string[];
  industries: IndustrySlug[];
  matches: TopicMatch[];
  industryReasons: Record<string, string[]>;
}

export function normalizeText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’‘`]/g, "'")
    .toLowerCase();
}

const termCache = new Map<string, RegExp>();
export function termRegex(term: string): RegExp {
  let re = termCache.get(term);
  if (!re) {
    const escaped = normalizeText(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    termCache.set(term, re);
  }
  return re;
}

/**
 * Removes ministerial portfolio titles from (normalized) French text, e.g.
 * "ministre responsable de l'habitation" in a release about an unrelated award.
 * A portfolio name says who is speaking, not what the release is about. Only a
 * short phrase ending at punctuation, a chained title or a typical announcement
 * verb is removed, so the substance of a sentence is never cut.
 */
// A minister's portfolio or a ministry's name — "ministre de l'Environnement, de la Lutte
// contre les changements climatiques et des Parcs", "ministère du Développement économique,
// de l'Innovation et de l'Énergie" — names an institution, not the subject of the item.
// The whole name is stripped, following its comma- and "et"-separated parts.
const FR_PREP = "(?:de la|de l'|des|du|de|a la|aux|au)";
const FR_NAME = "[a-z'\\- ]{2,70}?";
const FR_NAME_END = "(?=[,.;:()]|\\s+et\\s+|\\s+(?:(?:annonce|a annonce|devoile|lance|salue|souligne|participe|presente|confirme|invite|rappelle|tient|sera|est|mme)\\b|m\\.)|$)";
const FR_PORTFOLIO = new RegExp(
  `\\bminist(?:re|ere)s?\\s+(?:(?:deleguee?s?|associee?s?|responsables?)\\s+)*${FR_PREP}\\s*${FR_NAME}${FR_NAME_END}` +
    `(?:(?:\\s*,\\s*|\\s+et\\s+)${FR_PREP}\\s*${FR_NAME}${FR_NAME_END})*`,
  "g",
);
const FR_RESPONSIBLE = /\bet\s+responsables?\s+(?:de la|de l'|des|du|de)\s*[a-z'\- ]{2,70}?(?=[,.;:()]|$)/g;

export function stripPortfolioTitles(normalized: string): string {
  return normalized.replace(FR_PORTFOLIO, " ").replace(FR_RESPONSIBLE, " ");
}

const FIELD_WEIGHTS: [keyof ClassificationInput, number][] = [
  ["title", 3],
  ["titleAlt", 3],
  ["summary", 2],
  ["institution", 1],
  ["body", 1],
];

/**
 * A minister's office ("Cabinet de la ministre de X, ministre responsable de Y…")
 * names every portfolio the minister holds, so it says nothing about the subject
 * of a given release. Such publishers are not used as topic or industry evidence.
 */
export function isMinisterialOffice(institution: string | null | undefined): boolean {
  return !!institution && /^\s*cabinet\b|^\s*office of the (?:prime )?minister\b/i.test(institution);
}

export function classify(input: ClassificationInput): Classification {
  if (isMinisterialOffice(input.institution)) input = { ...input, institution: null };
  const fields = FIELD_WEIGHTS.map(([k, w]) => ({
    key: k,
    weight: w,
    text: ((t: string) => (k === "institution" ? t : stripPortfolioTitles(t)))(
      normalizeText(k === "body" ? (input.body ?? "").slice(0, 15000) : (input[k] ?? "") as string),
    ),
  })).filter((f) => f.text.length > 0);

  const matches: TopicMatch[] = [];
  for (const topic of TOPICS) {
    let score = 0;
    const terms = new Set<string>();
    const hitFields = new Set<string>();
    for (const term of [...topic.en, ...topic.fr]) {
      const re = termRegex(term);
      for (const f of fields) {
        if (re.test(f.text)) {
          score += f.weight;
          terms.add(term);
          hitFields.add(f.key);
        }
      }
    }
    if (!terms.size) continue;
    // Primary: the topic appears in the title or official summary. Secondary: body text only —
    // long releases mention many subjects in passing, so body-only evidence must be strong.
    const titleHit = hitFields.has("title") || hitFields.has("titleAlt");
    const summaryHit = hitFields.has("summary");
    const primary = titleHit || (summaryHit && (terms.size >= 2 || score >= 4));
    const secondary = !primary && terms.size >= 3;
    if (primary || secondary) {
      matches.push({ topic: topic.slug, score, terms: [...terms].slice(0, 8), fields: [...hitFields], strength: primary ? "primary" : "secondary" });
    }
  }
  // Keep secondary topics only when nothing primary was found, and then only the two strongest.
  const primaryMatches = matches.filter((m) => m.strength === "primary");
  if (primaryMatches.length) matches.splice(0, matches.length, ...primaryMatches);
  else matches.splice(0, matches.length, ...matches.sort((a, b) => b.score - a.score).slice(0, 2));

  const industryReasons: Record<string, string[]> = {};
  const addIndustry = (slug: IndustrySlug, reason: string) => {
    (industryReasons[slug] ??= []).push(reason);
  };

  for (const m of matches) {
    if (GENERIC_TOPICS.has(m.topic)) continue;
    const topic = TOPICS.find((t) => t.slug === m.topic)!;
    for (const ind of topic.industries) addIndustry(ind, `topic:${m.topic}`);
  }
  const institutionText = `${input.institution ?? ""}`;
  const topicSet = new Set(matches.map((m) => m.topic));
  for (const hint of INSTITUTION_HINTS) {
    if (institutionText && hint.pattern.test(institutionText)) {
      for (const ind of hint.industries) addIndustry(ind, `institution:${input.institution}`);
      for (const t of hint.topics) {
        if (!topicSet.has(t)) {
          topicSet.add(t);
          matches.push({ topic: t, score: 1, terms: [], fields: ["institution"], strength: "primary" });
        }
      }
    }
  }

  matches.sort((a, b) => b.score - a.score);
  return {
    topics: matches.map((m) => m.topic),
    industries: Object.keys(industryReasons) as IndustrySlug[],
    matches,
    industryReasons,
  };
}

/** Returns the user keywords that appear in a development's text. */
export function matchKeywords(keywords: string[], input: ClassificationInput): string[] {
  const text = normalizeText([input.title, input.titleAlt, input.summary, input.institution, (input.body ?? "").slice(0, 15000)].filter(Boolean).join(" \n "));
  return keywords.filter((k) => k.trim().length >= 2 && termRegex(k.trim()).test(text));
}
