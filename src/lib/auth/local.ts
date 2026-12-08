/**
 * Local auth provider — for development, CI and self-hosting without Supabase.
 * Users live in auth.users (same table Supabase Auth uses) with bcrypt hashes.
 * Sessions are HS256 JWTs in an httpOnly, SameSite=Lax cookie.
 */
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { randomBytes } from "node:crypto";
import { adminDb } from "../db";
import { sha256 } from "../ingestion/util";

export const LOCAL_SESSION_COOKIE = "nl_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

function secret(): Uint8Array {
  const s = process.env.LOCAL_AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("LOCAL_AUTH_SECRET (32+ chars) is required for the local auth provider");
  return new TextEncoder().encode(s);
}

export async function issueSession(userId: string, email: string): Promise<{ token: string; maxAge: number }> {
  const token = await new SignJWT({ email, role: "authenticated" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .setIssuer("northline-local")
    .sign(secret());
  return { token, maxAge: SESSION_TTL_SECONDS };
}

export async function verifySession(token: string | undefined): Promise<{ userId: string; email: string } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { issuer: "northline-local", algorithms: ["HS256"] });
    if (!payload.sub) return null;
    // Reject sessions for users that no longer exist.
    const [u] = await adminDb()`select id, email from auth.users where id = ${payload.sub}`;
    return u ? { userId: u.id as string, email: u.email as string } : null;
  } catch {
    return null;
  }
}

export async function localSignUp(email: string, password: string, fullName: string) {
  const sql = adminDb();
  const hash = await bcrypt.hash(password, 12);
  const rows = await sql`
    insert into auth.users (email, encrypted_password, email_confirmed_at, raw_user_meta_data)
    values (${email.toLowerCase()}, ${hash}, now(), ${sql.json({ full_name: fullName })})
    on conflict (email) do nothing
    returning id, email`;
  if (!rows.length) return { error: "An account with this email already exists." as const };
  return { userId: rows[0].id as string, email: rows[0].email as string };
}

export async function localSignIn(email: string, password: string) {
  const [u] = await adminDb()`select id, email, encrypted_password from auth.users where email = ${email.toLowerCase()}`;
  // Constant-ish time: always run a bcrypt comparison.
  const ok = await bcrypt.compare(password, (u?.encrypted_password as string) ?? "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva");
  if (!u || !ok) return { error: "Invalid email or password." as const };
  await adminDb()`update auth.users set last_sign_in_at = now() where id = ${u.id}`;
  return { userId: u.id as string, email: u.email as string };
}

export async function createResetToken(email: string): Promise<string | null> {
  const sql = adminDb();
  const [u] = await sql`select id from auth.users where email = ${email.toLowerCase()}`;
  if (!u) return null;
  const token = randomBytes(32).toString("base64url");
  await sql`insert into auth.local_reset_tokens (token_hash, user_id, expires_at)
            values (${sha256(token)}, ${u.id}, now() + interval '1 hour')`;
  return token;
}

export async function consumeResetToken(token: string, newPassword: string): Promise<boolean> {
  const sql = adminDb();
  return sql.begin(async (tx) => {
    const [t] = await tx`select user_id from auth.local_reset_tokens
                          where token_hash = ${sha256(token)} and used_at is null and expires_at > now() for update`;
    if (!t) return false;
    await tx`update auth.users set encrypted_password = ${await bcrypt.hash(newPassword, 12)}, updated_at = now() where id = ${t.user_id}`;
    await tx`update auth.local_reset_tokens set used_at = now() where token_hash = ${sha256(token)}`;
    return true;
  });
}
