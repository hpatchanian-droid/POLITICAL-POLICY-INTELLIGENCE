"use client";

import { useActionState, useState } from "react";
import { Button, Field, Input, Notice, Select, Textarea } from "@/components/ui/primitives";
import { COMPANY_TYPES, INDUSTRIES, TOPICS } from "@/lib/taxonomy";
import { cn } from "@/lib/cn";

export interface ProfileDefaults {
  companyName: string; industry: string; companyType: string; geography: string; jurisdictions: string[];
  industries: string[]; topics: string[]; keywords: string[]; regulatoryAreas: string[]; description: string;
}

type State = { error?: string; message?: string } | undefined;

const SUGGESTED: Record<string, string[]> = {
  construction: ["housing", "zoning_land_use", "infrastructure", "building_codes", "construction_labour", "public_procurement", "taxation"],
  real_estate: ["housing", "zoning_land_use", "taxation", "financial_regulation", "building_codes"],
  automotive_transportation: ["transportation_vehicles", "trade_tariffs", "environment_climate", "labour_employment"],
  financial_services: ["financial_regulation", "privacy_cyber", "consumer_competition", "taxation"],
  import_export: ["trade_tariffs", "transportation_vehicles", "taxation", "internal_trade"],
  energy_resources: ["energy", "natural_resources_mining", "environment_climate", "infrastructure"],
};

function Check({ name, value, label, defaultChecked, onChange }: { name: string; value: string; label: string; defaultChecked?: boolean; onChange?: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-md border border-line bg-ink-900 px-2.5 py-1.5 text-sm text-fg-2 has-[:checked]:border-signal-blue/60 has-[:checked]:text-fg">
      <input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} onChange={(e) => onChange?.(e.target.checked)} className="accent-[#5b9bf8]" />
      {label}
    </label>
  );
}

export function ProfileForm({ action, defaults, submitLabel, disabled }: {
  action: (s: State, f: FormData) => Promise<State>; defaults: ProfileDefaults; submitLabel: string; disabled?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [primary, setPrimary] = useState(defaults.industry);
  const [topicKey, setTopicKey] = useState(0);
  const [topics, setTopics] = useState<string[]>(defaults.topics);

  const applySuggestions = () => {
    setTopics((t) => [...new Set([...t, ...(SUGGESTED[primary] ?? [])])]);
    setTopicKey((k) => k + 1);
  };

  return (
    <form action={formAction} className="space-y-8">
      {state?.error ? <Notice tone="red">{state.error}</Notice> : null}
      {state?.message ? <Notice tone="green">{state.message}</Notice> : null}
      <fieldset disabled={disabled} className="space-y-8">
        <section className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name" htmlFor="companyName"><Input id="companyName" name="companyName" required defaultValue={defaults.companyName} placeholder="e.g. ABC Construction" /></Field>
          <Field label="Primary industry" htmlFor="industry">
            <Select id="industry" name="industry" required defaultValue={defaults.industry} onChange={(e) => setPrimary(e.target.value)} className="w-full">
              <option value="" disabled>Select…</option>
              {INDUSTRIES.map((i) => <option key={i.slug} value={i.slug}>{i.name}</option>)}
            </Select>
          </Field>
          <Field label="Company type" htmlFor="companyType">
            <Select id="companyType" name="companyType" required defaultValue={defaults.companyType} className="w-full">
              <option value="" disabled>Select…</option>
              {COMPANY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
          <Field label="Operating geography" htmlFor="geography" hint="Where you operate, e.g. “Greater Montréal and Québec City”.">
            <Input id="geography" name="geography" defaultValue={defaults.geography} />
          </Field>
        </section>

        <section>
          <h3 className="mb-1 text-sm font-medium text-fg">Jurisdictions to monitor</h3>
          <p className="mb-3 text-xs text-muted">Currently connected: federal and Quebec. Municipal coverage is planned and not yet available.</p>
          <div className="flex flex-wrap gap-2">
            <Check name="jurisdictions" value="CA" label="Federal (Canada)" defaultChecked={defaults.jurisdictions.includes("CA")} />
            <Check name="jurisdictions" value="CA-QC" label="Quebec" defaultChecked={defaults.jurisdictions.includes("CA-QC")} />
          </div>
        </section>

        <section>
          <h3 className="mb-1 text-sm font-medium text-fg">Industries affected by your business</h3>
          <p className="mb-3 text-xs text-muted">Include your own industry and any you depend on (e.g. suppliers, clients).</p>
          <div className="flex flex-wrap gap-2">
            {INDUSTRIES.map((i) => (
              <Check key={i.slug} name="industries" value={i.slug} label={i.short + (i.coverage === "deep" ? "" : "")} defaultChecked={defaults.industries.includes(i.slug)} />
            ))}
          </div>
        </section>

        <section>
          <div className="mb-3 flex items-end justify-between gap-4">
            <div>
              <h3 className="mb-1 text-sm font-medium text-fg">Topics of interest</h3>
              <p className="text-xs text-muted">Developments matching these topics are ranked higher.</p>
            </div>
            <Button type="button" size="sm" onClick={applySuggestions} disabled={!primary}>Add suggested topics for my industry</Button>
          </div>
          <div key={topicKey} className="flex flex-wrap gap-2">
            {TOPICS.map((t) => <Check key={t.slug} name="topics" value={t.slug} label={t.name} defaultChecked={topics.includes(t.slug)} />)}
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-2">
          <Field label="Keywords" htmlFor="keywords" hint="Comma-separated. Matched in English and French source text, e.g. “Régie du bâtiment, RBQ, development charges”.">
            <Textarea id="keywords" name="keywords" rows={3} defaultValue={defaults.keywords.join(", ")} />
          </Field>
          <Field label="Regulatory areas" htmlFor="regulatoryAreas" hint="Comma-separated, e.g. “contractor licensing, CCQ, energy efficiency”.">
            <Textarea id="regulatoryAreas" name="regulatoryAreas" rows={3} defaultValue={defaults.regulatoryAreas.join(", ")} />
          </Field>
        </section>

        <Field label="Company description (optional)" htmlFor="description" hint="Helps your team understand the profile. Not shared outside your organization.">
          <Textarea id="description" name="description" rows={3} defaultValue={defaults.description} />
        </Field>
      </fieldset>

      <div className={cn("flex items-center gap-3 border-t border-line pt-5")}>
        <Button type="submit" variant="primary" disabled={pending || disabled}>{pending ? "Saving…" : submitLabel}</Button>
        {disabled ? <span className="text-xs text-muted">Only organization admins can edit the intelligence profile.</span> : null}
      </div>
    </form>
  );
}
