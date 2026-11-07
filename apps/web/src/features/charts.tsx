"use client";

import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export const SEVERITY_COLORS: Record<string, string> = { critical: "#F04438", high: "#F79009", medium: "#EAB308", low: "#12B76A" };
const AXIS = { stroke: "#ACACAC", fontSize: 12 };
const GRID = "rgba(255,255,255,0.08)";
const TOOLTIP = { contentStyle: { background: "#2E2A2B", border: "1px solid rgba(255,255,255,0.14)", borderRadius: 4, color: "#F5F3F2", fontSize: 12 }, cursor: { fill: "rgba(255,255,255,0.04)" } };

/** Every chart ships with a text alternative: a visually hidden data table. */
export function DataTable({ caption, headers, rows }: { caption: string; headers: string[]; rows: (string | number)[][] }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead><tr>{headers.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
}

export function SimpleBarChart<T extends Record<string, unknown>>({ data, xKey, yKey, color = "#E9511A", colorFor, onSelect, height = 240, horizontal, caption }: {
  data: T[]; xKey: keyof T & string; yKey: keyof T & string; color?: string; colorFor?: (row: T) => string; onSelect?: (row: T) => void;
  height?: number; horizontal?: boolean; caption: string;
}) {
  return (
    <figure>
      <div style={{ height }} aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data as Record<string, unknown>[]} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 8, right: 8, bottom: 0, left: horizontal ? 24 : -16 }}>
            <CartesianGrid stroke={GRID} vertical={!horizontal} horizontal={!!horizontal || true} />
            {horizontal ? (
              <>
                <XAxis type="number" tick={AXIS} stroke={GRID} allowDecimals={false} />
                <YAxis type="category" dataKey={xKey as string} tick={AXIS} stroke={GRID} width={90} />
              </>
            ) : (
              <>
                <XAxis dataKey={xKey as string} tick={AXIS} stroke={GRID} />
                <YAxis tick={AXIS} stroke={GRID} allowDecimals={false} />
              </>
            )}
            <Tooltip {...TOOLTIP} />
            <Bar dataKey={yKey as string} fill={color} isAnimationActive={false} onClick={(d) => onSelect?.(d.payload as T)} cursor={onSelect ? "pointer" : undefined}>
              {data.map((row, i) => <Cell key={i} fill={colorFor ? colorFor(row) : color} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <DataTable caption={caption} headers={[xKey, yKey]} rows={data.map((r) => [String(r[xKey] ?? ""), String(r[yKey] ?? "")])} />
    </figure>
  );
}

export function TrendChart({ data, caption, onSelect }: { data: { period: string; count: number; high_severity: number }[]; caption: string; onSelect?: (period: string) => void }) {
  return (
    <figure>
      <div className="h-64" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} onClick={(s) => {
            const label = (s as { activeLabel?: string } | null)?.activeLabel;
            if (label && onSelect) onSelect(label);
          }}>
            <CartesianGrid stroke={GRID} />
            <XAxis dataKey="period" tick={AXIS} stroke={GRID} tickFormatter={(v: string) => v.slice(0, 7)} minTickGap={24} />
            <YAxis tick={AXIS} stroke={GRID} allowDecimals={false} />
            <Tooltip {...TOOLTIP} />
            <Line type="monotone" dataKey="count" name="All incidents" stroke="#E9511A" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="high_severity" name="High and critical" stroke="#ACACAC" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-accent" />All incidents</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-muted" />High and critical</span>
      </figcaption>
      <DataTable caption={caption} headers={["Period", "Incidents", "High and critical"]} rows={data.map((d) => [d.period, d.count, d.high_severity])} />
    </figure>
  );
}
