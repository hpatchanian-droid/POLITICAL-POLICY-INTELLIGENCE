import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/lib/db";
import { consumeResetToken, createResetToken, issueSession, localSignIn, localSignUp, verifySession } from "@/lib/auth/local";
import { rateLimit } from "@/lib/rate-limit";
import { assertTestDatabase } from "./db";

beforeAll(async () => {
  process.env.LOCAL_AUTH_SECRET ??= "test-secret-that-is-at-least-32-characters-long";
  await assertTestDatabase();
});
afterAll(() => closeDb());

describe("local auth provider", () => {
  const email = `auth-${Date.now()}@test.invalid`;

  it("signs up, rejects duplicates and wrong passwords, signs in", async () => {
    const r = await localSignUp(email, "a-strong-password-1", "Test User");
    expect("userId" in r).toBe(true);
    expect("error" in (await localSignUp(email.toUpperCase(), "another-password-2", "Dup"))).toBe(true);
    expect("error" in (await localSignIn(email, "wrong-password"))).toBe(true);
    expect("userId" in (await localSignIn(email, "a-strong-password-1"))).toBe(true);
  });

  it("issues sessions that verify, and rejects tampered tokens and deleted users", async () => {
    const r = await localSignIn(email, "a-strong-password-1");
    if (!r.userId) throw new Error("sign-in failed");
    const { token } = await issueSession(r.userId, email);
    expect((await verifySession(token))?.email).toBe(email);
    const ghost = await issueSession("00000000-0000-4000-8000-000000000001", "ghost@test.invalid");
    expect(await verifySession(ghost.token)).toBeNull();
    expect(await verifySession(token.slice(0, -2) + "xx")).toBeNull();
    expect(await verifySession(undefined)).toBeNull();
  });

  it("password reset tokens work once and change the password", async () => {
    const token = await createResetToken(email);
    expect(token).toBeTruthy();
    expect(await createResetToken("nobody@test.invalid")).toBeNull();
    expect(await consumeResetToken(token!, "a-brand-new-password-3")).toBe(true);
    expect(await consumeResetToken(token!, "reuse-attempt-password-4")).toBe(false);
    expect("userId" in (await localSignIn(email, "a-brand-new-password-3"))).toBe(true);
    expect("error" in (await localSignIn(email, "a-strong-password-1"))).toBe(true);
  });
});

describe("rate limiting", () => {
  it("allows up to the limit within the window, then blocks", async () => {
    const key = `test:${Date.now()}`;
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await rateLimit(key, 3, 60)).ok);
    expect(results).toEqual([true, true, true, false]);
  });
});
