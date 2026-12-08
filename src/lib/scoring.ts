/**
 * Explainable significance (intrinsic to a development) and relevance
 * (specific to an organization's intelligence profile). Every point awarded
 * produces a human-readable reason; there is no opaque model score.
 */
import { matchKeywords } from "./classify";
import { BILL_STATUSES, type BillStatus } from "./legislation/status";
import { INDUSTRY_BY_SLUG, TOPIC_BY_SLUG, type IndustrySlug } from "./taxonomy";

export type Priority = "critical" | "high" | "medium" | "low";
export interface Reason { factor: string; label: string; points: number }

export interface SignificanceInput {
  type: string;
  status?: string | null;
  isGovernmentBill?: boolean | null;
  title: string;
  summary?: string | null;
  topicsCount: number;
  /** Gazette section the record was published under, when known. */
  section?: string | null;
}

/**
 * Machinery-of-government instruments: appointments, delegations, designation of the
 * minister responsible for a portfolio, routine disaster-assistance implementations.
 * They are official and verified, but rarely change obligations for a business.
 */
export function isAdministrativeInstrument(d: { title: string; section?: string | null }): boolean {
  if (d.section && /d[ée]crets administratifs/i.test(d.section)) return true;
  return /^(nomination|composition et mandat|d[ée]signation|ministre (d[ée]l[ée]gu[ée]e? )?responsable|mise en (œ|oe)uvre du programme g[ée]n[ée]ral d'assistance financi[èe]re lors de sinistres)\b/i.test(d.title.trim());
}

export function computeSignificance(d: SignificanceInput): { score: number; reasons: Reason[] } {
  const reasons: Reason[] = [];
  const add = (factor: string, label: string, points: number) => reasons.push({ factor, label, points });

  switch (d.type) {
    case "bill":
      if (d.isGovernmentBill) add("type", "Government bill — introduced by the government, which normally controls the legislative agenda", 45);
      else add("type", "Private member's or Senate public bill — historically far fewer of these become law", 20);
      break;
    case "regulation_final": add("type", "Final regulation published in an official gazette — legally binding once in force", 50); break;
    case "regulation_proposed": add("type", "Proposed regulation — published for comment; not yet in force", 45); break;
    case "consultation": add("type", "Official consultation — opportunity to make representations", 40); break;
    case "order":
      if (isAdministrativeInstrument(d)) add("type", "Administrative order (appointment, delegation or designation) — rarely changes business obligations", 12);
      else add("type", "Order, decision or ruling by a government body", 35);
      break;
    case "notice": add("type", "Official notice published by a government institution", 22); break;
    case "announcement": add("type", "Government announcement — statements of intent are not enacted policy or allocated funding", 22); break;
    default: add("type", "Other official publication", 15);
  }

  if (d.type === "bill" && d.status && d.status in BILL_STATUSES) {
    const st = d.status as BillStatus;
    const stagePoints: Partial<Record<BillStatus, number>> = {
      royal_assent: 25, in_force: 25, passed: 20, passed_one_chamber: 15, under_consideration: 10, in_committee: 8, introduced: 3,
      outside_order_of_precedence: -12, pro_forma: -40, defeated: -15, not_proceeded: -15, died_on_order_paper: -15,
    };
    const p = stagePoints[st] ?? 0;
    if (p !== 0) add("stage", `Legislative stage: ${BILL_STATUSES[st].label}`, p);
  }

  const text = `${d.title} ${d.summary ?? ""}`;
  if (d.type === "announcement" && /\$\s?\d|\d+(\.\d+)?\s?(million|billion|milliards?|millions?)/i.test(text)) {
    add("financial", "Mentions a dollar amount (an announced amount is not necessarily approved or allocated funding)", 10);
  }
  if (d.topicsCount >= 3) add("breadth", "Touches several policy areas", 5);

  const score = Math.max(0, Math.min(100, reasons.reduce((s, r) => s + r.points, 0)));
  return { score, reasons };
}

export interface RelevanceProfile {
  industries: string[];
  jurisdictions: string[];
  topics: string[];
  keywords: string[];
}

export interface RelevanceDevelopment {
  title: string;
  titleAlt?: string | null;
  summary?: string | null;
  body?: string | null;
  institution?: string | null;
  jurisdictionCode: string;
  industries: string[];
  topics: string[];
  significance: number;
  deadlineAt?: Date | null;
  lastChangedAt?: Date | null;
  type: string;
  status?: string | null;
  /** Why each industry was assigned (topic:… or institution:…), from classification. */
  industryReasons?: Record<string, string[]> | null;
  /** Topics found only in the body text (not title/summary) — weaker evidence. */
  secondaryTopics?: string[] | null;
}

export const CRITICAL_THRESHOLD = 75;
export const CRITICAL_MIN_SIGNIFICANCE = 45;
export const HIGH_THRESHOLD = 55;
export const HIGH_MIN_SIGNIFICANCE = 20;
/** Score ceiling for items below HIGH_MIN_SIGNIFICANCE: within Medium, under substantive items. */
const LOW_WEIGHT_CAP = 44;
/** …and when such an item names your subjects only in its full text: Low. */
const LOW_WEIGHT_BODY_ONLY_CAP = 34;
const SUBJECT_CAP = 50;

export function priorityFor(score: number): Priority {
  if (score >= CRITICAL_THRESHOLD) return "critical";
  if (score >= HIGH_THRESHOLD) return "high";
  if (score >= 35) return "medium";
  return "low";
}

export function computeRelevance(
  d: RelevanceDevelopment,
  p: RelevanceProfile,
  now: Date = new Date(),
): { score: number; priority: Priority; reasons: Reason[] } {
  const reasons: Reason[] = [];
  const add = (factor: string, label: string, points: number) => reasons.push({ factor, label, points });

  // Subject match. Industry, topic and keyword signals are correlated (industries are
  // derived from topics; keywords often repeat topic terms), so their sum is capped.
  const secondary = new Set(d.secondaryTopics ?? []);
  const industryHits = d.industries.filter((i) => p.industries.includes(i));
  if (industryHits.length) {
    const names = industryHits.map((i) => INDUSTRY_BY_SLUG[i as IndustrySlug]?.name ?? i).join(", ");
    // Evidence strength: subject in title/summary > subject only in full text > issuing department only.
    const reasonsFor = (i: string) => d.industryReasons?.[i] ?? ["topic:"];
    const topicReasons = industryHits.flatMap((i) => reasonsFor(i).filter((r) => r.startsWith("topic:")));
    if (!d.industryReasons || topicReasons.some((r) => r === "topic:" || !secondary.has(r.slice(6)))) add("industry", `Concerns your industry: ${names}`, 25);
    else if (topicReasons.length) add("industry", `Full text touches on your industry: ${names}`, 12);
    else add("industry", `Issued by a department responsible for your industry (${names})`, 12);
  }
  const topicHits = d.topics.filter((t) => p.topics.includes(t));
  if (topicHits.length) {
    const names = topicHits.map((t) => TOPIC_BY_SLUG[t]?.name ?? t).join(", ");
    if (topicHits.every((t) => secondary.has(t))) add("topic", `Full text discusses your tracked topics: ${names}`, 8);
    else add("topic", `Matches your tracked topics: ${names}`, Math.min(25, 15 + 5 * (topicHits.length - 1)));
  }
  const kwHead = matchKeywords(p.keywords, { title: d.title, titleAlt: d.titleAlt, summary: d.summary, institution: d.institution });
  const kwBody = kwHead.length ? [] : matchKeywords(p.keywords, { title: "", body: d.body });
  if (kwHead.length) add("keyword", `Title or summary mentions your keywords: ${kwHead.slice(0, 5).map((k) => `“${k}”`).join(", ")}`, 20);
  else if (kwBody.length) add("keyword", `Full text mentions your keywords: ${kwBody.slice(0, 5).map((k) => `“${k}”`).join(", ")}`, 10);
  const subjectPoints = reasons.reduce((s, r) => s + r.points, 0);
  if (subjectPoints > SUBJECT_CAP) add("overlap", "Overlapping subject signals counted once (subject match capped)", SUBJECT_CAP - subjectPoints);

  const subjectMatch = industryHits.length > 0 || topicHits.length > 0 || kwHead.length > 0 || kwBody.length > 0;

  if (p.jurisdictions.includes(d.jurisdictionCode)) {
    add("jurisdiction", d.jurisdictionCode === "CA" ? "Federal measure — you monitor federal developments" : "In a jurisdiction you operate in", 8);
  } else if (d.jurisdictionCode === "CA") {
    add("jurisdiction", "Federal measure — applies across Canada, including your jurisdictions", 4);
  } else {
    add("jurisdiction", "Outside your selected jurisdictions", -15);
  }

  // Intrinsic weight: binding regulations and advancing government bills outweigh announcements.
  const sig = Math.round(d.significance * 0.35);
  if (sig) add("significance", `Legal/regulatory significance ${d.significance}/100`, sig);

  if (d.deadlineAt && d.deadlineAt > now) {
    const days = Math.ceil((d.deadlineAt.getTime() - now.getTime()) / 86400000);
    if (days <= 7) add("urgency", `Deadline in ${days} day${days === 1 ? "" : "s"}`, 12);
    else if (days <= 30) add("urgency", `Deadline in ${days} days`, 8);
    else add("urgency", `Open for comment until ${d.deadlineAt.toISOString().slice(0, 10)}`, 3);
  }
  if (d.lastChangedAt && now.getTime() - d.lastChangedAt.getTime() < 7 * 86400000) {
    add("recency", "Changed in the last 7 days", 3);
  }
  if (d.type === "bill" && ["defeated", "not_proceeded", "died_on_order_paper", "pro_forma"].includes(d.status ?? "")) {
    add("stage", "Bill is no longer advancing", -15);
  }

  // "Critical" is reserved for items with legal or regulatory force (or close to it).
  const pre = reasons.reduce((s, r) => s + r.points, 0);
  if (pre >= CRITICAL_THRESHOLD && d.significance < CRITICAL_MIN_SIGNIFICANCE) {
    add("gate", "Announcements and notices without legal force are capped at High", CRITICAL_THRESHOLD - 1 - pre);
  }
  // "High" needs at least some legal or policy weight: purely administrative items stop at Medium.
  // They are also kept below substantive Medium items so they never crowd them out.
  // An appointment decree that mentions a ministry or sector in passing is not about it:
  // unless the title or summary names your subjects, such items stay Low.
  const pre2 = reasons.reduce((s, r) => s + r.points, 0);
  const headSubject = reasons.some((r) => (r.factor === "industry" && r.points >= 25) || (r.factor === "topic" && r.points >= 15) || (r.factor === "keyword" && r.points >= 20));
  if (d.significance < HIGH_MIN_SIGNIFICANCE && !headSubject && pre2 > LOW_WEIGHT_BODY_ONLY_CAP) {
    add("gate", "Administrative item (appointment, delegation, designation) that mentions your subjects only in its full text — kept at Low", LOW_WEIGHT_BODY_ONLY_CAP - pre2);
  } else if (pre2 > LOW_WEIGHT_CAP && d.significance < HIGH_MIN_SIGNIFICANCE) {
    add("gate", "Administrative items (appointments, delegations, designations) are capped at Medium", LOW_WEIGHT_CAP - pre2);
  }

  let score = reasons.reduce((s, r) => s + r.points, 0);
  if (!subjectMatch) {
    score = Math.min(score, 25);
    reasons.push({ factor: "gate", label: "No match with your industries, topics or keywords — capped at low priority", points: 0 });
  }
  score = Math.max(0, Math.min(100, score));
  return { score, priority: priorityFor(score), reasons };
}

export function relevanceHeadline(reasons: Reason[], priority: Priority): string {
  const top = reasons.filter((r) => r.points > 0 && ["industry", "topic", "keyword"].includes(r.factor)).map((r) => r.label);
  const why = top[0] ?? reasons.find((r) => r.points > 0)?.label ?? "general monitoring";
  return `${priority[0].toUpperCase()}${priority.slice(1)} relevance — ${why.charAt(0).toLowerCase()}${why.slice(1)}`;
}
