"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button, Chip, Code, Drawer, ErrorState, Field, LoadingState, Select, SeverityChip, StatusChip, Textarea } from "@/components/ui";
import { hasPerm, qk, useMe } from "@/hooks/queries";
import { ApiError, client, unwrap } from "@/lib/api";
import { fmtDate, fmtMinutes } from "@/lib/utils";
import type { IncidentDetail, IncidentUpdate } from "@/types/api";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[150px_1fr] gap-3 border-b border-line py-2 text-sm">
      <dt className="font-mono-label pt-0.5 text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children ?? <span className="text-muted">Not recorded</span>}</dd>
    </div>
  );
}

function EditForm({ inc, onDone }: { inc: IncidentDetail; onDone: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<IncidentUpdate>({
    status: inc.status, severity: inc.severity, root_cause: inc.root_cause, troubleshooting: inc.troubleshooting,
    resolution: inc.resolution, downtime_minutes: inc.downtime_minutes,
  });
  const m = useMutation({
    mutationFn: () => unwrap(client.PATCH("/api/v1/history/{incident_id}", { params: { path: { incident_id: inc.id } }, body: form })),
    onSuccess: () => {
      toast.success("Incident updated");
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: qk.incident(inc.id) });
      qc.invalidateQueries({ queryKey: ["insights"] });
      onDone();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Update failed"),
  });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Status" htmlFor="ed-status">
          <Select id="ed-status" value={form.status ?? ""} onChange={(e) => setForm({ ...form, status: e.target.value as IncidentUpdate["status"] })}>
            {["open", "in_progress", "resolved", "not_resolved"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
          </Select>
        </Field>
        <Field label="Severity" htmlFor="ed-sev">
          <Select id="ed-sev" value={form.severity ?? ""} onChange={(e) => setForm({ ...form, severity: e.target.value as IncidentUpdate["severity"] })}>
            {["critical", "high", "medium", "low"].map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Root cause" htmlFor="ed-rc"><Textarea id="ed-rc" value={form.root_cause ?? ""} onChange={(e) => setForm({ ...form, root_cause: e.target.value })} /></Field>
      <Field label="Troubleshooting" htmlFor="ed-ts"><Textarea id="ed-ts" value={form.troubleshooting ?? ""} onChange={(e) => setForm({ ...form, troubleshooting: e.target.value })} /></Field>
      <Field label="Resolution" htmlFor="ed-res"><Textarea id="ed-res" value={form.resolution ?? ""} onChange={(e) => setForm({ ...form, resolution: e.target.value })} /></Field>
      <Field label="Downtime (minutes)" htmlFor="ed-dt">
        <input id="ed-dt" type="number" min={0} className="h-10 w-full rounded-[4px] border border-line bg-bg px-3 text-sm" value={form.downtime_minutes ?? ""} onChange={(e) => setForm({ ...form, downtime_minutes: e.target.value === "" ? null : Number(e.target.value) })} />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" loading={m.isPending}>Save changes</Button>
        <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

export function IncidentDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const me = useMe();
  const [editing, setEditing] = useState(false);
  const q = useQuery({
    queryKey: qk.incident(id ?? ""),
    queryFn: () => unwrap<IncidentDetail>(client.GET("/api/v1/history/{incident_id}", { params: { path: { incident_id: id! } } })),
    enabled: !!id,
  });
  const inc = q.data;
  return (
    <Drawer open={!!id} onOpenChange={(o) => { if (!o) { setEditing(false); onClose(); } }} title={inc ? `Incident #${inc.incident_number}` : "Incident"} description="Fault history record (PostgreSQL)">
      {q.isLoading ? <LoadingState rows={8} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : inc ? (
        editing ? <EditForm inc={inc} onDone={() => setEditing(false)} /> : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <Code className="text-base">{inc.alarm_code}</Code>
              <SeverityChip severity={inc.severity} />
              <StatusChip status={inc.status} />
              {inc.is_synthetic && <Chip tone="warn">Synthetic demo record</Chip>}
              {hasPerm(me.data, "history:write") && (
                <Button size="sm" variant="secondary" className="ml-auto" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
              )}
            </div>
            <section><h3 className="mb-1 text-sm font-medium">Machine and controller</h3><dl>
              <Row label="Machine">{inc.machine.machine_code} - {inc.machine.machine_name}</Row>
              <Row label="Machine type">{inc.machine.machine_type}</Row>
              <Row label="Controller">{inc.machine.controller_brand} {inc.machine.controller_series}</Row>
              <Row label="Location">{inc.machine.location}</Row>
            </dl></section>
            <section><h3 className="mb-1 text-sm font-medium">Fault</h3><dl>
              <Row label="Category">{inc.alarm_category}</Row>
              <Row label="Description">{inc.fault_description}</Row>
              <Row label="Diagnosed">{fmtDate(inc.diagnosed_at, true)}{inc.diagnosed_by ? ` by ${inc.diagnosed_by}` : ""}</Row>
              <Row label="Shift">{inc.shift}</Row>
              <Row label="Root cause">{inc.root_cause}</Row>
              <Row label="Troubleshooting">{inc.troubleshooting}</Row>
              <Row label="Resolution">{inc.resolution}</Row>
              <Row label="Resolved">{inc.resolved_at ? fmtDate(inc.resolved_at, true) : null}</Row>
              <Row label="Downtime">{inc.downtime_minutes !== null ? fmtMinutes(inc.downtime_minutes) : null}</Row>
              <Row label="Maintenance">{inc.maintenance_type}</Row>
              <Row label="Hours at fault">{inc.operating_hours_at_fault}</Row>
              <Row label="Cost impact">{inc.cost_impact}</Row>
            </dl></section>
            <section><h3 className="mb-1 text-sm font-medium">Provenance</h3><dl>
              <Row label="Source">{inc.provenance.replaceAll("_", " ")}</Row>
              <Row label="Manual document">{inc.source_document}</Row>
              <Row label="Manual page">{inc.source_page ? <Code>{inc.source_page}</Code> : null}</Row>
              <Row label="Model">{inc.model_name}</Row>
              <Row label="Prompt version">{inc.prompt_version}</Row>
              <Row label="Retrieved chunks">{inc.retrieval_chunk_ids?.length ? `${inc.retrieval_chunk_ids.length} chunk(s)` : null}</Row>
            </dl></section>
            <section>
              <h3 className="mb-2 text-sm font-medium">Change history</h3>
              {inc.change_history && inc.change_history.length ? (
                <ol className="space-y-2">
                  {inc.change_history.map((c, i) => {
                    const entry = c as { at: string; actor: string | null; action: string; before: object | null; after: object | null };
                    return (
                      <li key={i} className="border border-line p-2 text-xs">
                        <p className="text-muted">{fmtDate(entry.at, true)} - {entry.actor ?? "system"} - {entry.action}</p>
                        <p className="mt-1 font-mono">before: {JSON.stringify(entry.before)}</p>
                        <p className="font-mono">after: {JSON.stringify(entry.after)}</p>
                      </li>
                    );
                  })}
                </ol>
              ) : <p className="text-sm text-muted">No edits recorded.</p>}
            </section>
          </div>
        )
      ) : null}
    </Drawer>
  );
}
