"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { Notice, PageHeader, Panel, QueryState, StatusChip, Table, Td, Th } from "@/components/ui";
import { qk } from "@/hooks/queries";
import { getJson } from "@/lib/api";
import { fmtDate, fmtNumber } from "@/lib/utils";
import type { ManualDoc } from "@/types/api";

export default function ManualsPage() {
  const q = useQuery({ queryKey: qk.manuals, queryFn: () => getJson<ManualDoc[]>("/manuals"), refetchInterval: (query) => (query.state.data?.some((m) => m.index_status === "processing") ? 4000 : false) });
  return (
    <>
      <PageHeader title="Manuals" description="Manufacturer manuals discovered in data/manuals/<manufacturer>/ and indexed for retrieval. The folder defines the manufacturer." />
      <Panel bodyClassName="p-0">
        <QueryState query={q} empty={(d) => d.length === 0} emptyTitle="No manuals discovered" emptyDescription="Place PDFs in data/manuals/fanuc, data/manuals/siemens or data/manuals/mitsubishi and run the ingestion command. Until a manual is indexed, diagnosis cannot use manual evidence.">
          {(d) => (
            <Table caption="Manual library">
              <thead><tr><Th>Document</Th><Th>Controller</Th><Th>Series</Th><Th className="text-right">Pages</Th><Th className="text-right">Chunks</Th><Th>Index status</Th><Th>Last indexed</Th></tr></thead>
              <tbody>
                {d.map((m) => (
                  <tr key={m.id} className="hover:bg-raised">
                    <Td><Link href={`/manuals/${m.id}`} className="hover:text-accent">{m.document_name}</Link>
                      {m.ocr_required_pages.length > 0 && <p className="text-xs text-muted">{m.ocr_required_pages.length} page(s) without extractable text were not indexed (OCR required)</p>}
                      {m.last_error && <p className="text-xs text-critical">{m.last_error}</p>}</Td>
                    <Td>{m.controller_brand}</Td>
                    <Td>{m.series.length ? m.series.join(", ") : <span className="text-muted">Unknown</span>}</Td>
                    <Td className="text-right">{fmtNumber(m.page_count)}</Td>
                    <Td className="text-right">{fmtNumber(m.chunk_count)}</Td>
                    <Td><StatusChip status={m.index_status} /></Td>
                    <Td className="text-muted">{m.indexed_at ? fmtDate(m.indexed_at, true) : "Never"}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </QueryState>
      </Panel>
      {q.data && !q.data.some((m) => m.index_status === "indexed") && q.data.length > 0 && (
        <div className="mt-4"><Notice tone="warn">No manual is indexed. Diagnosis cannot use manual evidence.</Notice></div>
      )}
    </>
  );
}
