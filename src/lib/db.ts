/**
 * Database access.
 *
 * - `adminDb()` connects as the database owner (service role): used ONLY by
 *   ingestion, background jobs, webhooks and trusted server code that must
 *   bypass RLS. Never pass user input into it without explicit authorization.
 * - `withUser(userId, fn)` runs `fn` inside a transaction with
 *   `role authenticated` and `request.jwt.claims` set, exactly like Supabase's
 *   PostgREST does, so every row-level-security policy applies. All
 *   user-facing reads/writes go through this.
 */
import postgres from "postgres";
import { env } from "./env";

type Sql = postgres.Sql<Record<string, unknown>>;
export type Tx = postgres.TransactionSql<Record<string, unknown>>;

const globalForDb = globalThis as unknown as { __northlineSql?: Sql };

export function adminDb(): Sql {
  if (!globalForDb.__northlineSql) {
    const url = env().DATABASE_URL;
    globalForDb.__northlineSql = postgres(url, {
      max: Number(process.env.DATABASE_POOL_MAX ?? 5),
      idle_timeout: 20,
      prepare: !/pooler\.supabase|:6543\//.test(url), // transaction-mode pooler does not support prepared statements
      onnotice: () => {},
      transform: { undefined: null },
    });
  }
  return globalForDb.__northlineSql;
}

export async function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error("invalid user id");
  const claims = JSON.stringify({ sub: userId, role: "authenticated" });
  const result = await adminDb().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${claims}, true)`;
    await tx`set local role authenticated`;
    return fn(tx);
  });
  return result as T;
}

export async function closeDb() {
  if (globalForDb.__northlineSql) {
    await globalForDb.__northlineSql.end({ timeout: 5 });
    globalForDb.__northlineSql = undefined;
  }
}
