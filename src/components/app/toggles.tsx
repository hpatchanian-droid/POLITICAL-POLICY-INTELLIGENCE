"use client";

import { Bookmark, BookmarkCheck, Eye, EyeOff } from "lucide-react";
import { useState, useTransition } from "react";
import { toggleSaveAction, toggleTrackAction } from "@/app/app/actions";
import { Button } from "@/components/ui/primitives";

export function SaveToggle({ developmentId, saved }: { developmentId: string; saved: boolean }) {
  const [pending, start] = useTransition();
  const [on, setOn] = useState(saved);
  return (
    <button
      type="button"
      aria-label={on ? "Remove from saved" : "Save"}
      title={on ? "Saved — click to remove" : "Save for later"}
      disabled={pending}
      onClick={() => start(async () => { setOn(!on); await toggleSaveAction(developmentId); })}
      className="rounded p-1.5 text-muted hover:bg-ink-700 hover:text-fg disabled:opacity-50"
    >
      {on ? <BookmarkCheck className="h-4 w-4 text-signal-blue" /> : <Bookmark className="h-4 w-4" />}
    </button>
  );
}

export function TrackToggle({ developmentId, tracked, canEdit }: { developmentId: string; tracked: boolean; canEdit: boolean }) {
  const [pending, start] = useTransition();
  const [on, setOn] = useState(tracked);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button" size="sm" variant={on ? "secondary" : "primary"} disabled={pending || !canEdit}
        title={canEdit ? undefined : "Viewers cannot change the organization watchlist"}
        onClick={() => start(async () => {
          const r = await toggleTrackAction(developmentId);
          if (r?.error) setMsg(r.error); else { setOn(!on); setMsg(r?.message ?? null); }
        })}
      >
        {on ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        {on ? "Stop tracking" : "Track changes"}
      </Button>
      {msg ? <span className="text-[11px] text-muted">{msg}</span> : null}
    </div>
  );
}
