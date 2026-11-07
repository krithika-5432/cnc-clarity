"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";

import { Button, Chip, Code, Field, Input, Notice, PageHeader, Panel, QueryState, Select, Stat, Table, Td, Th } from "@/components/ui";
import { DataTable } from "@/features/charts";
import { hasPerm, qk, useMachines, useMe } from "@/hooks/queries";
import { ApiError, getJson, sendJson } from "@/lib/api";
import { fmtDate, fmtNumber } from "@/lib/utils";
import { BRANDS, type ForecastView } from "@/types/api";

function explain(v: ForecastView): string {
  const a = v.actuals;
  if (a.length < 6) return "Not enough observed periods to describe a trend.";
  const half = Math.floor(a.length / 2);
  const first = a.slice(0, half).reduce((s, x) => s + x.value, 0) / half;
  const second = a.slice(half).reduce((s, x) => s + x.value, 0) / (a.length - half);
  const change = first ? ((second - first) / first) * 100 : 0;
  const dir = Math.abs(change) < 5 ? "roughly flat" : change > 0 ? `up about ${change.toFixed(0)}%` : `down about ${Math.abs(change).toFixed(0)}%`;
  const next = v.forecast?.[0];
  return `Average fault count in the second half of the shown history is ${dir} compared with the first half (${second.toFixed(1)} vs ${first.toFixed(1)} per ${v.granularity === "monthly" ? "month" : "week"}).` +
    (next ? ` The ${v.model_type} model expects about ${next.value} faults in the period starting ${next.period}.` : "");
}

