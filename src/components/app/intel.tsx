import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui/primitives";
import { BILL_STATUSES, type BillStatus } from "@/lib/legislation/status";
import { billStatusLabel, daysUntil, fmtDate, industryLabel, jurisdictionLabel, relTime, sourceLabel, typeLabel } from "@/lib/format";
import type { FeedItem, Priority } from "@/lib/queries";
import type { Reason } from "@/lib/scoring";
import { cn } from "@/lib/cn";
import { SaveToggle } from "./toggles";

const PRIORITY_TONE: Record<Priority, BadgeTone> = { critical: "red", high: "amber", medium: "blue", low: "muted" };

export function PriorityBadge({ priority }: { priority: Priority | null }) {
  if (!priority) return <Badge tone="muted">Unscored</Badge>;
  return <Badge tone={PRIORITY_TONE[priority]} className="uppercase tracking-wide">{priority}</Badge>;
}

export function PriorityBar({ priority }: { priority: Priority | null }) {
  const c = { critical: "bg-signal-red", high: "bg-signal-amber", medium: "bg-signal-blue", low: "bg-line-strong" }[priority ?? "low"];
  return <span aria-hidden className={cn("w-[3px] shrink-0 self-stretch rounded-full", c)} />;
}

export function TypeBadge({ type }: { type: string }) {
  const tone: BadgeTone = type === "bill" ? "violet" : type.startsWith("regulation") ? "blue" : type === "consultation" ? "amber" : "neutral";
  return <Badge tone={tone}>{typeLabel(type)}</Badge>;
}

export function JurisdictionBadge({ code }: { code: string }) {
  return <Badge tone="neutral" className="font-mono">{code === "CA" ? "FED" : code.replace("CA-", "")}</Badge>;
}

export function BillStatusBadge({ status }: { status: string | null }) {
  const tone = status && status in BILL_STATUSES ? BILL_STATUSES[status as BillStatus].tone : "muted";
  const map: Record<string, BadgeTone> = { info: "blue", warn: "amber", good: "green", bad: "red", muted: "muted" };
  return <Badge tone={map[tone] ?? "neutral"} title={status && status in BILL_STATUSES ? BILL_STATUSES[status as BillStatus].description : undefined}>{billStatusLabel(status)}</Badge>;
}

export function StatusLine({ item }: { item: Pick<FeedItem, "type" | "status" | "status_label"> }) {
  if (item.type === "bill") return <BillStatusBadge status={item.status} />;
  if (item.type === "regulation_proposed") return <Badge tone="amber">Proposed — not in force</Badge>;
  if (item.type === "regulation_final") return <Badge tone="green">Registered regulation</Badge>;
  if (item.type === "announcement") return <Badge tone="muted">Announcement</Badge>;
  return null;
}

export function ReasonsList({ reasons, compact }: { reasons: Reason[] | null; compact?: boolean }) {
  if (!reasons?.length) return null;
  const shown = reasons.filter((r) => r.points !== 0 || r.factor === "gate");
  return (
    <ul className={cn("space-y-1", compact ? "text-xs" : "text-sm")}>
      {shown.map((r, i) => (
        <li key={i} className="flex items-start gap-2 text-fg-2">
          <span className={cn("tabular mt-px w-9 shrink-0 text-right font-mono text-[11px]", r.points > 0 ? "text-signal-green" : r.points < 0 ? "text-signal-red" : "text-faint")}>
            {r.points > 0 ? `+${r.points}` : r.points}
          </span>
          <span>{r.label}</span>
        </li>
      ))}
    </ul>
  );
}

export function whyLine(reasons: Reason[] | null): string | null {
  if (!reasons?.length) return null;
  const top = reasons.filter((r) => r.points > 0).sort((a, b) => b.points - a.points).slice(0, 2).map((r) => r.label);
  return top.length ? top.join(" · ") : null;
}

export function DeadlineChip({ date }: { date: Date | string | null }) {
  const d = daysUntil(date);
  if (d === null) return null;
  if (d < 0) return <Badge tone="muted">Closed {fmtDate(date)}</Badge>;
  return <Badge tone={d <= 7 ? "red" : d <= 30 ? "amber" : "neutral"}>Deadline {fmtDate(date)} · {d}d</Badge>;
}

export function FeedRow({ item, showWhy = true }: { item: FeedItem; showWhy?: boolean }) {
  const why = showWhy ? whyLine(item.reasons) : null;
  return (
    <li className="group flex gap-3 px-4 py-3 hover:bg-ink-800/60">
      <PriorityBar priority={item.priority} />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          <PriorityBadge priority={item.priority} />
          <JurisdictionBadge code={item.jurisdiction_code} />
          <TypeBadge type={item.type} />
          <StatusLine item={item} />
          {item.deadline_at ? <DeadlineChip date={item.deadline_at} /> : null}
          {item.is_demo ? <Badge tone="red">DEMO</Badge> : null}
        </div>
        <Link href={`/app/developments/${item.id}`} className="block text-sm font-medium leading-snug text-fg hover:text-signal-blue">
          {item.title}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
          <span>{sourceLabel(item.source_id)}</span>
          {item.institution_name ? <span className="max-w-[28ch] truncate">{item.institution_name}</span> : null}
          <span title={item.activity_at ? fmtDate(item.activity_at) : undefined}>{relTime(item.activity_at)}</span>
          {item.industries.slice(0, 3).map((i) => <span key={i} className="text-faint">#{industryLabel(i).toLowerCase()}</span>)}
          {item.has_analysis ? <span className="text-signal-violet">AI analysis</span> : null}
        </div>
        {why ? <p className="mt-1.5 text-xs text-fg-2"><span className="text-faint">Why: </span>{why}</p> : null}
      </div>
      <div className="flex shrink-0 items-start opacity-70 group-hover:opacity-100">
        <SaveToggle developmentId={item.id} saved={item.saved} />
      </div>
    </li>
  );
}

export function FeedList({ items, empty }: { items: FeedItem[]; empty?: React.ReactNode }) {
  if (!items.length) return <>{empty}</>;
  return <ul className="divide-y divide-line">{items.map((i) => <FeedRow key={i.id} item={i} />)}</ul>;
}

export { jurisdictionLabel };
