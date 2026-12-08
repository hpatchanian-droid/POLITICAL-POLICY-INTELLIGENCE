"use client";

import { useActionState, useTransition } from "react";
import { createReportAction, deleteReportAction } from "@/app/app/actions";
import { Button, Field, Input, Notice, Select } from "@/components/ui/primitives";

export function NewReportForm({ defaultFrom, defaultTo, aiAvailable }: { defaultFrom: string; defaultTo: string; aiAvailable: boolean }) {
  const [state, action, pending] = useActionState(createReportAction, undefined);
  return (
    <form action={action} className="space-y-4">
      {state?.error ? <Notice tone="red">{state.error}</Notice> : null}
      <Field label="Title" htmlFor="title"><Input id="title" name="title" required maxLength={160} defaultValue="Policy & regulatory update" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="From" htmlFor="from"><Input id="from" type="date" name="from" required defaultValue={defaultFrom} /></Field>
        <Field label="To" htmlFor="to"><Input id="to" type="date" name="to" required defaultValue={defaultTo} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Minimum priority" htmlFor="minPriority">
          <Select id="minPriority" name="minPriority" defaultValue="medium" className="w-full">
            <option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">All</option>
          </Select>
        </Field>
        <Field label="Scope" htmlFor="scope">
          <Select id="scope" name="scope" defaultValue="all" className="w-full">
            <option value="all">All relevant developments</option><option value="watchlist">Watchlist only</option>
          </Select>
        </Field>
      </div>
      <fieldset className="flex gap-4 text-sm text-fg-2">
        <legend className="mb-1 text-xs font-medium text-fg-2">Jurisdictions</legend>
        <label className="flex items-center gap-2"><input type="checkbox" name="jurisdictions" value="CA" defaultChecked /> Federal</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="jurisdictions" value="CA-QC" defaultChecked /> Quebec</label>
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-fg-2">
        <input type="checkbox" name="includeAnalysis" defaultChecked={aiAvailable} /> Include AI analysis where available (clearly labelled)
      </label>
      <Button type="submit" variant="primary" disabled={pending}>{pending ? "Generating…" : "Generate report"}</Button>
    </form>
  );
}

export function DeleteReportButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return <Button size="sm" variant="danger" disabled={pending} onClick={() => { if (confirm("Delete this report?")) start(() => deleteReportAction(id)); }}>Delete</Button>;
}

export function PrintButton() {
  return <Button size="sm" onClick={() => window.print()}>Print</Button>;
}
