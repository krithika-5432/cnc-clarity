import type { components } from "@api-schema";

type S = components["schemas"];

export type Me = S["MeOut"];
export type UserOut = S["UserOut"];
export type SessionOut = S["SessionOut"];
export type Machine = S["MachineOut"];
export type IncidentRow = S["IncidentRow"];
export type IncidentDetail = S["IncidentDetail"];
export type IncidentUpdate = S["IncidentUpdate"];
export type ImportPreview = S["ImportPreview"];
export type Severity = "critical" | "high" | "medium" | "low";
export type Brand = "FANUC" | "Siemens" | "Mitsubishi";
export const BRANDS: Brand[] = ["FANUC", "Siemens", "Mitsubishi"];

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface SystemStatus {
  ready: boolean;
  api_version: string;
  database: { ok: boolean; detail: string };
  manual_index: { ready: boolean; chunks_by_brand: Record<string, number>; manuals_indexed?: number; embedding_mismatch?: boolean };
  embedding: { ok: boolean; model: string; loaded: boolean; dimension: number; detail: string };
  llm: { ok: boolean; provider: string; model: string; reachable: boolean; model_available: boolean; detail: string };
  redis: { ok: boolean; detail?: string };
  forecasting: { ready: boolean; trained_at?: string | null; models_trained?: number };
  environment?: string;
}

export interface DataStatus {
  synthetic_records: number;
  real_records: number;
  synthetic_machines: number;
}

export interface Evidence {
  chunk_id: string;
  manual_id: string;
  document_name: string;
  controller_brand: string;
  series: string | null;
  page_number: number;
  page_end: number;
  section: string | null;
  alarm_code: string | null;
  alarm_title: string | null;
  chunk_kind: string;
  text: string;
  score: number;
  retrieval_sources: string[];
  similarity: number | null;
  citation: string;
  cited?: boolean;
}

export interface Citation {
  chunk_id: string;
  label: string;
  page_number: number;
  document_name: string;
  manual_id: string;
}

export interface AlarmHistory {
  alarm_code: string;
  controller_brand: string;
  total_occurrences: number;
  machines_affected: number;
  last_occurrence: string | null;
  includes_synthetic: boolean;
  average_downtime_minutes: number | null;
  total_downtime_minutes: number | null;
  typical_resolution_minutes: number | null;
  resolution_sample_size: number;
  min_records_for_typical: number;
  machines: { machine_id: string; machine_code: string; machine_name: string; occurrences: number; last_occurrence: string }[];
  recent_resolutions: {
    incident_id: string;
    incident_number: number;
    machine_code: string;
    diagnosed_at: string;
    root_cause: string | null;
    resolution: string | null;
    downtime_minutes: number | null;
    is_synthetic: boolean;
  }[];
  on_selected_machine: { count: number; last_occurrence: string | null } | null;
  source?: string;
}

export interface Outlook {
  available: boolean;
  message?: string;
  level?: string;
  controller_brand?: string;
  period?: string;
  expected_fault_count?: number;
  lower?: number | null;
  upper?: number | null;
  interval?: string | null;
  model_type?: string;
  backtest_mae?: number | null;
  includes_synthetic?: boolean;
  note?: string;
}

export interface DiagnosisResult {
  diagnosis_id: string;
  status: "answered" | "insufficient" | "llm_unavailable" | "index_unavailable" | "validation_failed" | "embedding_mismatch" | "embedding_unavailable";
  message: string | null;
  inputs: Record<string, string | null>;
  manual: {
    alarm_code: string;
    alarm_title: string | null;
    explanation: string;
    possible_causes: string[];
    recommended_checks: string[];
    severity_stated_in_manual: string | null;
    citations: Citation[];
  } | null;
  evidence: Evidence[];
  history: AlarmHistory;
  forecast: Outlook;
  model_name: string | null;
  prompt_version: string | null;
  created_at: string;
}

