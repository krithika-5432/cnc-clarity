"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { ReadinessList } from "@/components/shell/readiness";
import { Button, Notice, PageHeader, Panel, QueryState } from "@/components/ui";
import { qk, useDataStatus } from "@/hooks/queries";
import { ApiError, getJson, sendJson } from "@/lib/api";
import { fmtNumber } from "@/lib/utils";
import type { SystemStatus } from "@/types/api";

export default function SystemPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-system"], queryFn: () => getJson<SystemStatus>("/admin/system"), refetchInterval: 30_000 });
  const data = useDataStatus();
  const purge = useMutation({
    mutationFn: () => sendJson<{ removed_records: number; removed_machines: number }>("POST", "/admin/synthetic/purge"),
    onSuccess: (r) => { toast.success(`Removed ${r.removed_records} synthetic records and ${r.removed_machines} synthetic machines`); qc.invalidateQueries(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Purge failed"),
  });
  return (
    <>
      <PageHeader title="System" description="Live health checks. A component is shown as ready only when its check succeeds." actions={<Button variant="secondary" onClick={() => q.refetch()}>Re-run checks</Button>} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Dependencies" id="deps">
          <QueryState query={q}>{(s) => (
            <>
              <ReadinessList s={s} />
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="font-mono-label text-muted">API version</dt><dd>{s.api_version}</dd></div>
                <div><dt className="font-mono-label text-muted">Environment</dt><dd>{s.environment}</dd></div>
                <div><dt className="font-mono-label text-muted">LLM model</dt><dd>{s.llm.model}</dd></div>
                <div><dt className="font-mono-label text-muted">Embedding</dt><dd>{s.embedding.model}</dd></div>
              </dl>
            </>
          )}</QueryState>
        </Panel>
        <Panel title="Data provenance" id="data">
          <QueryState query={data}>{(d) => (
            <div className="space-y-4 text-sm">
              <p>Synthetic records: <span className="font-medium">{fmtNumber(d.synthetic_records)}</span> · Real records: <span className="font-medium">{fmtNumber(d.real_records)}</span> · Synthetic machines: {d.synthetic_machines}</p>
              {d.synthetic_records > 0 ? (
                <>
                  <Notice tone="warn">Synthetic demo data is present. Once real records are imported, remove the synthetic dataset so reports and forecasts only reflect real events. This is audited and cannot be undone. Retrain forecasts afterwards.</Notice>
                  <Button variant="danger" loading={purge.isPending} onClick={() => { if (window.confirm(`Permanently remove ${d.synthetic_records} synthetic fault records?`)) purge.mutate(); }}>Remove synthetic data</Button>
                </>
              ) : <Notice tone="ok">No synthetic records are present.</Notice>}
            </div>
          )}</QueryState>
        </Panel>
      </div>
    </>
  );
}
