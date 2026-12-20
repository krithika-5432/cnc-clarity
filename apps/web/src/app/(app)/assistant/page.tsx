"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Copy, Database, MessageSquarePlus, Pencil, RotateCw, Search, Send, Square, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button, Chip, Code, EmptyState, ErrorState, Input, LoadingState, Notice, Select, Textarea } from "@/components/ui";
import { CitationButton, EvidenceDetail, EvidenceDrawer } from "@/features/evidence";
import { useMediaQuery } from "@/hooks/use-media-query";
import { qk, useDiagnoseOptions, useMachines } from "@/hooks/queries";
import { ApiError, getJson, postSSE, sendJson, toQuery } from "@/lib/api";
import { cn, fmtDate } from "@/lib/utils";
import type { AlarmHistory, Brand, ChatMessage, ChatPayload, Conversation, Evidence } from "@/types/api";

const STAGE_LABEL: Record<string, string> = {
  routing: "Routing question", retrieving: "Retrieving manual evidence", evidence_found: "Evidence found",
  generating: "Generating grounded answer", validating: "Validating citations", querying_history: "Querying fault history",
};
const SUGGESTED = ["What does this alarm mean according to the manual?", "What causes this alarm and what checks does the manual give?",
  "How was this alarm resolved previously?", "Which machines have had this alarm?"];

