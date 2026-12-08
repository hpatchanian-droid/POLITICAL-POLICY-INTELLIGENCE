/**
 * Centralized, validated server environment. Never import from client components.
 * Optional integrations are detected here so the UI can show honest status
 * instead of pretending a missing integration works.
 */
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  // Supabase Auth (production auth provider)
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional(),
  // Local auth provider (development / self-hosted). Requires a 32+ char secret.
  AUTH_PROVIDER: z.enum(["supabase", "local"]).optional(),
  LOCAL_AUTH_SECRET: z.string().min(32).optional(),
  // AI
  AI_PROVIDER: z.enum(["anthropic", "none"]).default("anthropic"),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default("claude-opus-5-5"),
  // Email
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Northline Intelligence <alerts@example.com>"),
  // Billing
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_STARTER: z.string().optional(),
  STRIPE_PRICE_PROFESSIONAL: z.string().optional(),
  STRIPE_PRICE_ENTERPRISE: z.string().optional(),
  // Jobs
  CRON_SECRET: z.string().min(16).optional(),
  DEFAULT_PLAN: z.enum(["starter", "professional", "enterprise"]).default("professional"),
  INGEST_USER_AGENT: z
    .string()
    .default("NorthlinePolicyIntelligence/0.1 (+https://github.com/; official-source monitoring)"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function authProvider(): "supabase" | "local" {
  const e = env();
  if (e.AUTH_PROVIDER) return e.AUTH_PROVIDER;
  return e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_ANON_KEY ? "supabase" : "local";
}

export function integrations() {
  const e = env();
  return {
    auth: authProvider(),
    ai: e.AI_PROVIDER === "anthropic" && !!e.ANTHROPIC_API_KEY,
    email: !!e.RESEND_API_KEY,
    stripe: !!e.STRIPE_SECRET_KEY,
    cron: !!e.CRON_SECRET,
  };
}
