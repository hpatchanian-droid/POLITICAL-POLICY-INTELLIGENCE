import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { adminDb, withUser } from "@/lib/db";
import { sha256 } from "@/lib/ingestion/util";
import { ButtonLink, Logo, Notice } from "@/components/ui/primitives";
import { brand } from "@/config/brand";

export const metadata = { title: "Accept invitation" };

async function accept(token: string) {
  "use server";
  const user = await getSession();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
  try {
    await withUser(user.userId, (tx) => tx`select public.accept_invitation(${sha256(token)})`);
  } catch (e) {
    redirect(`/invite/${token}?error=${encodeURIComponent((e as Error).message.slice(0, 120))}`);
  }
  redirect("/app");
}

export default async function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) redirect("/");
  const [inv] = await adminDb()`select i.email, i.role, i.expires_at, i.accepted_at, o.name as org from public.organization_invitations i
    join public.organizations o on o.id = i.organization_id where i.token_hash = ${sha256(token)}`;
  const user = await getSession();
  const valid = inv && !inv.accepted_at && new Date(inv.expires_at as Date) > new Date();
  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-md rounded-lg border border-line bg-ink-850 p-6">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold"><Logo />{brand.name}</div>
        {!valid ? (
          <Notice tone="amber" title="This invitation is no longer valid">It may have expired or already been used. Ask your administrator for a new one.</Notice>
        ) : (
          <>
            <h1 className="text-lg font-semibold">Join {inv.org as string}</h1>
            <p className="mt-1 text-sm text-muted">You&apos;ve been invited as <strong className="text-fg-2">{inv.role as string}</strong>. This invitation is for {inv.email as string}.</p>
            {error ? <div className="mt-3"><Notice tone="red">{error}</Notice></div> : null}
            <div className="mt-5">
              {user ? (
                <form action={accept.bind(null, token)}><button className="h-9 rounded-md bg-signal-blue px-4 text-sm font-medium text-ink-950">Accept and join</button></form>
              ) : (
                <div className="flex gap-2">
                  <ButtonLink variant="primary" href={`/register?next=${encodeURIComponent(`/invite/${token}`)}&email=${encodeURIComponent(inv.email as string)}`}>Create account</ButtonLink>
                  <ButtonLink href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}>Sign in</ButtonLink>
                </div>
              )}
            </div>
          </>
        )}
        <p className="mt-6 text-xs text-faint"><Link href="/" className="hover:text-fg">{brand.product}</Link></p>
      </div>
    </div>
  );
}
