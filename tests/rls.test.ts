import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminDb, closeDb, withUser } from "@/lib/db";
import { sha256 } from "@/lib/ingestion/util";
import { assertTestDatabase, createOrg, createUser } from "./db";

let A: { id: string; email: string }, B: { id: string; email: string }, V: { id: string; email: string };
let orgA: string, orgB: string;

beforeAll(async () => {
  await assertTestDatabase();
  A = await createUser("alice"); B = await createUser("bob"); V = await createUser("viewer");
  orgA = await createOrg(A.id, "Alpha Construction");
  orgB = await createOrg(B.id, "Beta Realty");
  await adminDb()`insert into public.organization_members (organization_id, user_id, role) values (${orgA}, ${V.id}, 'viewer')`;
  await withUser(A.id, async (tx) => {
    await tx`insert into public.saved_searches (organization_id, user_id, name, query) values (${orgA}, ${A.id}, 'A search', ${tx.json({ q: "housing" })})`;
    await tx`insert into public.tracked_items (organization_id, created_by, kind, value) values (${orgA}, ${A.id}, 'keyword', 'secret project')`;
    await tx`insert into public.reports (organization_id, created_by, title, params, content) values (${orgA}, ${A.id}, 'Board report', '{}', '{}')`;
  });
  await adminDb()`insert into public.notifications (user_id, organization_id, kind, title, dedupe_key) values (${A.id}, ${orgA}, 'system', 'For Alice only', 'rls-test')`;
});
afterAll(() => closeDb());

