/**
 * Plan entitlements. Prices are deliberately not defined here — they are set in
 * Stripe (STRIPE_PRICE_*) when the commercial launch is decided.
 */
export type PlanId = "starter" | "professional" | "enterprise";

export interface Entitlements {
  label: string;
  summary: string;
  maxTrackedItems: number;
  maxSavedSearches: number;
  maxMembers: number;
  aiAnalysis: boolean;
  reports: boolean;
  emailAlerts: boolean;
  realtimeAlerts: boolean;
  industries: number;
}

export const PLANS: Record<PlanId, Entitlements> = {
  starter: { label: "Starter", summary: "Core intelligence feed, basic search and a focused watchlist.", maxTrackedItems: 10, maxSavedSearches: 3, maxMembers: 1, aiAnalysis: false, reports: false, emailAlerts: true, realtimeAlerts: false, industries: 1 },
  professional: { label: "Professional", summary: "Industry intelligence, AI impact analysis, personalized alerts and reports.", maxTrackedItems: 100, maxSavedSearches: 25, maxMembers: 5, aiAnalysis: true, reports: true, emailAlerts: true, realtimeAlerts: true, industries: 3 },
  enterprise: { label: "Enterprise", summary: "Team collaboration, organization-wide reporting and custom coverage.", maxTrackedItems: 1000, maxSavedSearches: 200, maxMembers: 100, aiAnalysis: true, reports: true, emailAlerts: true, realtimeAlerts: true, industries: 6 },
};

export function entitlements(plan: string): Entitlements {
  return PLANS[(plan as PlanId)] ?? PLANS.starter;
}
