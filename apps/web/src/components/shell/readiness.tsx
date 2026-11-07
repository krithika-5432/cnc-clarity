"use client";

import { CircleCheck, CircleX } from "lucide-react";
import { useState } from "react";

import { Drawer, ErrorState, LoadingState } from "@/components/ui";
import { useSystemStatus } from "@/hooks/queries";
import { cn, fmtNumber } from "@/lib/utils";
import type { SystemStatus } from "@/types/api";

function Row({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <li className="flex items-start gap-3 border-b border-line py-3">
      {ok ? <CircleCheck className="mt-0.5 h-4 w-4 text-low" aria-hidden /> : <CircleX className="mt-0.5 h-4 w-4 text-critical" aria-hidden />}
      <div>
        <p className="text-sm">{label} <span className={cn("text-xs", ok ? "text-low" : "text-critical")}>{ok ? "Ready" : "Unavailable"}</span></p>
        <p className="text-xs text-muted">{detail}</p>
      </div>
    </li>
  );
}

export function ReadinessList({ s }: { s: SystemStatus }) {
  const chunks = Object.entries(s.manual_index.chunks_by_brand);
  return (
    <ul>
      <Row ok={s.database.ok} label="Database" detail={s.database.detail} />
      <Row
        ok={s.manual_index.ready}
        label="Manual index"
        detail={chunks.length ? chunks.map(([b, n]) => `${b}: ${fmtNumber(n)} chunks`).join(" · ") : "No manual is indexed. Diagnosis cannot use manual evidence."}
      />
      <Row ok={s.embedding.ok} label="Embedding model" detail={`${s.embedding.model} (${s.embedding.dimension} dims) - ${s.embedding.detail}`} />
      <Row ok={s.llm.ok} label="Local LLM (Ollama)" detail={`${s.llm.model} - ${s.llm.detail}`} />
      <Row ok={s.redis.ok} label="Redis" detail={s.redis.ok ? "Connected" : "Unavailable: in-process fallbacks are active"} />
      <Row ok={s.forecasting.ready} label="Forecasting" detail={s.forecasting.ready ? `${s.forecasting.models_trained ?? 0} trained models` : "No trained model"} />
    </ul>
  );
}

export function ReadinessIndicator() {
  const q = useSystemStatus();
  const [open, setOpen] = useState(false);
  const ready = q.data?.ready === true; // green only when database, index and Ollama are all ready
  const label = q.isLoading ? "Checking" : q.isError ? "API unreachable" : ready ? "System ready" : "Degraded";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-8 items-center gap-2 rounded-full border border-line px-3 text-xs text-muted hover:text-fg"
        aria-label={`System readiness: ${label}. Open details`}
      >
        <span className={cn("h-2 w-2 rounded-full", ready ? "bg-low" : q.isLoading ? "bg-muted" : "bg-critical")} aria-hidden />
        <span className="hidden sm:inline">{label}</span>
      </button>
      <Drawer open={open} onOpenChange={setOpen} title="System readiness" description="Live results of the API health checks." width="max-w-md">
        {q.isLoading ? <LoadingState /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data ? <ReadinessList s={q.data} /> : null}
      </Drawer>
    </>
  );
}