describe("organization isolation (RLS)", () => {
  it("a user cannot see another organization's data", async () => {
    const seen = await withUser(B.id, async (tx) => ({
      orgs: await tx`select id from public.organizations where id = ${orgA}`,
      members: await tx`select 1 from public.organization_members where organization_id = ${orgA}`,
      profile: await tx`select 1 from public.intelligence_profiles where organization_id = ${orgA}`,
      searches: await tx`select 1 from public.saved_searches where organization_id = ${orgA}`,
      tracked: await tx`select 1 from public.tracked_items where organization_id = ${orgA}`,
      reports: await tx`select 1 from public.reports where organization_id = ${orgA}`,
      notifications: await tx`select 1 from public.notifications where organization_id = ${orgA}`,
      audit: await tx`select 1 from public.audit_logs where organization_id = ${orgA}`,
      users: await tx`select 1 from public.profiles where id = ${A.id}`,
    }));
    for (const [table, rows] of Object.entries(seen)) expect(rows, table).toHaveLength(0);
  });

  it("places named in developments are read-only for users", async () => {
    const [d] = await adminDb()`select id from public.developments limit 1`;
    if (!d) return;
    await expect(withUser(A.id, (tx) => tx`insert into public.development_places (development_id, place_id, place_name, place_kind, province_code, lat, lon, mention, evidence)
      values (${d.id}, 'x-test', 'X', 'city', 'CA-ON', 45, -75, 'named', 'x')`)).rejects.toThrow();
    await expect(withUser(A.id, (tx) => tx`delete from public.development_places where development_id = ${d.id}`)).rejects.toThrow(/permission denied/);
  });

  it("organization listings only return the caller's own organizations", async () => {
    const forA = await withUser(A.id, (tx) => tx`select id from public.organizations`);
    const forB = await withUser(B.id, (tx) => tx`select id from public.organizations`);
    expect(forA.map((r) => r.id)).toEqual([orgA]);
    expect(forB.map((r) => r.id)).toEqual([orgB]);
  });

  it("a user cannot write into another organization", async () => {
    await expect(withUser(B.id, (tx) => tx`insert into public.tracked_items (organization_id, created_by, kind, value) values (${orgA}, ${B.id}, 'keyword', 'x')`)).rejects.toThrow();
    await expect(withUser(B.id, (tx) => tx`insert into public.organization_members (organization_id, user_id, role) values (${orgA}, ${B.id}, 'owner')`)).rejects.toThrow();
    const upd = await withUser(B.id, (tx) => tx`update public.organizations set name = 'pwned' where id = ${orgA} returning 1`);
    expect(upd).toHaveLength(0);
  });

  it("members see their own organization's shared data", async () => {
    const rows = await withUser(V.id, (tx) => tx`select title from public.reports where organization_id = ${orgA}`);
    expect(rows.map((r) => r.title)).toContain("Board report");
  });

  it("viewers cannot modify the watchlist or escalate their role", async () => {
    await expect(withUser(V.id, (tx) => tx`insert into public.tracked_items (organization_id, created_by, kind, value) values (${orgA}, ${V.id}, 'keyword', 'y')`)).rejects.toThrow();
    const r = await withUser(V.id, (tx) => tx`update public.organization_members set role = 'owner' where organization_id = ${orgA} and user_id = ${V.id} returning 1`).catch(() => []);
    expect(r).toHaveLength(0);
    const [{ role }] = await adminDb()`select role from public.organization_members where organization_id = ${orgA} and user_id = ${V.id}`;
    expect(role).toBe("viewer");
  });

  it("users cannot change billing fields, even as owner", async () => {
    await expect(withUser(A.id, (tx) => tx`update public.organizations set plan = 'enterprise' where id = ${orgA}`)).rejects.toThrow(/permission denied/);
    await expect(withUser(A.id, (tx) => tx`update public.organizations set subscription_status = 'active' where id = ${orgA}`)).rejects.toThrow(/permission denied/);
    const ok = await withUser(A.id, (tx) => tx`update public.organizations set name = 'Alpha Construction Inc.' where id = ${orgA} returning 1`);
    expect(ok).toHaveLength(1);
  });

  it("notifications are private to their recipient and only read_at is writable", async () => {
    expect(await withUser(V.id, (tx) => tx`select 1 from public.notifications where user_id = ${A.id}`)).toHaveLength(0);
    await expect(withUser(A.id, (tx) => tx`update public.notifications set title = 'x' where user_id = ${A.id}`)).rejects.toThrow(/permission denied/);
    const r = await withUser(A.id, (tx) => tx`update public.notifications set read_at = now() where user_id = ${A.id} returning 1`);
    expect(r.length).toBeGreaterThan(0);
  });

  it("users cannot change their profile email (used to match invitations)", async () => {
    await expect(withUser(A.id, (tx) => tx`update public.profiles set email = 'other@x.test' where id = ${A.id}`)).rejects.toThrow(/permission denied/);
  });

  it("invitations can only be accepted by the invited email address", async () => {
    const token = "invite-token-for-rls-test-" + Date.now();
    await adminDb()`insert into public.organization_invitations (organization_id, email, role, token_hash, invited_by, expires_at)
      values (${orgA}, ${"someone-else@test.invalid"}, 'analyst', ${sha256(token)}, ${A.id}, now() + interval '1 day')`;
    await expect(withUser(B.id, (tx) => tx`select public.accept_invitation(${sha256(token)})`)).rejects.toThrow(/different email/);
    const token2 = "invite-token-for-bob-" + Date.now();
    await adminDb()`insert into public.organization_invitations (organization_id, email, role, token_hash, invited_by, expires_at)
      values (${orgA}, ${B.email.toUpperCase()}, 'analyst', ${sha256(token2)}, ${A.id}, now() + interval '1 day')`;
    await withUser(B.id, (tx) => tx`select public.accept_invitation(${sha256(token2)})`);
    const [{ role }] = await adminDb()`select role from public.organization_members where organization_id = ${orgA} and user_id = ${B.id}`;
    expect(role).toBe("analyst");
    await expect(withUser(B.id, (tx) => tx`select public.accept_invitation(${sha256(token2)})`)).rejects.toThrow(/not found or expired/);
  });

  it("unauthenticated requests see nothing", async () => {
    const sql = adminDb();
    const rows = await sql.begin(async (tx) => {
      await tx`set local role anon`;
      return tx`select 1 from public.organizations`;
    }).catch(() => []);
    expect(rows).toHaveLength(0);
  });
});
