"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, MessageSquareText } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ReadinessList } from "@/components/shell/readiness";
import { Button, Code, Field, Input, Panel, QueryState, Select, SeverityChip, StatusChip, Table, Td, Th } from "@/components/ui";
import { IncidentDrawer } from "@/features/incident-drawer";
import { qk, useDiagnoseOptions, useMachines, useMe, useSystemStatus } from "@/hooks/queries";
import { getJson } from "@/lib/api";
import { age, fmtDate } from "@/lib/utils";
import type { HomeData } from "@/types/api";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function QuickDiagnosis() {
  const router = useRouter();
  const machines = useMachines();
  const options = useDiagnoseOptions();
  const [machineId, setMachineId] = useState("");
  const [brand, setBrand] = useState("");
  const [series, setSeries] = useState("");
  const [code, setCode] = useState("");
  const brands = options.data?.controllers ?? [];
  const seriesList = brands.find((b) => b.controller_brand === brand)?.series ?? [];

  const pickMachine = (id: string) => {
    setMachineId(id);
    const m = machines.data?.find((x) => x.id === id);
    if (m) { setBrand(m.controller_brand); setSeries(m.controller_series); }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!brand || !code.trim()) return;
    const p = new URLSearchParams({ brand, code: code.trim() });
    if (series) p.set("series", series);
    if (machineId) p.set("machine", machineId);
    router.push(`/diagnose?${p.toString()}`);
  };
  return (
    <Panel title="Quick diagnosis" id="quick">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5 xl:items-end">
        <Field label="Machine (optional)" htmlFor="qd-machine">
          <Select id="qd-machine" value={machineId} onChange={(e) => pickMachine(e.target.value)}>
            <option value="">No machine selected</option>
            {machines.data?.map((m) => <option key={m.id} value={m.id}>{m.machine_code} - {m.machine_name}</option>)}
          </Select>
        </Field>
        <Field label="Controller manufacturer" htmlFor="qd-brand">
          <Select id="qd-brand" value={brand} onChange={(e) => { setBrand(e.target.value); setSeries(""); }} required>
            <option value="">Select</option>
            {brands.map((b) => <option key={b.controller_brand} value={b.controller_brand}>{b.controller_brand}</option>)}
          </Select>
        </Field>
        <Field label="Controller series" htmlFor="qd-series">
          <Select id="qd-series" value={series} onChange={(e) => setSeries(e.target.value)} disabled={!brand}>
            <option value="">Any indexed series</option>
            {seriesList.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </Field>
        <Field label="Alarm code" htmlFor="qd-code">
          <Input id="qd-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. 1001" className="font-mono" required maxLength={40} />
        </Field>
        <Button type="submit" disabled={!brand || !code.trim()}>Analyze <ArrowRight className="h-4 w-4" /></Button>
      </form>
      {options.data && brands.length === 0 && <p className="mt-3 text-sm text-muted">No manual is indexed yet, so diagnosis cannot use manual evidence.</p>}
    </Panel>
  );
}

export default function HomePage() {
  const me = useMe();
  const status = useSystemStatus();
  const home = useQuery({ queryKey: qk.home, queryFn: () => getJson<HomeData>("/home") });
  const [incident, setIncident] = useState<string | null>(null);
  const today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <>
      <div className="mb-6 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="font-mono-label text-muted">{today}</p>
          <h1 className="mt-1 text-[28px] font-medium">{greeting()}, {me.data?.full_name.split(" ")[0]}</h1>
        </div>
        <p className="text-sm text-muted">
          {status.isLoading ? "Checking system readiness" : status.data?.ready ? "All required services are ready." : "Some services are unavailable. See System Readiness."}
        </p>
      </div>
      <div className="space-y-6">
        <QuickDiagnosis />
        <div className="grid gap-6 xl:grid-cols-3">
          <Panel title="Needs attention" id="attention" className="xl:col-span-2" actions={<Link href="/history?status=open&status=in_progress&severity=critical&severity=high" className="text-sm text-accent hover:underline">View all</Link>}>
            <QueryState query={{ ...home, data: home.data?.needs_attention }} empty={(d) => d.length === 0} emptyTitle="No open high or critical incidents" emptyDescription="Open incidents with high or critical severity appear here.">
              {(rows) => (
                <Table caption="Open high and critical incidents">
                  <thead><tr><Th>Alarm</Th><Th>Machine</Th><Th>Severity</Th><Th>Status</Th><Th>Age</Th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="cursor-pointer hover:bg-raised" onClick={() => setIncident(r.id)} onKeyDown={(e) => e.key === "Enter" && setIncident(r.id)} tabIndex={0}>
                        <Td><Code>{r.alarm_code}</Code></Td>
                        <Td>{r.machine.machine_code}</Td>
                        <Td><SeverityChip severity={r.severity} /></Td>
                        <Td><StatusChip status={r.status} /></Td>
                        <Td className="text-muted">{age(r.diagnosed_at)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </QueryState>
          </Panel>
          <Panel title="System readiness" id="readiness">
            <QueryState query={status}>{(s) => <ReadinessList s={s} />}</QueryState>
          </Panel>
        </div>
        <div className="grid gap-6 xl:grid-cols-3">
          <Panel title="Recent diagnoses" id="recent" className="xl:col-span-2">
            <QueryState query={{ ...home, data: home.data?.recent_diagnoses }} empty={(d) => d.length === 0} emptyTitle="No diagnoses yet" emptyDescription="Run a diagnosis from Quick diagnosis or the Diagnose page.">
              {(rows) => (
                <Table caption="Your five most recent diagnoses">
                  <thead><tr><Th>Alarm</Th><Th>Controller</Th><Th>Machine</Th><Th>Result</Th><Th>Date</Th></tr></thead>
                  <tbody>
                    {rows.map((d) => (
                      <tr key={d.id}>
                        <Td><Link className="font-mono text-[13px] hover:text-accent" href={`/diagnose?brand=${d.controller_brand}&code=${encodeURIComponent(d.alarm_code)}${d.series ? `&series=${encodeURIComponent(d.series)}` : ""}`}>{d.alarm_code}</Link></Td>
                        <Td>{d.controller_brand} {d.series}</Td>
                        <Td>{d.machine_code ?? <span className="text-muted">None</span>}</Td>
                        <Td><StatusChip status={d.saved ? "resolved" : d.status === "answered" ? "answered" : d.status} /></Td>
                        <Td className="text-muted">{fmtDate(d.created_at, true)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </QueryState>
          </Panel>
          <Panel title="Resume conversation" id="resume">
            <QueryState query={{ ...home, data: home.data ? [home.data.last_conversation] : undefined }} empty={(d) => !d[0]} emptyTitle="No saved conversations" emptyDescription="Start a conversation in the Assistant.">
              {(d) => d[0] && (
                <Link href={`/assistant?c=${d[0].id}`} className="flex items-start gap-3 border border-line p-3 hover:border-accent">
                  <MessageSquareText className="mt-0.5 h-4 w-4 text-accent" aria-hidden />
                  <span><span className="block text-sm">{d[0].title}</span><span className="text-xs text-muted">{d[0].controller_brand ?? "No controller"} · {fmtDate(d[0].updated_at, true)}</span></span>
                </Link>
              )}
            </QueryState>
          </Panel>
        </div>
      </div>
      <IncidentDrawer id={incident} onClose={() => setIncident(null)} />
    </>
  );
}
