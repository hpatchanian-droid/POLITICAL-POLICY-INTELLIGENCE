import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Logo } from "@/components/ui/primitives";
import { ProfileForm } from "@/components/app/profile-form";
import { requireUser } from "@/lib/auth/session";
import { adminDb } from "@/lib/db";
import { brand } from "@/config/brand";
import { createOrganizationAction } from "./actions";

export const metadata: Metadata = { title: "Set up your intelligence profile" };

export default async function OnboardingPage() {
  const user = await requireUser();
  const [m] = await adminDb()`select 1 from public.organization_members where user_id = ${user.userId} limit 1`;
  if (m) redirect("/app");
  return (
    <div className="min-h-screen">
      <header className="flex h-14 items-center gap-2 border-b border-line px-6 text-sm font-semibold"><Logo /> {brand.name}</header>
      <main className="mx-auto max-w-3xl px-6 py-10">
        <div className="mb-8">
          <div className="text-xs font-medium uppercase tracking-[0.08em] text-muted">Step 1 of 1 · Intelligence profile</div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Tell us what matters to your business</h1>
          <p className="mt-2 text-sm text-muted">We use this profile to rank every development by relevance to you and to explain why. You can change it at any time in Settings.</p>
        </div>
        <ProfileForm
          action={createOrganizationAction}
          submitLabel="Create workspace"
          defaults={{ companyName: "", industry: "", companyType: "", geography: "", jurisdictions: ["CA", "CA-QC"], industries: [], topics: [], keywords: [], regulatoryAreas: [], description: "" }}
        />
      </main>
    </div>
  );
}
