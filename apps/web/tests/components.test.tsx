import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { breadcrumb, visibleAdminNav } from "@/components/shell/nav";
import { ErrorState, QueryState, SeverityChip, StatusChip } from "@/components/ui";
import { ForecastSection, HistorySection, ManualSection } from "@/features/diagnosis-result";
import { CitationButton } from "@/features/evidence";
import { ApiError } from "@/lib/api";
import { safeNext } from "@/lib/utils";
import { diagnoseSchema, loginSchema, registerSchema } from "@/schemas/forms";
import type { AlarmHistory, DiagnosisResult } from "@/types/api";

vi.mock("next/link", () => ({ default: ({ children, href, ...p }: { children: React.ReactNode; href: string }) => <a href={href} {...p}>{children}</a> }));

const evidence = {
  chunk_id: "c1", manual_id: "m1", document_name: "Siemens Diagnostics Manual", controller_brand: "Siemens", series: "828D",
  page_number: 40, page_end: 40, section: "3 NC alarms", alarm_code: "4225", alarm_title: "Axis declaration as rotary axis missing",
  chunk_kind: "alarm_entry", text: "4225 Explanation: The modulo functionality requires a rotary axis.", score: 0.03,
  retrieval_sources: ["exact", "vector"], similarity: 0.8, citation: "Siemens manual · Page 40",
};
const history: AlarmHistory = {
  alarm_code: "4225", controller_brand: "Siemens", total_occurrences: 0, machines_affected: 0, last_occurrence: null,
  includes_synthetic: false, average_downtime_minutes: null, total_downtime_minutes: null, typical_resolution_minutes: null,
  resolution_sample_size: 0, min_records_for_typical: 3, machines: [], recent_resolutions: [], on_selected_machine: null,
};
const base: DiagnosisResult = {
  diagnosis_id: "d1", status: "answered", message: null, inputs: { controller_brand: "Siemens", machine_id: null },
  manual: { alarm_code: "4225", alarm_title: "Axis declaration", explanation: "The modulo function needs a rotary axis.",
    possible_causes: [], recommended_checks: ["Set MD30300"], severity_stated_in_manual: null,
    citations: [{ chunk_id: "c1", label: "Siemens manual · Page 40", page_number: 40, document_name: "x", manual_id: "m1" }] },
  evidence: [evidence], history, forecast: { available: false, message: "Not available" }, model_name: "llama3.2:3b",
  prompt_version: "grounded-v2", created_at: "2026-11-07T10:00:00Z",
};

describe("navigation", () => {
  it("hides administration items from non-admin permission sets", () => {
    expect(visibleAdminNav(["history:read"])).toHaveLength(0);
    expect(visibleAdminNav(["users:manage", "ingestion:manage", "audit:read", "system:read"]).map((i) => i.label))
      .toEqual(["Users", "Ingestion", "Audit", "System"]);
  });
  it("builds breadcrumbs and never calls the home page Dashboard", () => {
    expect(breadcrumb("/insights")).toEqual(["Workspace", "Plant Insights"]);
    expect(breadcrumb("/admin/audit")).toEqual(["Administration", "Audit"]);
    expect(breadcrumb("/home").join(" ")).not.toMatch(/dashboard/i);
  });
});

describe("redirect allowlist", () => {
  it("only allows internal application paths", () => {
    expect(safeNext("/history?severity=high")).toBe("/history?severity=high");
    expect(safeNext("https://evil.example.com")).toBe("/home");
    expect(safeNext("//evil.example.com/home")).toBe("/home");
    expect(safeNext("/\\evil.example.com")).toBe("/home");
    expect(safeNext("/not-a-page")).toBe("/home");
    expect(safeNext(null)).toBe("/home");
  });
});

describe("form validation", () => {
  it("validates login, registration and diagnose input", () => {
    expect(loginSchema.safeParse({ email: "bad", password: "", remember: false }).success).toBe(false);
    expect(registerSchema.safeParse({ full_name: "A B", email: "a@b.co", password: "short", confirm: "short" }).success).toBe(false);
    expect(registerSchema.safeParse({ full_name: "A B", email: "a@b.co", password: "Long-enough-pass-1", confirm: "different-1xx" }).success).toBe(false);
    expect(diagnoseSchema.safeParse({ controller_brand: "FANUC", alarm_code: "1001" }).success).toBe(true);
    expect(diagnoseSchema.safeParse({ controller_brand: "FANUC", alarm_code: "<script>" }).success).toBe(false);
    expect(diagnoseSchema.safeParse({ controller_brand: "Okuma", alarm_code: "1" }).success).toBe(false);
  });
});

