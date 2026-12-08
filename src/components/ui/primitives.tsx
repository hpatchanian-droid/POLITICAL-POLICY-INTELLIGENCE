import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-signal-blue text-ink-950 hover:bg-[#78aefa] border border-transparent font-medium",
  secondary: "bg-ink-750 text-fg border border-line-strong hover:bg-ink-700",
  ghost: "bg-transparent text-fg-2 border border-transparent hover:bg-ink-750 hover:text-fg",
  danger: "bg-transparent text-signal-red border border-signal-red/40 hover:bg-signal-red/10",
};
const sizes = { sm: "h-7 px-2.5 text-xs", md: "h-9 px-3.5 text-sm", lg: "h-11 px-5 text-sm" };

export function Button({ variant = "secondary", size = "md", className, ...p }: ComponentProps<"button"> & { variant?: Variant; size?: keyof typeof sizes }) {
  return <button className={cn("inline-flex items-center justify-center gap-1.5 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-signal-blue", variants[variant], sizes[size], className)} {...p} />;
}

export function ButtonLink({ variant = "secondary", size = "md", className, ...p }: ComponentProps<typeof Link> & { variant?: Variant; size?: keyof typeof sizes }) {
  return <Link className={cn("inline-flex items-center justify-center gap-1.5 rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-signal-blue", variants[variant], sizes[size], className)} {...p} />;
}

export function Panel({ className, ...p }: ComponentProps<"section">) {
  return <section className={cn("rounded-lg border border-line bg-ink-850", className)} {...p} />;
}

export function PanelHeader({ title, description, actions, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 border-b border-line px-4 py-3", className)}>
      <div className="min-w-0">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-fg-2">{title}</h2>
        {description ? <p className="mt-0.5 text-xs text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-1 text-xs font-medium uppercase tracking-[0.08em] text-muted">{eyebrow}</div> : null}
        <h1 className="text-xl font-semibold tracking-tight text-fg">{title}</h1>
        {description ? <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Input({ className, ...p }: ComponentProps<"input">) {
  return <input className={cn("h-9 w-full rounded-md border border-line-strong bg-ink-900 px-3 text-sm text-fg placeholder:text-faint focus:border-signal-blue focus:outline-none", className)} {...p} />;
}

export function Textarea({ className, ...p }: ComponentProps<"textarea">) {
  return <textarea className={cn("w-full rounded-md border border-line-strong bg-ink-900 px-3 py-2 text-sm text-fg placeholder:text-faint focus:border-signal-blue focus:outline-none", className)} {...p} />;
}

export function Select({ className, ...p }: ComponentProps<"select">) {
  return <select className={cn("h-9 rounded-md border border-line-strong bg-ink-900 px-2.5 text-sm text-fg focus:border-signal-blue focus:outline-none", className)} {...p} />;
}

export function Label({ className, ...p }: ComponentProps<"label">) {
  return <label className={cn("mb-1.5 block text-xs font-medium text-fg-2", className)} {...p} />;
}

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="mt-1 text-xs text-faint">{hint}</p> : null}
    </div>
  );
}

const badgeTones = {
  neutral: "border-line-strong text-fg-2 bg-ink-750",
  blue: "border-signal-blue/40 text-signal-blue bg-signal-blue/10",
  green: "border-signal-green/40 text-signal-green bg-signal-green/10",
  amber: "border-signal-amber/40 text-signal-amber bg-signal-amber/10",
  red: "border-signal-red/40 text-signal-red bg-signal-red/10",
  violet: "border-signal-violet/40 text-signal-violet bg-signal-violet/10",
  muted: "border-line text-muted bg-transparent",
} as const;
export type BadgeTone = keyof typeof badgeTones;

export function Badge({ tone = "neutral", className, ...p }: ComponentProps<"span"> & { tone?: BadgeTone }) {
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none", badgeTones[tone], className)} {...p} />;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 h-8 w-8 rounded-full border border-dashed border-line-strong" aria-hidden />
      <p className="text-sm font-medium text-fg-2">{title}</p>
      {children ? <div className="mt-1 max-w-md text-xs text-muted">{children}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Notice({ tone = "blue", title, children }: { tone?: "blue" | "amber" | "red" | "green"; title?: string; children: ReactNode }) {
  const t = { blue: "border-signal-blue/30 bg-signal-blue/5", amber: "border-signal-amber/30 bg-signal-amber/5", red: "border-signal-red/30 bg-signal-red/5", green: "border-signal-green/30 bg-signal-green/5" }[tone];
  return (
    <div className={cn("rounded-md border px-3.5 py-2.5 text-sm text-fg-2", t)}>
      {title ? <div className="mb-0.5 font-medium text-fg">{title}</div> : null}
      {children}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="px-4 py-3">
      <div className="text-[11px] uppercase tracking-[0.08em] text-muted">{label}</div>
      <div className="tabular mt-1 text-2xl font-semibold text-fg">{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-faint">{sub}</div> : null}
    </div>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("h-5 w-5", className)} aria-hidden>
      <rect x="1" y="1" width="22" height="22" rx="5" fill="#111b2e" stroke="#2a3a57" />
      <path d="M6 17V7l6 7V7M18 7v10" stroke="#5b9bf8" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 12h6" stroke="#3fb68b" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
