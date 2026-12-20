"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Upload } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button, Chip, Code, Field, Input, Modal, Notice, PageHeader, Panel, QueryState, Select, SeverityChip, StatusChip, Table, Td, Th } from "@/components/ui";
import { IncidentDrawer } from "@/features/incident-drawer";
import { hasPerm, qk, useMachines, useMe } from "@/hooks/queries";
import { ApiError, apiFetch, getJson, toQuery } from "@/lib/api";
import { fmtDate, fmtMinutes } from "@/lib/utils";
import { BRANDS, type ImportPreview, type IncidentRow, type Paged } from "@/types/api";

const SORTS: { key: string; label: string }[] = [
  { key: "incident", label: "Incident" }, { key: "alarm", label: "Alarm" }, { key: "machine", label: "Machine" },
  { key: "controller", label: "Controller" }, { key: "severity", label: "Severity" }, { key: "date", label: "Date" },
  { key: "status", label: "Status" }, { key: "downtime", label: "Downtime" },
];

function ImportDialog() {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const qc = useQueryClient();
  const doPreview = useMutation({
    mutationFn: async () => {
      const fd = new FormData(); fd.append("file", file!);
      return (await (await apiFetch("/history/import/preview", { method: "POST", body: fd })).json()) as ImportPreview;
    },
    onSuccess: setPreview,
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Preview failed"),
  });
  const confirm = useMutation({
    mutationFn: async () => {
      const fd = new FormData(); fd.append("file", file!); fd.append("checksum", preview!.checksum);
      return (await (await apiFetch("/history/import/confirm", { method: "POST", body: fd })).json()) as { imported: number };
    },
    onSuccess: (r) => {
      toast.success(`Imported ${r.imported} records`);
      qc.invalidateQueries({ queryKey: ["history"] }); qc.invalidateQueries({ queryKey: ["insights"] }); qc.invalidateQueries({ queryKey: qk.dataStatus });
      setOpen(false); setPreview(null); setFile(null);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Import failed"),
  });
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}><Upload className="h-4 w-4" /> Import CSV</Button>
      <Modal open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setPreview(null); setFile(null); } }} title="Import fault history" description="Upload a CSV, review validation results and a dry-run preview, then confirm. Files with any invalid row are not imported.">
        <div className="space-y-4">
          <Field label="CSV file" htmlFor="imp-file" hint="Required columns: machine_code, alarm_code, severity, diagnosed_at, status. Optional: resolved_at, downtime_minutes, root_cause, resolution, and others.">
            <input id="imp-file" type="file" accept=".csv,text/csv" className="text-sm" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); }} />
          </Field>
          <Button onClick={() => doPreview.mutate()} disabled={!file} loading={doPreview.isPending}>Validate and preview</Button>
          {preview && (
            <div className="space-y-3">
              <p className="text-sm">{preview.valid_rows} of {preview.total_rows} rows are valid.</p>
              {preview.errors.length > 0 && (
                <div className="max-h-48 overflow-y-auto border border-critical/40 p-2 text-xs">
                  {preview.errors.map((e, i) => <p key={i}>Row {e.row}{e.field ? `, ${e.field}` : ""}: {e.message}</p>)}
                </div>
              )}
              {preview.preview.length > 0 && <p className="text-xs text-muted">Preview of first rows: {preview.preview.slice(0, 3).map((r) => `${String(r.alarm_code)} (${String(r.severity)})`).join(", ")}</p>}
              <Button onClick={() => confirm.mutate()} disabled={!preview.can_import} loading={confirm.isPending}>Confirm import</Button>
              {!preview.can_import && <Notice tone="warn">Fix the errors listed above and preview again. No rows were imported.</Notice>}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}

function HistoryInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const me = useMe();
  const machines = useMachines();
  const [incident, setIncident] = useState<string | null>(sp.get("incident"));
  const filters = useMemo(() => ({
    q: sp.get("q") ?? "", machine_id: sp.get("machine_id") ?? "", controller_brand: sp.get("controller_brand") ?? "",
    series: sp.get("series") ?? "", severity: sp.getAll("severity"), status: sp.getAll("status"), date_from: sp.get("date_from") ?? "",
    date_to: sp.get("date_to") ?? "", alarm_code: sp.get("alarm_code") ?? "", plant: sp.get("plant") ?? "", machine_type: sp.get("machine_type") ?? "",
    sort: sp.get("sort") ?? "date", order: sp.get("order") ?? "desc", page: Number(sp.get("page") ?? "1"),
  }), [sp]);
  const update = (patch: Record<string, string | string[] | number>) => {
    const next = { ...filters, page: 1, ...patch };
    router.replace(`${pathname}${toQuery(next as Record<string, unknown>)}`);
  };
  const q = useQuery({ queryKey: qk.history(filters), queryFn: () => getJson<Paged<IncidentRow>>("/history", { ...filters, page_size: 25 }) });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.page_size)) : 1;

  return (
    <>
      <PageHeader title="History" description="Recorded fault incidents. Filtering, sorting and pagination run on the server." actions={hasPerm(me.data, "history:import") ? <ImportDialog /> : undefined} />
      <Panel className="mb-4" bodyClassName="grid gap-3 sm:grid-cols-2 xl:grid-cols-7">
        <Field label="Search" htmlFor="h-q" className="xl:col-span-2"><Input id="h-q" placeholder="Alarm code or description" defaultValue={filters.q} onKeyDown={(e) => e.key === "Enter" && update({ q: (e.target as HTMLInputElement).value })} onBlur={(e) => e.target.value !== filters.q && update({ q: e.target.value })} /></Field>
        <Field label="Machine" htmlFor="h-m"><Select id="h-m" value={filters.machine_id} onChange={(e) => update({ machine_id: e.target.value })}><option value="">All</option>{machines.data?.map((m) => <option key={m.id} value={m.id}>{m.machine_code}</option>)}</Select></Field>
        <Field label="Controller" htmlFor="h-b"><Select id="h-b" value={filters.controller_brand} onChange={(e) => update({ controller_brand: e.target.value, series: "" })}><option value="">All</option>{BRANDS.map((b) => <option key={b}>{b}</option>)}</Select></Field>
        <Field label="Series" htmlFor="h-s"><Select id="h-s" value={filters.series} onChange={(e) => update({ series: e.target.value })}><option value="">All</option>{[...new Set((machines.data ?? []).filter((m) => !filters.controller_brand || m.controller_brand === filters.controller_brand).map((m) => m.controller_series))].map((s) => <option key={s}>{s}</option>)}</Select></Field>
        <Field label="Severity" htmlFor="h-sev"><Select id="h-sev" value={filters.severity[0] ?? ""} onChange={(e) => update({ severity: e.target.value ? [e.target.value] : [] })}><option value="">All</option>{["critical", "high", "medium", "low"].map((s) => <option key={s}>{s}</option>)}</Select></Field>
        <Field label="Status" htmlFor="h-st"><Select id="h-st" value={filters.status.length === 1 ? filters.status[0] : ""} onChange={(e) => update({ status: e.target.value ? [e.target.value] : [] })}><option value="">{filters.status.length > 1 ? "Multiple" : "All"}</option>{["open", "in_progress", "resolved", "not_resolved"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</Select></Field>
        <Field label="From" htmlFor="h-from"><Input id="h-from" type="date" value={filters.date_from} onChange={(e) => update({ date_from: e.target.value })} /></Field>
        <Field label="To" htmlFor="h-to"><Input id="h-to" type="date" value={filters.date_to} onChange={(e) => update({ date_to: e.target.value })} /></Field>
        <div className="flex items-end gap-2 xl:col-span-5">
          {filters.alarm_code && <Chip tone="accent">Alarm {filters.alarm_code}</Chip>}
          {filters.plant && <Chip tone="accent">{filters.plant}</Chip>}
          <Button variant="ghost" size="sm" onClick={() => router.replace(pathname)}>Clear filters</Button>
        </div>
      </Panel>
      <Panel bodyClassName="p-0">
        <QueryState query={q} loadingRows={10} empty={(d) => d.items.length === 0} emptyTitle="No incidents match these filters">
          {(d) => (
            <>
              <Table caption="Fault incidents">
                <thead><tr>
                  {SORTS.map((s) => (
                    <Th key={s.key} aria-sort={filters.sort === s.key ? (filters.order === "asc" ? "ascending" : "descending") : "none"}>
                      <button type="button" className="inline-flex items-center gap-1 hover:text-fg" onClick={() => update({ sort: s.key, order: filters.sort === s.key && filters.order === "desc" ? "asc" : "desc", page: filters.page })}>
                        {s.label}{filters.sort === s.key && (filters.order === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                      </button>
                    </Th>
                  ))}
                </tr></thead>
                <tbody>
                  {d.items.map((r) => (
                    <tr key={r.id} tabIndex={0} className="cursor-pointer hover:bg-raised focus:bg-raised" onClick={() => setIncident(r.id)} onKeyDown={(e) => e.key === "Enter" && setIncident(r.id)}>
                      <Td><Code>#{r.incident_number}</Code>{r.is_synthetic && <span className="ml-2 text-[10px] uppercase text-medium">demo</span>}</Td>
                      <Td><Code>{r.alarm_code}</Code></Td>
                      <Td>{r.machine.machine_code}</Td>
                      <Td>{r.machine.controller_brand} <span className="text-muted">{r.machine.controller_series}</span></Td>
                      <Td><SeverityChip severity={r.severity} /></Td>
                      <Td className="whitespace-nowrap text-muted">{fmtDate(r.diagnosed_at, true)}</Td>
                      <Td><StatusChip status={r.status} /></Td>
                      <Td className="whitespace-nowrap">{r.downtime_minutes !== null ? fmtMinutes(r.downtime_minutes) : <span className="text-muted">Not recorded</span>}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm">
                <span className="text-muted">{d.total.toLocaleString("en-GB")} incidents · page {d.page} of {pages}</span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={d.page <= 1} onClick={() => update({ page: d.page - 1 })} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
                  <Button variant="secondary" size="sm" disabled={d.page >= pages} onClick={() => update({ page: d.page + 1 })} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
                </div>
              </div>
            </>
          )}
        </QueryState>
      </Panel>
      <IncidentDrawer id={incident} onClose={() => setIncident(null)} />
    </>
  );
}

export default function HistoryPage() {
  return <Suspense><HistoryInner /></Suspense>;
}
