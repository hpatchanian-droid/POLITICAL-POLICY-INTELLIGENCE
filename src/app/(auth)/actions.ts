"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { authProvider } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { consumeResetToken, createResetToken, issueSession, LOCAL_SESSION_COOKIE, localSignIn, localSignUp } from "@/lib/auth/local";
import { supabaseServer } from "@/lib/auth/supabase";
import { emailLayout, escapeHtml, sendEmail } from "@/lib/email";

export type FormState = { error?: string; message?: string; fields?: Record<string, string> } | undefined;

const PASSWORD = z.string().min(10, "Use at least 10 characters.").max(200);
const EMAIL = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);

async function clientKey(prefix: string) {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "unknown";
  return `${prefix}:${ip}`;
}

async function setLocalCookie(userId: string, email: string) {
  const { token, maxAge } = await issueSession(userId, email);
  (await cookies()).set(LOCAL_SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge,
  });
}

function safeNext(next: FormDataEntryValue | null): string {
  const n = typeof next === "string" ? next : "";
  return n.startsWith("/") && !n.startsWith("//") && !n.includes("\\") && n.length < 300 ? n : "/app";
}

export async function signUpAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ fullName: z.string().trim().min(1, "Enter your name.").max(120), email: EMAIL, password: PASSWORD })
    .safeParse({ fullName: form.get("fullName"), email: form.get("email"), password: form.get("password") });
  const fields = { fullName: String(form.get("fullName") ?? ""), email: String(form.get("email") ?? "") };
  if (!parsed.success) return { error: parsed.error.issues[0].message, fields };
  const next = form.get("next") ? safeNext(form.get("next")) : "/onboarding";
  if (!(await rateLimit(await clientKey("signup"), 10, 3600)).ok) return { error: "Too many attempts. Try again later.", fields };

  if (authProvider() === "supabase") {
    const supabase = await supabaseServer();
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email, password: parsed.data.password,
      options: { data: { full_name: parsed.data.fullName }, emailRedirectTo: `${process.env.APP_URL}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    if (error) return { error: error.message, fields };
    if (!data.session) return { message: "Check your email to confirm your account, then sign in." };
    redirect(next);
  }
  const res = await localSignUp(parsed.data.email, parsed.data.password, parsed.data.fullName);
  if ("error" in res) return { error: res.error, fields };
  await setLocalCookie(res.userId, res.email);
  redirect(next);
}

export async function signInAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ email: EMAIL, password: z.string().min(1, "Enter your password.") })
    .safeParse({ email: form.get("email"), password: form.get("password") });
  const fields = { email: String(form.get("email") ?? "") };
  if (!parsed.success) return { error: parsed.error.issues[0].message, fields };
  const rl = await rateLimit(await clientKey("login"), 20, 900);
  const rlUser = await rateLimit(`login-user:${parsed.data.email}`, 10, 900);
  if (!rl.ok || !rlUser.ok) return { error: "Too many sign-in attempts. Wait a few minutes and try again.", fields };

  if (authProvider() === "supabase") {
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.signInWithPassword({ email: parsed.data.email, password: parsed.data.password });
    if (error) return { error: "Invalid email or password.", fields };
  } else {
    const res = await localSignIn(parsed.data.email, parsed.data.password);
    if ("error" in res) return { error: res.error, fields };
    await setLocalCookie(res.userId, res.email);
  }
  redirect(safeNext(form.get("next")));
}

export async function signOutAction() {
  if (authProvider() === "supabase") {
    const supabase = await supabaseServer();
    await supabase.auth.signOut();
  } else {
    (await cookies()).delete(LOCAL_SESSION_COOKIE);
  }
  redirect("/login");
}

export async function forgotPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = EMAIL.safeParse(form.get("email"));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (!(await rateLimit(await clientKey("reset"), 5, 3600)).ok) return { error: "Too many requests. Try again later." };
  const generic = { message: "If an account exists for this address, a reset link has been sent." };

  if (authProvider() === "supabase") {
    const supabase = await supabaseServer();
    await supabase.auth.resetPasswordForEmail(parsed.data, { redirectTo: `${process.env.APP_URL}/auth/callback?next=/reset-password` });
    return generic;
  }
  const token = await createResetToken(parsed.data);
  if (token) {
    const link = `${process.env.APP_URL ?? "http://localhost:3000"}/reset-password?token=${token}`;
    await sendEmail({
      to: parsed.data, kind: "password_reset", subject: "Reset your Northline password",
      text: `Use this link to reset your password (valid for 1 hour): ${link}\nIf you did not request this, ignore this email.`,
      html: emailLayout("Reset your password", `<p>Use the link below to reset your password. It is valid for one hour.</p><p><a href="${escapeHtml(link)}">Reset password</a></p><p style="color:#6b778c;font-size:12px">If you did not request this, you can ignore this email.</p>`),
    });
  }
  return generic;
}

export async function resetPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ password: PASSWORD, confirm: z.string() }).safeParse({ password: form.get("password"), confirm: form.get("confirm") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (parsed.data.password !== parsed.data.confirm) return { error: "Passwords do not match." };

  if (authProvider() === "supabase") {
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
    if (error) return { error: "This reset link is invalid or has expired. Request a new one." };
    redirect("/app");
  }
  const token = String(form.get("token") ?? "");
  if (!token || !(await consumeResetToken(token, parsed.data.password))) {
    return { error: "This reset link is invalid or has expired. Request a new one." };
  }
  redirect("/login?reset=1");
}
