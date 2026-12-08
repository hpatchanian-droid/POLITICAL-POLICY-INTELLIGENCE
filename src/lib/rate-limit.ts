/** Fixed-window rate limiter backed by Postgres (works across serverless instances). */
import { adminDb } from "./db";

export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<{ ok: boolean; remaining: number }> {
  const [row] = await adminDb()`
    insert into public.rate_limits (key, window_start, count) values (${key}, now(), 1)
    on conflict (key) do update set
      count = case when rate_limits.window_start < now() - (${windowSeconds} || ' seconds')::interval then 1 else rate_limits.count + 1 end,
      window_start = case when rate_limits.window_start < now() - (${windowSeconds} || ' seconds')::interval then now() else rate_limits.window_start end
    returning count`;
  const count = row.count as number;
  return { ok: count <= limit, remaining: Math.max(0, limit - count) };
}
