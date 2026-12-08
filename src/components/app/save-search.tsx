"use client";

import { useActionState } from "react";
import { saveSearchAction } from "@/app/app/actions";
import { Button, Input } from "@/components/ui/primitives";

export function SaveSearchForm({ query, suggestedName }: { query: Record<string, string>; suggestedName: string }) {
  const [state, action, pending] = useActionState(saveSearchAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="query" value={JSON.stringify(query)} />
      <Input name="name" defaultValue={suggestedName} maxLength={120} aria-label="Saved search name" className="h-8 w-56 text-xs" />
      <label className="flex items-center gap-1.5 text-xs text-fg-2"><input type="checkbox" name="alerts" defaultChecked /> Alert me on new matches</label>
      <Button type="submit" size="sm" disabled={pending}>Save search</Button>
      {state?.error ? <span className="text-xs text-signal-red">{state.error}</span> : null}
      {state?.message ? <span className="text-xs text-signal-green">{state.message}</span> : null}
    </form>
  );
}
