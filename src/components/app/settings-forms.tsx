"use client";

import { useActionState, useState, useTransition } from "react";
import {
  changeMemberRoleAction, inviteMemberAction, openBillingPortalAction, removeMemberAction,
  startCheckoutAction, updateNotificationPrefsAction,
} from "@/app/app/actions";
import { Button, Input, Notice, Select } from "@/components/ui/primitives";

const KINDS: [string, string][] = [
  ["new_bill", "New bills"], ["bill_status", "Bill status changes"], ["new_regulation", "New regulations"],
  ["consultation", "Consultations"], ["deadline", "Approaching deadlines"], ["announcement", "Government announcements"],
  ["tracked_change", "Watchlist changes"], ["saved_search", "Saved search matches"],
];

export function NotificationPrefsForm({ prefs, realtimeAllowed, emailConfigured }: {
  prefs: { in_app: boolean; email_enabled: boolean; frequency: string; min_priority: string; kinds: string[] };
  realtimeAllowed: boolean; emailConfigured: boolean;
}) {
  const [state, action, pending] = useActionState(updateNotificationPrefsAction, undefined);
  return (
    <form action={action} className="space-y-4">
      {!emailConfigured ? <Notice tone="amber">Email delivery is not configured on this deployment. Preferences are saved and will apply once it is.</Notice> : null}
      <div className="flex flex-wrap gap-6 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" name="in_app" defaultChecked={prefs.in_app} /> In-app alerts</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="email_enabled" defaultChecked={prefs.email_enabled} /> Email alerts</label>
      </div>
      <div className="flex flex-wrap gap-4">
        <div>
          <label className="mb-1 block text-xs text-fg-2" htmlFor="frequency">Email frequency</label>
          <Select id="frequency" name="frequency" defaultValue={prefs.frequency}>
            <option value="realtime" disabled={!realtimeAllowed}>Real-time{realtimeAllowed ? "" : " (not in plan)"}</option>
            <option value="daily">Daily digest</option>
            <option value="weekly">Weekly digest</option>
            <option value="off">Off</option>
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-fg-2" htmlFor="min_priority">Minimum priority</label>
          <Select id="min_priority" name="min_priority" defaultValue={prefs.min_priority}>
            <option value="critical">Critical only</option><option value="high">High and above</option>
            <option value="medium">Medium and above</option><option value="low">Everything</option>
          </Select>
        </div>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-xs text-fg-2">Alert types</legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {KINDS.map(([k, l]) => (
            <label key={k} className="flex items-center gap-2 text-sm text-fg-2"><input type="checkbox" name="kinds" value={k} defaultChecked={prefs.kinds.includes(k)} /> {l}</label>
          ))}
        </div>
      </fieldset>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>Save preferences</Button>
        {state?.error ? <span className="text-xs text-signal-red">{state.error}</span> : null}
        {state?.message ? <span className="text-xs text-signal-green">{state.message}</span> : null}
      </div>
    </form>
  );
}

export function InviteForm() {
  const [state, action, pending] = useActionState(inviteMemberAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Input name="email" type="email" required placeholder="colleague@company.ca" className="h-8 min-w-[220px] flex-1 text-xs" />
        <Select name="role" defaultValue="analyst" className="h-8 text-xs">
          <option value="admin">Admin</option><option value="analyst">Analyst</option><option value="viewer">Viewer</option>
        </Select>
        <Button type="submit" size="sm" disabled={pending}>Send invitation</Button>
      </div>
      {state?.error ? <p className="text-xs text-signal-red">{state.error}</p> : null}
      {state?.message ? <p className="break-all text-xs text-signal-green">{state.message}</p> : null}
    </form>
  );
}

export function MemberControls({ userId, role, isSelf, canManage }: { userId: string; role: string; isSelf: boolean; canManage: boolean }) {
  const [pending, start] = useTransition();
  if (role === "owner") return <span className="text-xs text-muted">Owner</span>;
  return (
    <div className="flex items-center gap-2">
      {canManage && !isSelf ? (
        <Select aria-label="Role" defaultValue={role} disabled={pending} className="h-7 text-xs"
          onChange={(e) => start(() => changeMemberRoleAction(userId, e.target.value))}>
          <option value="admin">Admin</option><option value="analyst">Analyst</option><option value="viewer">Viewer</option>
        </Select>
      ) : <span className="text-xs capitalize text-muted">{role}</span>}
      {(canManage || isSelf) ? (
        <Button size="sm" variant="danger" disabled={pending}
          onClick={() => { if (confirm(isSelf ? "Leave this organization?" : "Remove this member?")) start(() => removeMemberAction(userId)); }}>
          {isSelf ? "Leave" : "Remove"}
        </Button>
      ) : null}
    </div>
  );
}

export function PlanButton({ plan, label, current }: { plan: "starter" | "professional" | "enterprise"; label: string; current: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <div>
      <Button size="sm" variant={current ? "secondary" : "primary"} disabled={current || pending}
        onClick={() => start(async () => { const r = await startCheckoutAction(plan); if (r?.error) setErr(r.error); })}>
        {current ? "Current plan" : pending ? "Opening checkout…" : label}
      </Button>
      {err ? <p className="mt-1 text-xs text-signal-red">{err}</p> : null}
    </div>
  );
}

export function PortalButton() {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span>
      <Button size="sm" disabled={pending} onClick={() => start(async () => { const r = await openBillingPortalAction(); if (r?.error) setErr(r.error); })}>Manage billing</Button>
      {err ? <span className="ml-2 text-xs text-signal-red">{err}</span> : null}
    </span>
  );
}
