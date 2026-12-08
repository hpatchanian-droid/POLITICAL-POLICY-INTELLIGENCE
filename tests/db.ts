/** Helpers for integration tests. Uses the dedicated test database (see vitest.config.ts). */
import { randomUUID } from "node:crypto";
import { adminDb, withUser } from "@/lib/db";

export async function assertTestDatabase() {
  const [{ db }] = await adminDb()`select current_database() as db`;
  if (!String(db).includes("test")) throw new Error(`Refusing to run integration tests against database "${db}"`);
  const [{ enc }] = await adminDb()`select pg_encoding_to_char(encoding) as enc from pg_database where datname = current_database()`;
  if (enc !== "UTF8") throw new Error(`Test database "${db}" uses ${enc}; recreate it as UTF8 to match Supabase (see README)`);
}

export async function createUser(label: string): Promise<{ id: string; email: string }> {
  const id = randomUUID();
  const email = `${label}-${id.slice(0, 8)}@test.invalid`;
  await adminDb()`insert into auth.users (id, email, raw_user_meta_data) values (${id}, ${email}, ${adminDb().json({ full_name: label })})`;
  return { id, email };
}

export async function createOrg(userId: string, name: string): Promise<string> {
  return withUser(userId, async (tx) => {
    const [r] = await tx`select public.create_organization(${name}, 'construction', 'General contractor', null) as id`;
    return r.id as string;
  });
}

export async function ensureTestSource(id = "test-source") {
  await adminDb()`insert into public.sources (id, name, jurisdiction_code, publisher, kind, homepage_url)
    values (${id}, 'Test source', 'CA', 'Test publisher', 'api', 'https://example.gc.ca/')
    on conflict (id) do nothing`;
  return id;
}
