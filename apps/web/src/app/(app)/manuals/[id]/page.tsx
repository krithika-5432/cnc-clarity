"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import Link from "next/link";
import { use, useEffect, useState } from "react";

import { Button, Code, ErrorState, Input, LoadingState, Notice, PageHeader, Panel, QueryState, Skeleton, StatusChip } from "@/components/ui";
import { API_BASE, apiFetch, getJson } from "@/lib/api";
import { fmtDate, fmtNumber } from "@/lib/utils";
import type { ManualDoc } from "@/types/api";

interface PageData { page_number: number; page_count: number; text: string; needs_ocr: boolean; chunks: { chunk_id: string; alarm_code: string | null; section: string | null }[] }

function PageImage({ id, page }: { id: string; page: number }) {
  // Fetched with the session cookie and shown as an object URL: manuals are never public static files.
  const q = useQuery({
    queryKey: ["manual-image", id, page],
    queryFn: async () => URL.createObjectURL(await (await apiFetch(`/manuals/${id}/page/${page}/image?zoom=1.6`)).blob()),
    staleTime: 10 * 60_000,
  });
  useEffect(() => () => { if (q.data) URL.revokeObjectURL(q.data); }, [q.data]);
  if (q.isLoading) return <Skeleton className="aspect-[1/1.3] w-full" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={q.data} alt={`Page ${page} of the manual`} className="w-full border border-line bg-white" />;
}

export default function ManualViewer({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const { id } = use(params);
  const sp = use(searchParams);
  const [page, setPage] = useState(Math.max(1, Number(sp.page ?? "1") || 1));
  const [term, setTerm] = useState("");
  const [submitted, setSubmitted] = useState("");
  const manual = useQuery({ queryKey: ["manual", id], queryFn: () => getJson<ManualDoc>(`/manuals/${id}`) });
  const pageData = useQuery({ queryKey: ["manual-page", id, page], queryFn: () => getJson<PageData>(`/manuals/${id}/page/${page}`) });
  const hits = useQuery({ queryKey: ["manual-search", id, submitted], queryFn: () => getJson<{ page_number: number; snippet: string }[]>(`/manuals/${id}/search`, { q: submitted }), enabled: submitted.length >= 2 });
  const total = manual.data?.page_count ?? 1;

  return (
    <>
      <PageHeader title={manual.data?.document_name ?? "Manual"} eyebrow="Manual viewer" description={<Link href="/manuals" className="text-accent hover:underline">Back to the manual library</Link>}
        actions={<Button variant="secondary" asChild><a href={`${API_BASE}/manuals/${id}/file`} target="_blank" rel="noopener noreferrer"><Download className="h-4 w-4" /> Open original PDF</a></Button>} />
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
            <label className="flex items-center gap-2 text-sm">Page
              <Input type="number" min={1} max={total} value={page} className="h-8 w-20 font-mono" onChange={(e) => setPage(Math.min(total, Math.max(1, Number(e.target.value) || 1)))} aria-label="Page number" />
              of {fmtNumber(total)}</label>
            <Button variant="secondary" size="sm" disabled={page >= total} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
          </div>
          {pageData.data?.needs_ocr && <Notice tone="warn">This page has no extractable text (scanned or drawing) and was not indexed.</Notice>}
          <PageImage id={id} page={page} />
        </div>
        <div className="space-y-6">
          <Panel title="Document" id="doc">
            <QueryState query={manual}>{(m) => (
              <dl className="space-y-2 text-sm">
                <div><dt className="font-mono-label text-muted">Controller</dt><dd>{m.controller_brand} {m.series.join(", ")}</dd></div>
                <div><dt className="font-mono-label text-muted">Status</dt><dd><StatusChip status={m.index_status} /></dd></div>
                <div><dt className="font-mono-label text-muted">Pages / chunks</dt><dd>{fmtNumber(m.page_count)} / {fmtNumber(m.chunk_count)}</dd></div>
                <div><dt className="font-mono-label text-muted">Indexed</dt><dd>{m.indexed_at ? fmtDate(m.indexed_at, true) : "Never"}</dd></div>
                <div><dt className="font-mono-label text-muted">SHA-256</dt><dd><Code className="break-all text-[11px]">{m.file_checksum}</Code></dd></div>
                <div><dt className="font-mono-label text-muted">Embedding model</dt><dd>{m.embedding_model ?? "None"}</dd></div>
              </dl>
            )}</QueryState>
          </Panel>
          <Panel title="Search in document" id="search">
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSubmitted(term.trim()); }}>
              <Input aria-label="Search text" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="e.g. 4225 or spindle" />
              <Button type="submit" variant="secondary" aria-label="Search"><Search className="h-4 w-4" /></Button>
            </form>
            <div className="mt-3">
              {hits.isLoading && <LoadingState rows={3} />}
              {hits.isError && <ErrorState error={hits.error} />}
              {hits.data && (hits.data.length ? (
                <ul className="max-h-80 space-y-1 overflow-y-auto">
                  {hits.data.map((h) => <li key={h.page_number}><button type="button" className="w-full p-2 text-left text-xs hover:bg-raised" onClick={() => setPage(h.page_number)}><Code>p.{h.page_number}</Code> <span className="text-muted">{h.snippet}</span></button></li>)}
                </ul>
              ) : <p className="text-sm text-muted">No matches.</p>)}
            </div>
          </Panel>
          <Panel title={`Indexed passages on page ${page}`} id="chunks">
            {pageData.data?.chunks.length ? (
              <ul className="space-y-1 text-sm">{pageData.data.chunks.map((c) => <li key={c.chunk_id}><Code>{c.alarm_code ?? "text"}</Code> <span className="text-muted">{c.section}</span></li>)}</ul>
            ) : <p className="text-sm text-muted">No indexed passages start on this page.</p>}
          </Panel>
        </div>
      </div>
    </>
  );
}
