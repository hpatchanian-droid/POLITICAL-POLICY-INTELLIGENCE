import Link from "next/link";
import { INDUSTRIES, JURISDICTION_OPTIONS, TOPICS, DEVELOPMENT_TYPES } from "@/lib/taxonomy";
import { BILL_STATUSES } from "@/lib/legislation/status";
import { Button, Input, Select } from "@/components/ui/primitives";
import { qs } from "@/lib/format";
import type { FeedFilters } from "@/lib/queries";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function readFilters(sp: Record<string, string | string[] | undefined>): FeedFilters & { page: number } {
  const one = (k: string) => {
    const v = sp[k];
    const s = Array.isArray(v) ? v[0] : v;
    return s && s.length <= 200 ? s : undefined;
  };
  const sort = one("sort");
  return {
    q: one("q"), jurisdiction: one("jurisdiction"), industry: one("industry"), topic: one("topic"),
    priority: one("priority"), type: one("type"), from: one("from"), to: one("to"), status: one("status"),
    sort: sort === "recent" ? "recent" : sort === "relevance" ? "relevance" : undefined,
    page: Math.max(1, Math.min(200, Number(one("page")) || 1)),
  };
}

type Field = "q" | "jurisdiction" | "industry" | "topic" | "priority" | "type" | "status" | "dates" | "sort";

export function FilterBar({ action, f, fields, hidden, extra }: {
  action: string; f: FeedFilters; fields: Field[]; hidden?: Record<string, string>;
  /** Page-specific controls, placed before the buttons. */
  extra?: React.ReactNode;
}) {
  const has = (x: Field) => fields.includes(x);
  return (
    <form action={action} className="mb-4 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-ink-850 p-3">
      {hidden ? Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />) : null}
      {has("q") ? (
        <div className="min-w-[220px] flex-1">
          <label className="mb-1 block text-[11px] text-muted" htmlFor="f-q">Keywords</label>
          <Input id="f-q" name="q" defaultValue={f.q} placeholder='e.g. "housing" or Bill C-5' />
        </div>
      ) : null}
      {has("jurisdiction") ? (
        <Sel label="Jurisdiction" name="jurisdiction" value={f.jurisdiction} options={JURISDICTION_OPTIONS.map((j) => [j.code, j.name])} />
      ) : null}
      {has("industry") ? <Sel label="Industry" name="industry" value={f.industry} options={INDUSTRIES.map((i) => [i.slug, i.short])} /> : null}
      {has("topic") ? <Sel label="Topic" name="topic" value={f.topic} options={TOPICS.map((t) => [t.slug, t.name])} /> : null}
      {has("priority") ? (
        <Sel label="Priority" name="priority" value={f.priority} options={[["critical", "Critical"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]]} />
      ) : null}
      {has("type") ? (
        <Sel label="Type" name="type" value={f.type} options={[["regulatory", "All regulatory"], ...Object.entries(DEVELOPMENT_TYPES).filter(([k]) => k !== "other")]} />
      ) : null}
      {has("status") ? (
        <Sel label="Bill status" name="status" value={f.status} options={Object.entries(BILL_STATUSES).map(([k, v]) => [k, v.label])} />
      ) : null}
      {has("dates") ? (
        <>
          <div><label className="mb-1 block text-[11px] text-muted" htmlFor="f-from">From</label><Input id="f-from" type="date" name="from" defaultValue={f.from} className="w-[150px]" /></div>
          <div><label className="mb-1 block text-[11px] text-muted" htmlFor="f-to">To</label><Input id="f-to" type="date" name="to" defaultValue={f.to} className="w-[150px]" /></div>
        </>
      ) : null}
      {has("sort") ? (
        <Sel label="Sort" name="sort" value={f.sort} placeholder="Relevance" options={[["recent", "Most recent"]]} />
      ) : null}
      {extra}
      <div className="flex gap-2">
        <Button type="submit" variant="primary">Apply</Button>
        <Link href={action + (hidden ? qs(hidden) : "")} className="inline-flex h-9 items-center px-2 text-xs text-muted hover:text-fg">Reset</Link>
      </div>
    </form>
  );
}

export function Sel({ label, name, value, options, placeholder = "All" }: { label: string; name: string; value?: string; options: (readonly [string, string] | string[])[]; placeholder?: string }) {
  return (
    <div>
      <label className="mb-1 block text-[11px] text-muted" htmlFor={`f-${name}`}>{label}</label>
      <Select id={`f-${name}`} name={name} defaultValue={value ?? ""} className="max-w-[200px]">
        <option value="">{placeholder}</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select>
    </div>
  );
}

export function Pagination({ base, params, page, total, pageSize }: { base: string; params: Record<string, string | undefined>; page: number; total: number; pageSize: number }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const link = (p: number) => base + qs({ ...params, page: p === 1 ? undefined : p });
  return (
    <div className="flex items-center justify-between border-t border-line px-4 py-3 text-xs text-muted">
      <span className="tabular">Page {page} of {pages} · {total.toLocaleString("en-CA")} results</span>
      <div className="flex gap-2">
        {page > 1 ? <Link className="rounded border border-line px-2 py-1 hover:bg-ink-800 hover:text-fg" href={link(page - 1)}>Previous</Link> : null}
        {page < pages ? <Link className="rounded border border-line px-2 py-1 hover:bg-ink-800 hover:text-fg" href={link(page + 1)}>Next</Link> : null}
      </div>
    </div>
  );
}

export function filterParams(f: FeedFilters): Record<string, string | undefined> {
  return { q: f.q, jurisdiction: f.jurisdiction, industry: f.industry, topic: f.topic, priority: f.priority, type: f.type, status: f.status, from: f.from, to: f.to, sort: f.sort };
}
