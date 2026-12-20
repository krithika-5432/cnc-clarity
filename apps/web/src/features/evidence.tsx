"use client";

import { BookOpen, ExternalLink } from "lucide-react";
import Link from "next/link";

import { Chip, Code, Drawer } from "@/components/ui";
import type { Evidence } from "@/types/api";

export function CitationButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 font-mono text-[12px] text-fg transition-colors duration-150 hover:border-accent hover:text-accent">
      <BookOpen className="h-3 w-3" aria-hidden /> {label}
    </button>
  );
}

export function EvidenceDetail({ e }: { e: Evidence }) {
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div className="col-span-2"><dt className="font-mono-label text-muted">Manual</dt><dd>{e.document_name}</dd></div>
        <div><dt className="font-mono-label text-muted">Manufacturer</dt><dd>{e.controller_brand}</dd></div>
        <div><dt className="font-mono-label text-muted">Series</dt><dd>{e.series ?? "Unknown"}</dd></div>
        <div><dt className="font-mono-label text-muted">PDF page</dt><dd><Code>{e.page_end > e.page_number ? `${e.page_number}-${e.page_end}` : e.page_number}</Code></dd></div>
        <div><dt className="font-mono-label text-muted">Alarm</dt><dd><Code>{e.alarm_code ?? "None"}</Code></dd></div>
        <div className="col-span-2"><dt className="font-mono-label text-muted">Section</dt><dd>{e.section ?? "Unknown"}</dd></div>
        <div className="col-span-2">
          <dt className="font-mono-label text-muted">Retrieval source</dt>
          <dd className="mt-1 flex flex-wrap gap-1.5">
            {e.retrieval_sources.map((s) => <Chip key={s}>{s === "exact" ? "Exact alarm-code match" : s === "fulltext" ? "Full-text search" : "Vector similarity"}</Chip>)}
            <Chip>RRF score {e.score.toFixed(4)}</Chip>
            {e.similarity !== null && <Chip>Cosine {e.similarity.toFixed(2)}</Chip>}
          </dd>
        </div>
      </dl>
      <div>
        <p className="font-mono-label mb-2 text-muted">Exact retrieved text</p>
        <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap border border-line bg-bg p-3 font-mono text-[12px] leading-relaxed">{e.text}</pre>
      </div>
      <Link href={`/manuals/${e.manual_id}?page=${e.page_number}`} className="inline-flex items-center gap-2 text-sm text-accent hover:underline">
        Open the manual at page {e.page_number} <ExternalLink className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </div>
  );
}

export function EvidenceDrawer({ evidence, onClose }: { evidence: Evidence | null; onClose: () => void }) {
  return (
    <Drawer open={!!evidence} onOpenChange={(o) => !o && onClose()} title="Manual evidence" description={evidence?.citation}>
      {evidence && <EvidenceDetail e={evidence} />}
    </Drawer>
  );
}