export default function ForecastingPage() {
  const me = useMe();
  const machines = useMachines();
  const qc = useQueryClient();
  const [level, setLevel] = useState<"plant" | "controller" | "machine">("plant");
  const [value, setValue] = useState("");
  const [granularity, setGranularity] = useState<"monthly" | "weekly">("monthly");
  const [range, setRange] = useState({ date_from: "", date_to: "" });
  const params = useMemo(() => ({ level, value: level === "plant" ? undefined : value || undefined, granularity, ...range }), [level, value, granularity, range]);
  const view = useQuery({ queryKey: qk.forecast(params), queryFn: () => getJson<ForecastView>("/forecasting", params), enabled: level === "plant" || !!value });
  const train = useMutation({
    mutationFn: () => sendJson<{ message: string; execution: string }>("POST", "/forecasting/train"),
    onSuccess: (r) => { toast.success(r.message); setTimeout(() => qc.invalidateQueries({ queryKey: ["forecast"] }), 8000); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Training failed to start"),
  });

  const chartData = (v: ForecastView) => {
    const rows: Record<string, { period: string; actual?: number; forecast?: number; band?: [number, number] }> = {};
    v.actuals.forEach((p) => { rows[p.period] = { period: p.period, actual: p.value }; });
    const last = v.actuals.at(-1);
    if (last && v.forecast?.length) rows[last.period] = { ...rows[last.period], period: last.period, forecast: last.value };
    v.forecast?.forEach((p) => { rows[p.period] = { period: p.period, forecast: p.value, band: p.lower !== null && p.lower !== undefined && p.upper !== null && p.upper !== undefined ? [p.lower, p.upper] : undefined }; });
    return Object.values(rows).sort((a, b) => a.period.localeCompare(b.period));
  };

  return (
    <>
      <PageHeader title="Forecasting" description="Fault-count forecasts from statistical models selected by rolling-origin backtesting. Forecasts are model output, not observed events."
        actions={hasPerm(me.data, "forecast:train") ? <Button variant="secondary" onClick={() => train.mutate()} loading={train.isPending}><RefreshCw className="h-4 w-4" /> Retrain models</Button> : undefined} />
      <Panel className="mb-6" bodyClassName="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Field label="Level" htmlFor="fc-level"><Select id="fc-level" value={level} onChange={(e) => { setLevel(e.target.value as typeof level); setValue(""); }}><option value="plant">Plant</option><option value="controller">Controller</option><option value="machine">Machine</option></Select></Field>
        <Field label={level === "machine" ? "Machine" : "Controller"} htmlFor="fc-value">
          <Select id="fc-value" value={value} onChange={(e) => setValue(e.target.value)} disabled={level === "plant"}>
            <option value="">{level === "plant" ? "All machines" : "Select"}</option>
            {level === "controller" && BRANDS.map((b) => <option key={b}>{b}</option>)}
            {level === "machine" && machines.data?.map((m) => <option key={m.id} value={m.machine_code}>{m.machine_code}</option>)}
          </Select>
        </Field>
        <Field label="Grouping" htmlFor="fc-gran"><Select id="fc-gran" value={granularity} onChange={(e) => setGranularity(e.target.value as typeof granularity)}><option value="monthly">Monthly</option><option value="weekly">Weekly</option></Select></Field>
        <Field label="History from" htmlFor="fc-from"><Input id="fc-from" type="date" value={range.date_from} onChange={(e) => setRange({ ...range, date_from: e.target.value })} /></Field>
        <Field label="History to" htmlFor="fc-to"><Input id="fc-to" type="date" value={range.date_to} onChange={(e) => setRange({ ...range, date_to: e.target.value })} /></Field>
      </Panel>
      {level !== "plant" && !value ? <Notice>Select a {level} to show its forecast.</Notice> : (
        <QueryState query={view} loadingRows={6}>
          {(v) => (
            <div className="space-y-6">
              <p className="text-sm text-muted">Showing the <span className="text-fg">{v.scope === "plant" ? "plant-level" : `${v.scope}-level (${v.scope_value})`}</span> {v.granularity} view.
                {range.date_from || range.date_to ? " The date range limits the history shown; the model is trained on all history." : ""}
                {v.includes_synthetic && <Chip tone="warn" className="ml-2">Includes synthetic demo records</Chip>}</p>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                <Stat label="Historical data points" value={fmtNumber(v.observations ?? v.actuals.length)} />
                <Stat label="Model used" value={<span className="text-base">{v.model_type ?? "Not available"}</span>} hint={v.label} />
                <Stat label="Backtest MAE" value={v.metrics?.selected_mae ?? "Not available"} hint={v.metrics?.backtest_mae ? Object.entries(v.metrics.backtest_mae).map(([k, x]) => `${k}: ${x ?? "n/a"}`).join(" · ") : undefined} />
                <Stat label="Training date" value={<span className="text-base">{v.trained_at ? fmtDate(v.trained_at, true) : "Not available"}</span>} />
                <Stat label="Data coverage" value={<span className="text-base">{v.coverage?.first_period ? `${v.coverage.first_period.slice(0, 7)} to ${v.coverage.last_period?.slice(0, 7)}` : "Not available"}</span>} />
              </div>
              {!v.available && (
                <Notice tone="warn" title={v.status === "insufficient" ? "Insufficient history for a reliable forecast." : "Forecast not available"}>
                  {v.status === "insufficient"
                    ? `${v.observations ?? 0} observations available; at least ${v.required ?? v.requirements.min_nonseasonal} are required (${v.additional_needed ?? "?"} more ${v.granularity === "monthly" ? "months" : "weeks"}). Seasonal models need ${v.requirements.min_seasonal}.`
                    : v.message}
                </Notice>
              )}
              <Panel title="Fault count: actual and forecast" id="fc-chart">
                {v.actuals.length === 0 ? <p className="text-sm text-muted">Not available</p> : (
                  <figure>
                    <div className="h-80" aria-hidden>
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={chartData(v)} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                          <CartesianGrid stroke="rgba(255,255,255,0.08)" />
                          <XAxis dataKey="period" tick={{ fill: "#ACACAC", fontSize: 12 }} tickFormatter={(x: string) => (v.granularity === "monthly" ? x.slice(0, 7) : x.slice(5))} minTickGap={24} />
                          <YAxis tick={{ fill: "#ACACAC", fontSize: 12 }} allowDecimals={false} />
                          <Tooltip contentStyle={{ background: "#2E2A2B", border: "1px solid rgba(255,255,255,0.14)", borderRadius: 4, fontSize: 12 }} />
                          <Area dataKey="band" stroke="none" fill="#E9511A" fillOpacity={0.15} isAnimationActive={false} name="80% interval" />
                          <Line dataKey="actual" stroke="#F5F3F2" strokeWidth={2} dot={false} isAnimationActive={false} name="Actual" />
                          <Line dataKey="forecast" stroke="#E9511A" strokeWidth={2} strokeDasharray="6 4" dot={false} isAnimationActive={false} name="Forecast" />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                    <figcaption className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
                      <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-fg" />Actual (solid)</span>
                      <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 border-t-2 border-dashed border-accent" />Forecast (dashed)</span>
                      <span className="flex items-center gap-1.5"><span className="h-3 w-4 bg-accent/20" />80% prediction interval</span>
                    </figcaption>
                    <DataTable caption="Actual and forecast fault counts" headers={["Period", "Actual", "Forecast", "Lower", "Upper"]}
                      rows={[...v.actuals.map((a) => [a.period, a.value, "", "", ""]), ...(v.forecast ?? []).map((f) => [f.period, "", f.value, f.lower ?? "", f.upper ?? ""])]} />
                  </figure>
                )}
                <p className="mt-4 text-sm">{explain(v)}</p>
              </Panel>
              <div className="grid gap-6 xl:grid-cols-2">
                <Panel title="Recurring fault patterns" id="fc-rec">
                  {v.recurring_alarms.length ? (
                    <Table caption="Most frequent alarms"><thead><tr><Th>Alarm</Th><Th>Controller</Th><Th className="text-right">Incidents</Th><Th className="text-right">Machines</Th></tr></thead>
                      <tbody>{v.recurring_alarms.map((r) => <tr key={`${r.controller_brand}${r.alarm_code}`}><Td><Code>{r.alarm_code}</Code></Td><Td>{r.controller_brand}</Td><Td className="text-right">{r.count}</Td><Td className="text-right">{r.machines}</Td></tr>)}</tbody></Table>
                  ) : <p className="text-sm text-muted">Not available</p>}
                </Panel>
                <Panel title="Machine-level patterns" id="fc-mach">
                  {v.machine_patterns ? (v.machine_patterns.length ? (
                    <Table caption="Recurring alarms on this machine"><thead><tr><Th>Alarm</Th><Th className="text-right">Occurrences</Th><Th>Last</Th></tr></thead>
                      <tbody>{v.machine_patterns.map((r) => <tr key={r.alarm_code}><Td><Code>{r.alarm_code}</Code></Td><Td className="text-right">{r.occurrences}</Td><Td>{fmtDate(r.last_occurrence)}</Td></tr>)}</tbody></Table>
                  ) : <p className="text-sm text-muted">No recurring alarms recorded for this machine.</p>) : <p className="text-sm text-muted">Select the machine level to see machine-specific recurrence.</p>}
                </Panel>
              </div>
            </div>
          )}
        </QueryState>
      )}
    </>
  );
}
