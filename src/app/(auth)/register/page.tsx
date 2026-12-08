import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { RegisterForm } from "../forms";

export const metadata: Metadata = { title: "Create account" };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string; email?: string }> }) {
  const sp = await searchParams;
  const next = sp.next?.startsWith("/invite/") ? sp.next : undefined;
  if (await getSession()) redirect(next ?? "/app");
  return (
    <>
      <h1 className="mb-1 text-lg font-semibold">Create your account</h1>
      <p className="mb-6 text-sm text-muted">{next ? "After creating your account you'll join the organization that invited you." : "You will set up your organization and intelligence profile next."}</p>
      <RegisterForm next={next} email={sp.email?.slice(0, 254)} />
    </>
  );
}