export interface DiagnoseOptions {
  controllers: { controller_brand: Brand; series: string[]; indexed: boolean }[];
  machine_types: string[];
  all_brands: Brand[];
}

export interface HomeData {
  needs_attention: IncidentRow[];
  recent_diagnoses: { id: string; alarm_code: string; controller_brand: string; series: string | null; status: string; created_at: string; machine_code: string | null; saved: boolean }[];
  last_conversation: { id: string; title: string; updated_at: string; controller_brand: string | null } | null;
}

export interface Conversation {
  id: string;
  title: string;
  machine_id: string | null;
  machine_code: string | null;
  controller_brand: Brand | null;
  controller_series: string | null;
  created_at: string;
  updated_at: string;
  messages?: ChatMessage[];
}

export interface ManualBlock {
  status: string;
  message?: string;
  answer?: string;
  possible_causes?: string[];
  recommended_checks?: string[];
  severity_stated_in_manual?: string | null;
  citations?: Citation[];
  evidence: Evidence[];
  model_name?: string;
}

export interface HistoryBlock {
  status: string;
  kind?: string;
  summary?: string;
  message?: string;
  source?: string;
  data?: AlarmHistory | { alarm_code: string; occurrences: number; last_occurrence: string; total_downtime_minutes: number | null }[];
}

export interface ChatPayload {
  route: "manual" | "history" | "combined";
  status: string;
  alarm_code?: string | null;
  manual: ManualBlock | null;
  history: HistoryBlock | null;
  context: { controller_brand: string | null; controller_series: string | null; machine_code: string | null };
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  payload: ChatPayload | null;
  route?: string | null;
  created_at: string;
  pending?: boolean;
}

export interface ManualDoc {
  id: string;
  controller_brand: Brand;
  document_name: string;
  original_filename: string;
  series: string[];
  page_count: number | null;
  chunk_count: number;
  indexed_page_count: number;
  ocr_required_pages: number[];
  index_status: "indexed" | "not_indexed" | "failed" | "processing";
  indexed_at: string | null;
  file_checksum: string;
  file_size: number;
  embedding_model: string | null;
  embedding_dimension: number | null;
  last_error: string | null;
  created_at: string;
}

export interface IngestionJob {
  id: string;
  manual_id: string | null;
  manual_name: string | null;
  controller_brand: string | null;
  job_type: string;
  status: "queued" | "running" | "succeeded" | "failed";
  started_at: string | null;
  completed_at: string | null;
  total_pages: number | null;
  pages_processed: number;
  chunks_created: number;
  ocr_required_pages: number[];
  error_details: string | null;
  log: { at: string; level: string; message: string }[];
  created_at: string;
}

export interface ForecastPoint {
  period: string;
  value: number;
  lower?: number | null;
  upper?: number | null;
  interval?: string | null;
}

export interface ForecastView {
  scope: string;
  scope_value: string | null;
  granularity: "monthly" | "weekly";
  actuals: ForecastPoint[];
  includes_synthetic: boolean;
  available: boolean;
  status: string;
  message?: string;
  model_type?: string;
  seasonal?: boolean;
  label?: string;
  trained_at?: string;
  observations?: number;
  required?: number | null;
  additional_needed?: number | null;
  metrics?: { backtest_mae?: Record<string, number | null>; selected_mae?: number; backtest_origins?: number; horizon?: number };
  coverage?: { first_period: string | null; last_period: string | null };
  forecast?: ForecastPoint[];
  requirements: { seasonal_period: number; min_nonseasonal: number; min_seasonal: number; horizon: number };
  recurring_alarms: { alarm_code: string; controller_brand: string; count: number; machines: number; last_occurrence: string }[];
  machine_patterns?: { alarm_code: string; occurrences: number; last_occurrence: string; total_downtime_minutes: number | null }[];
}

export interface AuditEntry {
  id: string;
  actor_email: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  ip_address: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  result: string;
  details: Record<string, unknown> | null;
  created_at: string;
}
