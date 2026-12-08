"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { withUser } from "@/lib/db";
import { parseProfileForm } from "@/lib/profile";
import { recomputeRelevance } from "@/lib/relevance";
import { rateLimit } from "@/lib/rate-limit";

export async function createOrganizationAction(_: unknown, form: FormData): Promise<{ error?: string } | undefined> {
  const user = await requireUser();
  const parsed = parseProfileForm(form);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (!(await rateLimit(`org-create:${user.userId}`, 5, 3600)).ok) return { error: "Too many organizations created recently." };
  const p = parsed.data;
  const industries = [...new Set([p.industry, ...p.industries])];
  const orgId = await withUser(user.userId, async (tx) => {
    const [row] = await tx`select public.create_organization(${p.companyName}, ${p.industry}, ${p.companyType}, ${p.description || null}) as id`;
    const id = row.id as string;
    await tx`update public.intelligence_profiles set industries = ${industries}, jurisdictions = ${p.jurisdictions},
      topics = ${p.topics}, keywords = ${p.keywords}, regulatory_areas = ${p.regulatoryAreas}, geography = ${p.geography || null},
      company_description = ${p.description || null}, updated_by = ${user.userId}, updated_at = now()
      where organization_id = ${id}`;
    return id;
  });
  await recomputeRelevance({ orgIds: [orgId] });
  redirect("/app");
}
