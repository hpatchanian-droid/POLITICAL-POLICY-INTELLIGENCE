/**
 * Applies SQL migrations in supabase/migrations in filename order, tracking them in
 * public.schema_migrations. Against a plain Postgres (no `auth` schema) it first applies
 * the local Supabase shim. Against Supabase you may use this or `supabase db push`.
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const [{ exists }] = await sql`select to_regclass('auth.users') is not null as exists`;
    if (!exists) {
      if (process.env.ALLOW_LOCAL_SHIM === "false") throw new Error("auth schema missing and ALLOW_LOCAL_SHIM=false");
      console.log("• auth schema not found — applying local Supabase shim (development only)");
      await sql.unsafe(fs.readFileSync(path.join("supabase/local/0000_supabase_shim.sql"), "utf8"));
    }
    await sql`create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const applied = new Set((await sql`select name from public.schema_migrations`).map((r) => r.name as string));
    const dir = path.join("supabase/migrations");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    let count = 0;
    for (const f of files) {
      if (applied.has(f)) continue;
      const body = fs.readFileSync(path.join(dir, f), "utf8");
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into public.schema_migrations (name) values (${f})`;
      });
      console.log(`✓ applied ${f}`);
      count++;
    }
    console.log(count ? `${count} migration(s) applied` : "Database is up to date");
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  console.error("Migration failed:", e.message);
  process.exit(1);
});
