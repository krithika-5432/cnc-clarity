"use client";

import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { Button, Code, Field, Input, PageHeader, Panel, QueryState, Select, Stat, Table, Td, Th } from "@/components/ui";
import { SEVERITY_COLORS, SimpleBarChart, TrendChart } from "@/features/charts";
import { qk } from "@/hooks/queries";
import { apiFetch, getJson, toQuery } from "@/lib/api";
import { fmtMinutes, fmtNumber } from "@/lib/utils";
import { BRANDS } from "@/types/api";

interface Summary {
  total_incidents: number; machines_affected: number; high_severity: number; mean_time_to_resolve_minutes: number | null;
  resolved_count: number; open_faults: number; total_downtime_minutes: number | null; includes_synthetic: boolean;
}
interface FilterOptions { plants: string[]; machine_types: string[]; machines: { id: string; machine_code: string; controller_brand: string }[] }

export default function InsightsPage() {
  const router = useRouter();
  const [f, setF] = useState({ date_from: "", date_to: "", plant: "", machine_id: "", controller_brand: "", machine_type: "" });
  const params = useMemo(() => Object.fromEntries(Object.entries(f).filter(([, v]) => v)), [f]);
  const opts = useQuery({ queryKey: ["insight-filters"], queryFn: () => getJson<FilterOptions>("/insights/filters") });
  const summary = useQuery({ queryKey: qk.insights("summary", params), queryFn: () => getJson<Summary>("/insights/summary", params) });
  const severity = useQuery({ queryKey: qk.insights("severity", params), queryFn: () => getJson<{ severity: string; count: number }[]>("/insights/severity", params) });
  const controllers = useQuery({ queryKey: qk.insights("controllers", params), queryFn: () => getJson<{ controller_brand: string; count: number }[]>("/insights/controllers", params) });
  const trends = useQuery({ queryKey: qk.insights("trends", params), queryFn: () => getJson<{ period: string; count: number; high_severity: number }[]>("/insights/trends", params) });
  const recurring = useQuery({ queryKey: qk.insights("recurring", params), queryFn: () => getJson<{ alarm_code: string; controller_brand: string; count: number; machines: number }[]>("/insights/recurring-alarms", params) });
  const downtime = useQuery({ queryKey: qk.insights("downtime", params), queryFn: () => getJson<{ machine_id: string; machine_code: string; downtime_minutes: number | null }[]>("/insights/downtime", params) });

  const toHistory = (extra: Record<string, string>) => router.push(`/history${toQuery({ ...params, ...extra })}`);
  const exportCsv = async () => {
    const res = await apiFetch(`/insights/export${toQuery(params)}`);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "cnc-clarity-faults.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const s = summary.data;
  const na = (v: number | null | undefined, fmt: (n: number) => string = fmtNumber) => (v === null || v === undefined ? "Not available" : fmt(v));

  return (
    <>
      <PageHeader title="Plant Insights" description="Fault aggregates calculated in PostgreSQL from recorded incidents. Click a chart element to open the matching records in History."
        actions={<Button variant="secondary" onClick={exportCsv}><Download className="h-4 w-4" /> Export CSV</Button>} />
      <Panel className="mb-6" bodyClassName="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Field label="From" htmlFor="f-from"><Input id="f-from" type="date" value={f.date_from} onChange={(e) => setF({ ...f, date_from: e.target.value })} /></Field>
        <Field label="To" htmlFor="f-to"><Input id="f-to" type="date" value={f.date_to} onChange={(e) => setF({ ...f, date_to: e.target.value })} /></Field>
        <Field label="Plant" htmlFor="f-plant"><Select id="f-plant" value={f.plant} onChange={(e) => setF({ ...f, plant: e.target.value })}><option value="">All plants</option>{opts.data?.plants.map((p) => <option key={p}>{p}</option>)}</Select></Field>
        <Field label="Machine" htmlFor="f-machine"><Select id="f-machine" value={f.machine_id} onChange={(e) => setF({ ...f, machine_id: e.target.value })}><option value="">All machines</option>{opts.data?.machines.map((m) => <option key={m.id} value={m.id}>{m.machine_code}</option>)}</Select></Field>
        <Field label="Controller" htmlFor="f-brand"><Select id="f-brand" value={f.controller_brand} onChange={(e) => setF({ ...f, controller_brand: e.target.value })}><option value="">All controllers</option>{BRANDS.map((b) => <option key={b}>{b}</option>)}</Select></Field>
        <Field label="Machine type" htmlFor="f-type"><Select id="f-type" value={f.machine_type} onChange={(e) => setF({ ...f, machine_type: e.target.value })}><option value="">All types</option>{opts.data?.machine_types.map((t) => <option key={t}>{t}</option>)}</Select></Field>
      </Panel>

      <QueryState query={summary} loadingRows={2}>
        {() => (
          <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Stat label="Total fault incidents" value={na(s?.total_incidents)} hint={s?.includes_synthetic ? "Includes synthetic demo records" : undefined} />
            <Stat label="Machines affected" value={na(s?.machines_affected)} />
            <Stat label="High-severity faults" value={na(s?.high_severity)} hint="High and critical" />
            <Stat label="Mean time to resolve" value={na(s?.mean_time_to_resolve_minutes, fmtMinutes)} hint={s?.resolved_count ? `From ${fmtNumber(s.resolved_count)} resolved records` : undefined} />
            <Stat label="Open faults" value={na(s?.open_faults)} hint="Open or in progress" />
          </div>
        )}
      </QueryState>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Fault severity distribution" id="sev">
          <QueryState query={severity} empty={(d) => d.every((x) => x.count === 0)} emptyTitle="Not available" emptyDescription="No incidents match the filters.">
            {(d) => <SimpleBarChart data={d} xKey="severity" yKey="count" colorFor={(r) => SEVERITY_COLORS[r.severity] ?? "#E9511A"} onSelect={(r) => toHistory({ severity: r.severity })} caption="Incidents by severity" />}
          </QueryState>
        </Panel>
        <Panel title="Faults by controller manufacturer" id="ctl">
          <QueryState query={controllers} empty={(d) => d.length === 0} emptyTitle="Not available">
            {(d) => <SimpleBarChart data={d} xKey="controller_brand" yKey="count" onSelect={(r) => toHistory({ controller_brand: r.controller_brand })} caption="Incidents by controller manufacturer" />}
          </QueryState>
        </Panel>
        <Panel title="Monthly fault trend" id="trend" className="xl:col-span-2">
          <QueryState query={trends} empty={(d) => d.length === 0} emptyTitle="Not available">
            {(d) => <TrendChart data={d} caption="Monthly incident counts" onSelect={(period) => {
              const start = new Date(period); const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
              toHistory({ date_from: period, date_to: end.toISOString().slice(0, 10) });
            }} />}
          </QueryState>
        </Panel>
        <Panel title="Top recurring alarm codes" id="rec">
          <QueryState query={recurring} empty={(d) => d.length === 0} emptyTitle="Not available">
            {(d) => (
              <Table caption="Most frequent alarm codes">
                <thead><tr><Th>Alarm</Th><Th>Controller</Th><Th className="text-right">Incidents</Th><Th className="text-right">Machines</Th></tr></thead>
                <tbody>{d.map((r) => (
                  <tr key={`${r.controller_brand}-${r.alarm_code}`}>
                    <Td><Link className="hover:text-accent" href={`/history${toQuery({ ...params, alarm_code: r.alarm_code, controller_brand: r.controller_brand })}`}><Code>{r.alarm_code}</Code></Link></Td>
                    <Td>{r.controller_brand}</Td><Td className="text-right">{fmtNumber(r.count)}</Td><Td className="text-right">{r.machines}</Td>
                  </tr>
                ))}</tbody>
              </Table>
            )}
          </QueryState>
        </Panel>
        <Panel title="Downtime by machine (minutes)" id="dt">
          <QueryState query={downtime} empty={(d) => d.every((x) => x.downtime_minutes === null)} emptyTitle="Not available" emptyDescription="No downtime has been recorded for the selection.">
            {(d) => <SimpleBarChart horizontal height={Math.max(220, d.length * 22)} data={d.filter((x) => x.downtime_minutes !== null)} xKey="machine_code" yKey="downtime_minutes" onSelect={(r) => toHistory({ machine_id: r.machine_id })} caption="Recorded downtime minutes by machine" />}
          </QueryState>
        </Panel>
      </div>
    </>
  );
}
