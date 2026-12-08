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

const FIELD_WEIGHTS: [keyof ClassificationInput, number][] = [
  ["title", 3],
  ["titleAlt", 3],
  ["summary", 2],
  ["institution", 1],
  ["body", 1],
];

export function classify(input: ClassificationInput): Classification {
  const fields = FIELD_WEIGHTS.map(([k, w]) => ({
    key: k,
    weight: w,
    text: normalizeText(k === "body" ? (input.body ?? "").slice(0, 15000) : (input[k] ?? "") as string),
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
    // Accept a topic on a title hit, on two or more distinct terms, or on strong repeated evidence.
    // A single incidental term in long text is not enough.
    const titleHit = hitFields.has("title") || hitFields.has("titleAlt");
    if (titleHit || terms.size >= 2 || score >= 6) {
      matches.push({ topic: topic.slug, score, terms: [...terms].slice(0, 8), fields: [...hitFields] });
    }
  }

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
          matches.push({ topic: t, score: 1, terms: [], fields: ["institution"] });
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
