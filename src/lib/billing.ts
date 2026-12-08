/**
 * Stripe integration. Prices are never defined in code: each plan maps to a Stripe
 * Price id supplied by environment (STRIPE_PRICE_*). When Stripe is not configured
 * the UI says so and no checkout is attempted.
 */
import Stripe from "stripe";
import { adminDb } from "./db";
import { env } from "./env";
import type { PlanId } from "./plans";

let client: Stripe | null = null;
export function stripe(): Stripe | null {
  const key = env().STRIPE_SECRET_KEY;
  if (!key) return null;
  client ??= new Stripe(key);
  return client;
}

export function priceFor(plan: PlanId): string | undefined {
  const e = env();
  return { starter: e.STRIPE_PRICE_STARTER, professional: e.STRIPE_PRICE_PROFESSIONAL, enterprise: e.STRIPE_PRICE_ENTERPRISE }[plan];
}

export function planForPrice(priceId: string | undefined | null): PlanId | null {
  if (!priceId) return null;
  const e = env();
  if (priceId === e.STRIPE_PRICE_STARTER) return "starter";
  if (priceId === e.STRIPE_PRICE_PROFESSIONAL) return "professional";
  if (priceId === e.STRIPE_PRICE_ENTERPRISE) return "enterprise";
  return null;
}

/** Applies a subscription's state to its organization. Idempotent. */
export async function applySubscription(sub: Stripe.Subscription, orgIdHint?: string | null) {
  const sql = adminDb();
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const plan = planForPrice(sub.items.data[0]?.price?.id);
  const orgId = orgIdHint ?? (sub.metadata?.organization_id || null);
  const where = orgId ? sql`id = ${orgId}` : sql`stripe_customer_id = ${customer}`;
  const status = sub.status; // active | trialing | past_due | canceled | unpaid | incomplete ...
  await sql`
    update public.organizations set
      stripe_customer_id = ${customer},
      stripe_subscription_id = ${sub.id},
      subscription_status = ${status},
      plan = coalesce(${status === "canceled" ? "starter" : plan}, plan)
    where ${where}`;
}

export async function handleStripeEvent(event: Stripe.Event) {
  const s = stripe();
  if (!s) return;
  switch (event.type) {
    case "checkout.session.completed": {
      const cs = event.data.object;
      if (cs.mode === "subscription" && cs.subscription) {
        const sub = await s.subscriptions.retrieve(typeof cs.subscription === "string" ? cs.subscription : cs.subscription.id);
        await applySubscription(sub, cs.client_reference_id);
      }
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await applySubscription(event.data.object);
      break;
  }
}