function AssistantAnswer({ m, onEvidence, onRetry }: { m: ChatMessage; onEvidence: (e: Evidence) => void; onRetry?: () => void }) {
  const [rated, setRated] = useState<number | null>(null);
  const p = m.payload as ChatPayload | null;
  const rate = async (rating: number) => {
    try { await sendJson("POST", `/assistant/messages/${m.id}/feedback`, { rating }); setRated(rating); toast.success("Feedback recorded"); }
    catch (e) { toast.error(e instanceof ApiError ? e.message : "Could not record feedback"); }
  };
  const evidenceById = new Map((p?.manual?.evidence ?? []).map((e) => [e.chunk_id, e]));
  const hist = p?.history?.kind === "alarm" ? (p.history.data as AlarmHistory) : null;
  return (
    <div className="space-y-3">
      {p?.route && <div className="flex flex-wrap gap-1.5"><Chip>Route: {p.route}</Chip>{p.alarm_code && <Chip>Alarm <Code className="ml-1">{p.alarm_code}</Code></Chip>}</div>}
      {!p?.manual && !p?.history && <p className="whitespace-pre-line text-sm">{m.content}</p>}
      {p?.manual && (
        <section className="border border-line bg-bg p-3" aria-label="Manual evidence">
          <p className="font-mono-label mb-2 flex items-center gap-1.5 text-muted"><BookOpen className="h-3.5 w-3.5" /> Manual knowledge</p>
          {p.manual.status === "answered" ? (
            <div className="space-y-2 text-sm">
              <p className="leading-relaxed">{p.manual.answer}</p>
              {!!p.manual.possible_causes?.length && <div><p className="text-xs text-muted">Causes stated in the manual</p><ul className="list-disc pl-5">{p.manual.possible_causes.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
              {!!p.manual.recommended_checks?.length && <div><p className="text-xs text-muted">Checks stated in the manual</p><ol className="list-decimal pl-5">{p.manual.recommended_checks.map((c, i) => <li key={i}>{c}</li>)}</ol></div>}
              <div className="flex flex-wrap gap-2 pt-1">{p.manual.citations?.map((c) => <CitationButton key={c.chunk_id} label={c.label} onClick={() => { const e = evidenceById.get(c.chunk_id); if (e) onEvidence(e); }} />)}</div>
            </div>
          ) : <p className="text-sm">{p.manual.message}</p>}
        </section>
      )}
      {p?.history && (
        <section className="border border-line bg-bg p-3" aria-label="Historical evidence">
          <p className="font-mono-label mb-2 flex items-center gap-1.5 text-muted"><Database className="h-3.5 w-3.5" /> Fault history (PostgreSQL)</p>
          <p className="text-sm">{p.history.summary ?? p.history.message}</p>
          {hist && hist.recent_resolutions.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-muted">
              {hist.recent_resolutions.slice(0, 3).map((r) => <li key={r.incident_id}>#{r.incident_number} · {r.machine_code} · {fmtDate(r.diagnosed_at)} · {r.resolution}</li>)}
            </ul>
          )}
        </section>
      )}
      <div className="flex items-center gap-1 text-muted">
        <Button variant="ghost" size="sm" aria-label="Copy answer" onClick={() => { void navigator.clipboard.writeText(m.content); toast.success("Copied"); }}><Copy className="h-3.5 w-3.5" /></Button>
        {onRetry && <Button variant="ghost" size="sm" aria-label="Retry" onClick={onRetry}><RotateCw className="h-3.5 w-3.5" /></Button>}
        <Button variant="ghost" size="sm" aria-label="Helpful" aria-pressed={rated === 1} onClick={() => rate(1)}><ThumbsUp className={cn("h-3.5 w-3.5", rated === 1 && "text-low")} /></Button>
        <Button variant="ghost" size="sm" aria-label="Not helpful" aria-pressed={rated === -1} onClick={() => rate(-1)}><ThumbsDown className={cn("h-3.5 w-3.5", rated === -1 && "text-critical")} /></Button>
      </div>
    </div>
  );
}

function AssistantInner() {
  const params = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const machines = useMachines();
  const options = useDiagnoseOptions();
  const [search, setSearch] = useState("");
  const [activeId, setActiveId] = useState<string | null>(params.get("c"));
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<{ stage: string; question: string } | null>(null);
  const [local, setLocal] = useState<ChatMessage[]>([]);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery("(min-width: 1280px)");

  const list = useQuery({ queryKey: qk.conversations(search), queryFn: () => getJson<Conversation[]>(`/assistant/conversations${toQuery({ q: search })}`) });
  const conv = useQuery({ queryKey: qk.conversation(activeId ?? ""), queryFn: () => getJson<Conversation>(`/assistant/conversations/${activeId}`), enabled: !!activeId });

  useEffect(() => { setLocal([]); setStreamError(null); }, [activeId]);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth" }); }, [conv.data?.messages?.length, local.length, streaming?.stage]);

  const create = useMutation({
    mutationFn: (body: object) => sendJson<Conversation>("POST", "/assistant/conversations", body),
    onSuccess: (c) => { qc.invalidateQueries({ queryKey: ["conversations"] }); setActiveId(c.id); router.replace(`/assistant?c=${c.id}`); },
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: object }) => sendJson<Conversation>("PATCH", `/assistant/conversations/${id}`, body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["conversations"] }); qc.invalidateQueries({ queryKey: ["conversation"] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Update failed"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => sendJson("DELETE", `/assistant/conversations/${id}`),
    onSuccess: (_d, id) => { qc.invalidateQueries({ queryKey: ["conversations"] }); if (id === activeId) { setActiveId(null); router.replace("/assistant"); } },
  });

  const send = async (question: string) => {
    if (!activeId || !question.trim() || streaming) return;
    setStreamError(null);
    setDraft("");
    setLocal([{ id: "pending-user", role: "user", content: question, payload: null, created_at: new Date().toISOString(), pending: true }]);
    setStreaming({ stage: "routing", question });
    abort.current = new AbortController();
    try {
      await postSSE(`/assistant/conversations/${activeId}/messages`, { content: question }, (ev) => {
        if (ev.event === "stage") setStreaming((s) => (s ? { ...s, stage: (ev.data as { stage: string }).stage } : s));
        if (ev.event === "error") setStreamError((ev.data as { message: string }).message);
      }, abort.current.signal);
    } catch (e) {
      if ((e as Error).name === "AbortError") setStreamError("Generation stopped. The question was saved; the answer was not completed.");
      else setStreamError(e instanceof ApiError ? e.message : "The assistant request failed.");
    } finally {
      setStreaming(null);
      setLocal([]);
      await qc.invalidateQueries({ queryKey: qk.conversation(activeId) });
      qc.invalidateQueries({ queryKey: ["conversations"] });
    }
  };

  const c = conv.data;
  const messages = [...(c?.messages ?? []), ...local];
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const brands = options.data?.controllers ?? [];
  const contextLabel = c ? [c.controller_brand ?? "No controller", c.controller_series ?? "Any series", c.machine_code ?? "No machine"].join(" | ") : "";

  return (
    <div className="-mx-4 -my-6 grid h-[calc(100dvh-4rem)] md:-mx-6 lg:grid-cols-[260px_1fr] xl:grid-cols-[260px_1fr_360px]">
      <aside className="hidden flex-col border-r border-line bg-surface lg:flex" aria-label="Conversations">
        <div className="space-y-2 border-b border-line p-3">
          <Button className="w-full" onClick={() => create.mutate({})} loading={create.isPending}><MessageSquarePlus className="h-4 w-4" /> New Chat</Button>
          <div className="relative"><Search className="absolute left-2.5 top-3 h-3.5 w-3.5 text-muted" aria-hidden /><Input aria-label="Search conversations" placeholder="Search conversations" className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {list.isLoading ? <LoadingState rows={5} /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data?.length ? (
            <ul className="space-y-0.5">
              {list.data.map((cv) => (
                <li key={cv.id} className={cn("group flex items-center gap-1", cv.id === activeId && "bg-raised")}>
                  <button type="button" className="min-w-0 flex-1 px-2 py-2 text-left" onClick={() => { setActiveId(cv.id); router.replace(`/assistant?c=${cv.id}`); }} aria-current={cv.id === activeId}>
                    <span className="block truncate text-sm">{cv.title}</span>
                    <span className="block text-xs text-muted">{cv.controller_brand ?? "No controller"} · {fmtDate(cv.updated_at)}</span>
                  </button>
                  <Button variant="ghost" size="icon" aria-label={`Rename ${cv.title}`} className="h-7 w-7 opacity-60 group-hover:opacity-100" onClick={() => {
                    const t = window.prompt("Rename conversation", cv.title);
                    if (t && t.trim()) patch.mutate({ id: cv.id, body: { title: t.trim().slice(0, 200) } });
                  }}><Pencil className="h-3 w-3" /></Button>
                  <Button variant="ghost" size="icon" aria-label={`Delete ${cv.title}`} className="h-7 w-7 opacity-60 group-hover:opacity-100" onClick={() => { if (window.confirm("Delete this conversation?")) remove.mutate(cv.id); }}><Trash2 className="h-3 w-3" /></Button>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No conversations" description="Start a new chat." />}
        </div>
      </aside>

      <section className="flex min-w-0 flex-col" aria-label="Conversation">
        {!activeId ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState title="Start a troubleshooting conversation" description="Answers use the same manual retrieval and fault-history database as Diagnose. Pin a controller so manual evidence stays with that manufacturer."
              action={<Button className="mt-2" onClick={() => create.mutate({})}><MessageSquarePlus className="h-4 w-4" /> New Chat</Button>} />
          </div>
        ) : conv.isLoading ? <div className="p-6"><LoadingState rows={6} /></div> : conv.isError ? <div className="p-6"><ErrorState error={conv.error} onRetry={() => conv.refetch()} /></div> : c ? (
          <>
            <header className="space-y-2 border-b border-line px-4 py-3">
              <div className="flex items-center justify-between gap-2"><h1 className="truncate text-[18px] font-medium">{c.title}</h1><Code className="hidden text-muted sm:inline">{contextLabel}</Code></div>
              <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Pinned context">
                <Select aria-label="Controller manufacturer" value={c.controller_brand ?? ""} onChange={(e) => patch.mutate({ id: c.id, body: { controller_brand: e.target.value || null, controller_series: null, machine_id: null } })}>
                  <option value="">Select controller</option>
                  {brands.map((b) => <option key={b.controller_brand} value={b.controller_brand}>{b.controller_brand}</option>)}
                </Select>
                <Select aria-label="Controller series" value={c.controller_series ?? ""} disabled={!c.controller_brand} onChange={(e) => patch.mutate({ id: c.id, body: { controller_series: e.target.value || null } })}>
                  <option value="">Any series</option>
                  {(brands.find((b) => b.controller_brand === c.controller_brand)?.series ?? []).map((s) => <option key={s}>{s}</option>)}
                  {c.controller_series && !(brands.find((b) => b.controller_brand === c.controller_brand)?.series ?? []).includes(c.controller_series) && <option>{c.controller_series}</option>}
                </Select>
                <Select aria-label="Machine" value={c.machine_id ?? ""} onChange={(e) => {
                  const m = machines.data?.find((x) => x.id === e.target.value);
                  patch.mutate({ id: c.id, body: m ? { machine_id: m.id, controller_brand: m.controller_brand as Brand, controller_series: m.controller_series } : { machine_id: null } });
                }}>
                  <option value="">No machine</option>
                  {(machines.data ?? []).filter((m) => !c.controller_brand || m.controller_brand === c.controller_brand).map((m) => <option key={m.id} value={m.id}>{m.machine_code}</option>)}
                </Select>
              </div>
            </header>
            <div className="flex-1 overflow-y-auto px-4 py-4">
              {messages.length === 0 && (
                <div className="space-y-3">
                  <p className="text-sm text-muted">Suggested questions{c.controller_brand ? "" : " (pin a controller first)"}:</p>
                  <div className="flex flex-wrap gap-2">{SUGGESTED.map((s) => <button key={s} type="button" className="rounded-full border border-line px-3 py-1.5 text-left text-sm hover:border-accent" onClick={() => setDraft(s)}>{s}</button>)}</div>
                  <p className="text-xs text-muted">Include the alarm code in your first question, for example: What does alarm 4225 mean?</p>
                </div>
              )}
              <ol className="space-y-5">
                {messages.map((m, i) => (
                  <li key={m.id} className={cn("max-w-3xl", m.role === "user" ? "ml-auto" : "")}>
                    {m.role === "user" ? (
                      <div className="ml-auto w-fit max-w-full border border-line bg-raised px-3 py-2 text-sm">{m.content}</div>
                    ) : (
                      <AssistantAnswer m={m} onEvidence={setEvidence} onRetry={i === messages.length - 1 && lastUser ? () => send(lastUser.content) : undefined} />
                    )}
                  </li>
                ))}
              </ol>
              {streaming && (
                <div className="mt-4 flex items-center gap-2 text-sm text-muted" role="status" aria-live="polite">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-accent" aria-hidden /> {STAGE_LABEL[streaming.stage] ?? streaming.stage}
                </div>
              )}
              {streamError && <div className="mt-4"><Notice tone="bad">{streamError}</Notice></div>}
              <div ref={bottom} />
            </div>
            <form className="flex items-end gap-2 border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
              <Textarea aria-label="Message" className="min-h-11 flex-1 resize-none" rows={2} maxLength={2000} placeholder="Ask about an alarm, its causes or its history" value={draft}
                onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(draft); } }} />
              {streaming ? (
                <Button type="button" variant="secondary" onClick={() => abort.current?.abort()} aria-label="Stop generation"><Square className="h-4 w-4" /> Stop</Button>
              ) : (
                <Button type="submit" disabled={!draft.trim()} aria-label="Send message"><Send className="h-4 w-4" /> Send</Button>
              )}
            </form>
          </>
        ) : null}
      </section>

      <aside className="hidden border-l border-line bg-surface xl:block" aria-label="Evidence">
        <div className="border-b border-line px-4 py-3"><h2 className="text-[18px] font-medium">Evidence</h2></div>
        <div className="h-[calc(100%-3.25rem)] overflow-y-auto p-4">
          {evidence ? <EvidenceDetail e={evidence} /> : <p className="text-sm text-muted">Select a citation to see the exact retrieved manual text and its page.</p>}
        </div>
      </aside>
      {!wide && <EvidenceDrawer evidence={evidence} onClose={() => setEvidence(null)} />}
    </div>
  );
}

export default function AssistantPage() {
  return <Suspense><AssistantInner /></Suspense>;
}
