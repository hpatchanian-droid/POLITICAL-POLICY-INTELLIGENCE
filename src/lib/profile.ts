import { z } from "zod";
import { COMPANY_TYPES, INDUSTRIES, TOPICS } from "./taxonomy";

const list = (max: number) =>
  z.string().optional().default("").transform((s) =>
    [...new Set(s.split(/[,\n]/).map((x) => x.trim()).filter((x) => x.length >= 2 && x.length <= 80))].slice(0, max));

export const ProfileInput = z.object({
  companyName: z.string().trim().min(1, "Enter your company name.").max(200),
  industry: z.enum(INDUSTRIES.map((i) => i.slug) as [string, ...string[]], { message: "Choose your primary industry." }),
  companyType: z.string().refine((v) => COMPANY_TYPES.includes(v), "Choose a company type."),
  geography: z.string().trim().max(200).optional().default(""),
  jurisdictions: z.array(z.enum(["CA", "CA-QC"])).min(1, "Select at least one jurisdiction."),
  industries: z.array(z.enum(INDUSTRIES.map((i) => i.slug) as [string, ...string[]])).default([]),
  topics: z.array(z.enum(TOPICS.map((t) => t.slug) as [string, ...string[]])).default([]),
  keywords: list(30),
  regulatoryAreas: list(20),
  description: z.string().trim().max(2000).optional().default(""),
});
export type ProfileInputT = z.infer<typeof ProfileInput>;

export function parseProfileForm(form: FormData) {
  return ProfileInput.safeParse({
    companyName: form.get("companyName"),
    industry: form.get("industry"),
    companyType: form.get("companyType"),
    geography: form.get("geography") ?? "",
    jurisdictions: form.getAll("jurisdictions"),
    industries: form.getAll("industries"),
    topics: form.getAll("topics"),
    keywords: form.get("keywords") ?? "",
    regulatoryAreas: form.get("regulatoryAreas") ?? "",
    description: form.get("description") ?? "",
  });
}
