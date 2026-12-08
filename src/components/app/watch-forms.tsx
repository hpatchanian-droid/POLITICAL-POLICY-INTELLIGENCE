"use client";

import { useActionState, useTransition } from "react";
import { X } from "lucide-react";
import { deleteSavedSearchAction, markNotificationsReadAction, trackValueAction, untrackAction } from "@/app/app/actions";
import { Button, Input, Select } from "@/components/ui/primitives";
import { TOPICS } from "@/lib/taxonomy";

export function AddWatchForm() {
  const [state, action, pending] = useActionState(trackValueAction, undefined);
  return (
    <div className="space-y-2">
      <form action={action} className="flex flex-wrap gap-2">
        <input type="hidden" name="kind" value="keyword" />
        <Input name="value" placeholder="Track a keyword, e.g. “prompt payment”" className="h-8 flex-1 text-xs" minLength={2} maxLength={80} required />
        <Button size="sm" type="submit" disabled={pending}>Add keyword</Button>
      </form>
      <form action={action} className="flex flex-wrap gap-2">
        <input type="hidden" name="kind" value="topic" />
        <Select name="value" className="h-8 flex-1 text-xs" required defaultValue="">
          <option value="" disabled>Choose a topic…</option>
          {TOPICS.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}
        </Select>
        <Button size="sm" type="submit" disabled={pending}>Add topic</Button>
      </form>
      {state?.error ? <p className="text-xs text-signal-red">{state.error}</p> : null}
      {state?.message ? <p className="text-xs text-signal-green">{state.message}</p> : null}
    </div>
  );
}

export function RemoveButton({ id, kind, label }: { id: string; kind: "tracked" | "search"; label: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} aria-label={label} title={label}
      onClick={() => start(() => (kind === "tracked" ? untrackAction(id) : deleteSavedSearchAction(id)))}
      className="rounded p-1 text-faint hover:bg-ink-700 hover:text-signal-red disabled:opacity-40">
      <X className="h-3.5 w-3.5" />
    </button>
  );
}

export function MarkAllRead({ disabled }: { disabled: boolean }) {
  const [pending, start] = useTransition();
  return <Button size="sm" disabled={disabled || pending} onClick={() => start(() => markNotificationsReadAction())}>Mark all as read</Button>;
}
