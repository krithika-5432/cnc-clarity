"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, RefreshCw, RotateCcw, Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button, Code, Drawer, Field, Modal, PageHeader, Panel, QueryState, Select, StatusChip, Table, Td, Th } from "@/components/ui";
import { qk } from "@/hooks/queries";
import { ApiError, apiFetch, getJson, sendJson } from "@/lib/api";
import { fmtDate, fmtNumber } from "@/lib/utils";
import { BRANDS, type IngestionJob, type ManualDoc } from "@/types/api";

export default function IngestionPage() {
  const qc = useQueryClient();
  const [logJob, setLogJob] = useState<IngestionJob | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [brand, setBrand] = useState("FANUC");
  const active = (d?: IngestionJob[]) => d?.some((j) => j.status === "queued" || j.status === "running");
  const jobs = useQuery({ queryKey: qk.jobs, queryFn: () => getJson<IngestionJob[]>("/ingestion/jobs"), refetchInterval: (q) => (active(q.state.data) ? 3000 : false) });
  const manuals = useQuery({ queryKey: qk.manuals, queryFn: () => getJson<ManualDoc[]>("/manuals"), refetchInterval: () => (active(jobs.data) ? 3000 : false) });
  const after = { onSuccess: (r: { execution: string }) => { toast.success(`Job queued (${r.execution === "arq" ? "worker" : "in-process"})`); qc.invalidateQueries({ queryKey: qk.jobs }); qc.invalidateQueries({ queryKey: qk.manuals }); },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : "Request failed") };
  const start = useMutation({ mutationFn: () => sendJson<{ execution: string }>("POST", "/ingestion/start"), ...after });
  const reindex = useMutation({ mutationFn: (id: string) => sendJson<{ execution: string }>("POST", `/ingestion/reindex/${id}`), ...after });
  const retry = useMutation({ mutationFn: (id: string) => sendJson<{ execution: string }>("POST", `/ingestion/retry/${id}`), ...after });
  const upload = useMutation({
    mutationFn: async () => {
      const fd = new FormData(); fd.append("controller_brand", brand); fd.append("file", file!);
      return (await (await apiFetch("/manuals/upload", { method: "POST", body: fd })).json()) as { execution: string };
    },
    onSuccess: (r) => { after.onSuccess(r); setUploadOpen(false); setFile(null); },
    onError: after.onError,
  });

  return (
    <>
      <PageHeader title="Ingestion" description="Manual documents and ingestion jobs. Progress shown here is read from ingestion job records."
        actions={<><Button variant="secondary" onClick={() => setUploadOpen(true)}><Upload className="h-4 w-4" /> Upload manual</Button><Button onClick={() => start.mutate()} loading={start.isPending}><Play className="h-4 w-4" /> Start ingestion</Button></>} />
      <div className="space-y-6">
        <Panel title="Manual documents" id="docs" bodyClassName="p-0">
          <QueryState query={manuals} empty={(d) => d.length === 0} emptyTitle="No manuals discovered" emptyDescription="Place PDFs in data/manuals/<manufacturer>/ or upload one.">
            {(d) => (
              <Table caption="Manual documents">
                <thead><tr><Th>Document</Th><Th>Controller</Th><Th>Status</Th><Th className="text-right">Pages</Th><Th className="text-right">Indexed pages</Th><Th className="text-right">Chunks</Th><Th>Checksum</Th><Th>Indexed</Th><Th /></tr></thead>
                <tbody>{d.map((m) => (
                  <tr key={m.id}>
                    <Td>{m.document_name}{m.last_error && <p className="text-xs text-critical">{m.last_error}</p>}</Td><Td>{m.controller_brand}</Td><Td><StatusChip status={m.index_status} /></Td>
                    <Td className="text-right">{fmtNumber(m.page_count)}</Td><Td className="text-right">{fmtNumber(m.indexed_page_count)}</Td><Td className="text-right">{fmtNumber(m.chunk_count)}</Td>
                    <Td><Code className="text-[11px]">{m.file_checksum.slice(0, 12)}</Code></Td><Td className="text-muted">{m.indexed_at ? fmtDate(m.indexed_at, true) : "Never"}<p className="text-xs">{m.embedding_model}</p></Td>
                    <Td><Button size="sm" variant="secondary" onClick={() => reindex.mutate(m.id)} disabled={reindex.isPending}><RefreshCw className="h-3.5 w-3.5" /> Re-index</Button></Td>
                  </tr>
                ))}</tbody>
              </Table>
            )}
          </QueryState>
        </Panel>
        <Panel title="Ingestion jobs" id="jobs" bodyClassName="p-0">
          <QueryState query={jobs} empty={(d) => d.length === 0} emptyTitle="No ingestion jobs yet">
            {(d) => (
              <Table caption="Ingestion jobs">
                <thead><tr><Th>Created</Th><Th>Manual</Th><Th>Type</Th><Th>Status</Th><Th>Progress</Th><Th className="text-right">Chunks</Th><Th>Error</Th><Th /></tr></thead>
                <tbody>{d.map((j) => (
                  <tr key={j.id}>
                    <Td className="whitespace-nowrap text-muted">{fmtDate(j.created_at, true)}</Td><Td>{j.manual_name ?? "All discovered manuals"}</Td><Td>{j.job_type}</Td><Td><StatusChip status={j.status} /></Td>
                    <Td>{j.total_pages ? `${j.pages_processed}/${j.total_pages} pages` : j.status === "queued" ? "Waiting" : "-"}{j.ocr_required_pages.length > 0 && <p className="text-xs text-muted">{j.ocr_required_pages.length} pages need OCR</p>}</Td>
                    <Td className="text-right">{fmtNumber(j.chunks_created)}</Td><Td className="max-w-xs text-xs text-critical">{j.error_details}</Td>
                    <Td className="whitespace-nowrap"><Button size="sm" variant="ghost" onClick={() => setLogJob(j)}>Log</Button>{j.status === "failed" && <Button size="sm" variant="secondary" onClick={() => retry.mutate(j.id)}><RotateCcw className="h-3.5 w-3.5" /> Retry</Button>}</Td>
                  </tr>
                ))}</tbody>
              </Table>
            )}
          </QueryState>
        </Panel>
      </div>
      <Drawer open={!!logJob} onOpenChange={(o) => !o && setLogJob(null)} title="Ingestion log" description={logJob?.manual_name ?? undefined}>
        <ol className="space-y-1 font-mono text-[12px]">{logJob?.log.map((l, i) => <li key={i} className={l.level === "error" ? "text-critical" : "text-muted"}>{l.at.slice(11, 19)} {l.message}</li>)}</ol>
        {logJob?.log.length === 0 && <p className="text-sm text-muted">No log entries.</p>}
      </Drawer>
      <Modal open={uploadOpen} onOpenChange={setUploadOpen} title="Upload manual" description="PDF only, up to 100 MB. The file is validated, stored outside public paths and indexed by a background job.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); upload.mutate(); }}>
          <Field label="Controller manufacturer" htmlFor="up-brand"><Select id="up-brand" value={brand} onChange={(e) => setBrand(e.target.value)}>{BRANDS.map((b) => <option key={b}>{b}</option>)}</Select></Field>
          <Field label="PDF file" htmlFor="up-file"><input id="up-file" type="file" accept="application/pdf,.pdf" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
          <Button type="submit" disabled={!file} loading={upload.isPending}>Upload and index</Button>
        </form>
      </Modal>
    </>
  );
}
