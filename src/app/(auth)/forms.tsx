"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button, Field, Input, Notice } from "@/components/ui/primitives";
import { forgotPasswordAction, resetPasswordAction, signInAction, signUpAction, type FormState } from "./actions";

function Status({ state }: { state: FormState }) {
  if (state?.error) return <Notice tone="red">{state.error}</Notice>;
  if (state?.message) return <Notice tone="green">{state.message}</Notice>;
  return null;
}

export function LoginForm({ next, reset }: { next?: string; reset?: boolean }) {
  const [state, action, pending] = useActionState(signInAction, undefined);
  return (
    <form action={action} className="space-y-4">
      {reset ? <Notice tone="green">Password updated. Sign in with your new password.</Notice> : null}
      <Status state={state} />
      <input type="hidden" name="next" value={next ?? "/app"} />
      <Field label="Work email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required defaultValue={state?.fields?.email} /></Field>
      <Field label="Password" htmlFor="password"><Input id="password" name="password" type="password" autoComplete="current-password" required /></Field>
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</Button>
      <div className="flex justify-between text-xs text-muted">
        <Link href="/forgot-password" className="hover:text-fg">Forgot password?</Link>
        <Link href="/register" className="hover:text-fg">Create an account</Link>
      </div>
    </form>
  );
}

export function RegisterForm({ next, email }: { next?: string; email?: string }) {
  const [state, action, pending] = useActionState(signUpAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <Status state={state} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <Field label="Full name" htmlFor="fullName"><Input id="fullName" name="fullName" autoComplete="name" required defaultValue={state?.fields?.fullName} /></Field>
      <Field label="Work email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required defaultValue={state?.fields?.email ?? email} /></Field>
      <Field label="Password" htmlFor="password" hint="At least 10 characters."><Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>{pending ? "Creating account…" : "Create account"}</Button>
      <p className="text-center text-xs text-muted"> Already have an account? <Link href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"} className="text-fg-2 hover:text-fg">Sign in</Link></p>
    </form>
  );
}

export function ForgotForm() {
  const [state, action, pending] = useActionState(forgotPasswordAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <Status state={state} />
      <Field label="Work email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>{pending ? "Sending…" : "Send reset link"}</Button>
      <p className="text-center text-xs text-muted"><Link href="/login" className="hover:text-fg">Back to sign in</Link></p>
    </form>
  );
}

export function ResetForm({ token }: { token?: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <Status state={state} />
      <input type="hidden" name="token" value={token ?? ""} />
      <Field label="New password" htmlFor="password" hint="At least 10 characters."><Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
      <Field label="Confirm new password" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required /></Field>
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>{pending ? "Saving…" : "Set new password"}</Button>
    </form>
  );
}
