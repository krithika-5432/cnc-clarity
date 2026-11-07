"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Button, Code, Field, Input, PageHeader, Panel, QueryState, StatusChip, Table, Td, Th } from "@/components/ui";
import { getJson } from "@/lib/api";
import { fmtDate } from "@/lib/utils";
import type { AuditEntry } from "@/types/api";

export default function AuditPage() {
  const [f, setF] = useState({ actor: "", action: "", resource_type: "", date_from: "", date_to: "" });
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ["audit", f, page], queryFn: () => getJson<{ items: AuditEntry[]; total: number; page_size: number }>("/admin/audit", { ...f, page }) });
  const set = (k: keyof typeof f, v: string) => { setF({ ...f, [k]: v }); setPage(1); };
  return (
    <>
      <PageHeader title="Audit" description="Append-only record of security-relevant and data-changing actions. Entries cannot be edited or deleted (enforced by a database trigger)." />
      <Panel className="mb-4" bodyClassName="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <Field label="User" htmlFor="a-actor"><Input id="a-actor" value={f.actor} onChange={(e) => set("actor", e.target.value)} placeholder="Email" /></Field>
        <Field label="Action" htmlFor="a-action"><Input id="a-action" value={f.action} onChange={(e) => set("action", e.target.value)} placeholder="e.g. auth.login" /></Field>
        <Field label="Resource" htmlFor="a-res"><Input id="a-res" value={f.resource_type} onChange={(e) => set("resource_type", e.target.value)} placeholder="e.g. fault_history" /></Field>
        <Field label="From" htmlFor="a-from"><Input id="a-from" type="date" value={f.date_from} onChange={(e) => set("date_from", e.target.value)} /></Field>
        <Field label="To" htmlFor="a-to"><Input id="a-to" type="date" value={f.date_to} onChange={(e) => set("date_to", e.target.value)} /></Field>
      </Panel>
      <Panel bodyClassName="p-0">
        <QueryState query={q} empty={(d) => d.items.length === 0} emptyTitle="No audit entries match">
          {(d) => (
            <>
              <Table caption="Audit log">
                <thead><tr><Th>Timestamp</Th><Th>User</Th><Th>Action</Th><Th>Resource</Th><Th>IP</Th><Th>Before</Th><Th>After</Th><Th>Result</Th></tr></thead>
                <tbody>{d.items.map((a) => (
                  <tr key={a.id}>
                    <Td className="whitespace-nowrap text-muted">{fmtDate(a.created_at, true)}</Td><Td>{a.actor_email ?? "system"}</Td><Td><Code>{a.action}</Code></Td>
                    <Td>{a.resource_type}{a.resource_id && <p className="font-mono text-[11px] text-muted">{a.resource_id.slice(0, 8)}</p>}</Td><Td className="text-muted">{a.ip_address ?? "-"}</Td>
                    <Td className="max-w-[220px] break-all font-mono text-[11px] text-muted">{a.before ? JSON.stringify(a.before) : "-"}</Td>
                    <Td className="max-w-[220px] break-all font-mono text-[11px] text-muted">{a.after ? JSON.stringify(a.after) : a.details ? JSON.stringify(a.details) : "-"}</Td>
                    <Td><StatusChip status={a.result} /></Td>
                  </tr>
                ))}</tbody>
              </Table>
              <div className="flex justify-between border-t border-line px-4 py-3 text-sm text-muted">
                <span>{d.total.toLocaleString("en-GB")} entries</span>
                <div className="flex gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="secondary" disabled={page * d.page_size >= d.total} onClick={() => setPage(page + 1)}>Next</Button></div>
              </div>
            </>
          )}
        </QueryState>
      </Panel>
    </>
  );
}