describe("severity and status chips", () => {
  it("always render a text label next to the colour", () => {
    render(<><SeverityChip severity="critical" /><StatusChip status="in_progress" /></>);
    expect(screen.getByText("critical")).toBeInTheDocument();
    expect(screen.getByText("in progress")).toBeInTheDocument();
  });
});

describe("data states", () => {
  it("renders loading, error with retry, empty and success", async () => {
    const refetch = vi.fn();
    const { rerender } = render(<QueryState query={{ data: undefined, isLoading: true, isError: false, error: null, refetch }}>{() => <p>ok</p>}</QueryState>);
    expect(screen.getByRole("status")).toBeInTheDocument();
    rerender(<QueryState query={{ data: undefined, isLoading: false, isError: true, error: new ApiError(503, "x", "Database is unavailable."), refetch }}>{() => <p>ok</p>}</QueryState>);
    expect(screen.getByText("Database is unavailable.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(refetch).toHaveBeenCalled();
    rerender(<QueryState query={{ data: [] as number[], isLoading: false, isError: false, error: null, refetch }} empty={(d) => d.length === 0} emptyTitle="Nothing here">{() => <p>ok</p>}</QueryState>);
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    rerender(<QueryState query={{ data: [1], isLoading: false, isError: false, error: null, refetch }} empty={(d) => d.length === 0}>{() => <p>ok</p>}</QueryState>);
    expect(screen.getByText("ok")).toBeInTheDocument();
  });
  it("shows an API connection error without fake data", () => {
    render(<ErrorState error={new ApiError(0, "network_error", "Cannot reach the CNC Clarity API.")} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach the CNC Clarity API.");
  });
});

describe("diagnosis display", () => {
  it("shows manual findings with clickable citations", async () => {
    const onEvidence = vi.fn();
    render(<ManualSection r={base} onEvidence={onEvidence} />);
    expect(screen.getByText("The modulo function needs a rotary axis.")).toBeInTheDocument();
    expect(screen.getByText("Source: manufacturer manual")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Siemens manual · Page 40/ }));
    expect(onEvidence).toHaveBeenCalledWith(evidence);
  });
  it("shows the exact refusal and missing-index messages", () => {
    const { rerender } = render(<ManualSection r={{ ...base, status: "insufficient", manual: null }} onEvidence={() => {}} />);
    expect(screen.getByText("Insufficient information available for this fault.")).toBeInTheDocument();
    rerender(<ManualSection r={{ ...base, status: "index_unavailable", manual: null, evidence: [] }} onEvidence={() => {}} />);
    expect(screen.getByText("RAG index is not available. Run the ingestion command.")).toBeInTheDocument();
    rerender(<ManualSection r={{ ...base, status: "llm_unavailable", manual: null }} onEvidence={() => {}} />);
    expect(screen.getByText("Local LLM is unavailable.")).toBeInTheDocument();
    expect(screen.getByText(/not a generated diagnosis/)).toBeInTheDocument();
  });
  it("labels history separately and does not invent a typical resolution time", () => {
    render(<HistorySection h={{ ...history, total_occurrences: 2, machines_affected: 1, resolution_sample_size: 1, includes_synthetic: true }} machineSelected={false} />);
    expect(screen.getByText("Source: fault history database")).toBeInTheDocument();
    expect(screen.getByText("Includes synthetic demo records")).toBeInTheDocument();
    expect(screen.getByText(/Needs at least 3 resolved records/)).toBeInTheDocument();
  });
  it("shows Not available when there is no forecast", () => {
    render(<ForecastSection f={{ available: false }} />);
    expect(screen.getByText("Not available")).toBeInTheDocument();
  });
  it("renders citation buttons with the page label", () => {
    render(<CitationButton label="FANUC manual · Page 31" onClick={() => {}} />);
    expect(screen.getByRole("button")).toHaveTextContent("FANUC manual · Page 31");
  });
});
