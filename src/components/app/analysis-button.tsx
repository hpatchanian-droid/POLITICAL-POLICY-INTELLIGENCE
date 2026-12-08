"use client";

import { Sparkles } from "lucide-react";
import { useState, useTransition } from "react";
import { requestAnalysisAction } from "@/app/app/actions";
import { Button } from "@/components/ui/primitives";

export function AnalysisButton({ developmentId, label = "Generate analysis" }: { developmentId: string; label?: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; message?: string } | null>(null);
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Button type="button" size="sm" variant="secondary" disabled={pending}
        onClick={() => start(async () => setMsg((await requestAnalysisAction(developmentId)) ?? null))}>
        <Sparkles className="h-3.5 w-3.5 text-signal-violet" />
        {pending ? "Analyzing official sources… (up to a minute)" : label}
      </Button>
      {msg?.error ? <span className="text-xs text-signal-red">{msg.error}</span> : null}
      {msg?.message ? <span className="text-xs text-signal-green">{msg.message}</span> : null}
    </div>
  );
}
