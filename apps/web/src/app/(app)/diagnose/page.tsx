"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ScanSearch } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button, EmptyState, ErrorState, Field, Input, Modal, Notice, PageHeader, Panel, Select, Skeleton, Textarea } from "@/components/ui";
import { ForecastSection, HistorySection, ManualSection } from "@/features/diagnosis-result";
import { EvidenceDrawer } from "@/features/evidence";
import { hasPerm, qk, useDiagnoseOptions, useMachines, useMe } from "@/hooks/queries";
import { ApiError, sendJson } from "@/lib/api";
import { diagnoseSchema, saveOutcomeSchema, type DiagnoseForm, type SaveOutcomeForm } from "@/schemas/forms";
import type { DiagnosisResult, Evidence } from "@/types/api";

function SaveOutcome({ result, onSaved }: { result: DiagnosisResult; onSaved: (n: number) => void }) {
  const [open, setOpen] = useState(false);
  const machines = useMachines();
  const qc = useQueryClient();
  const needsMachine = !result.inputs.machine_id;
  const form = useForm<SaveOutcomeForm>({ resolver: zodResolver(saveOutcomeSchema), defaultValues: { resolved: "yes", severity: "medium" } });
  const save = useMutation({
    mutationFn: (v: SaveOutcomeForm) => sendJson<{ incident_number: number }>("POST", `/diagnose/${result.diagnosis_id}/save`, {
      resolved: v.resolved === "yes", severity: v.severity, troubleshooting_notes: v.troubleshooting_notes || null,
      resolution: v.resolution || null, root_cause: v.root_cause || null,
      downtime_minutes: v.downtime_minutes ? Number(v.downtime_minutes) : null, machine_id: needsMachine ? v.machine_id || null : null,
    }),
    onSuccess: (r) => {
      // Saved record must appear in History, Plant Insights and Home.
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
      qc.invalidateQueries({ queryKey: qk.home });
      qc.invalidateQueries({ queryKey: qk.dataStatus });
      toast.success(`Saved as incident #${r.incident_number}`);
      setOpen(false);
      onSaved(r.incident_number);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Save failed"),
  });
  const eligible = (machines.data ?? []).filter((m) => m.controller_brand === result.inputs.controller_brand);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Save outcome</Button>
      <Modal open={open} onOpenChange={setOpen} title="Save diagnosis outcome" description="Creates a fault history record. Manual provenance is copied from this diagnosis on the server.">
        <form className="space-y-4" onSubmit={form.handleSubmit((v) => save.mutate(v))} noValidate>
          {needsMachine && (
            <Field label="Machine" htmlFor="so-machine" error={form.formState.errors.machine_id?.message}>
              <Select id="so-machine" {...form.register("machine_id", { required: true })}>
                <option value="">Select the machine this fault occurred on</option>
                {eligible.map((m) => <option key={m.id} value={m.id}>{m.machine_code} - {m.machine_name}</option>)}
              </Select>
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Outcome" htmlFor="so-res"><Select id="so-res" {...form.register("resolved")}><option value="yes">Resolved</option><option value="no">Not resolved</option></Select></Field>
            <Field label="Severity (your assessment)" htmlFor="so-sev"><Select id="so-sev" {...form.register("severity")}>{["critical", "high", "medium", "low"].map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
          </div>
          <Field label="Troubleshooting notes" htmlFor="so-ts"><Textarea id="so-ts" {...form.register("troubleshooting_notes")} /></Field>
          <Field label="Root cause" htmlFor="so-rc"><Input id="so-rc" {...form.register("root_cause")} /></Field>
          <Field label="Resolution details" htmlFor="so-rd"><Textarea id="so-rd" {...form.register("resolution")} /></Field>
          <Field label="Downtime in minutes (if known)" htmlFor="so-dt" error={form.formState.errors.downtime_minutes?.message}><Input id="so-dt" inputMode="numeric" {...form.register("downtime_minutes")} /></Field>
          <div className="flex gap-2"><Button type="submit" loading={save.isPending}>Save to history</Button><Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button></div>
        </form>
      </Modal>
    </>
  );
}

function DiagnoseInner() {
  const params = useSearchParams();
  const me = useMe();
  const machines = useMachines();
  const options = useDiagnoseOptions();
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [savedAs, setSavedAs] = useState<number | null>(null);
  const autoRan = useRef(false);
  const form = useForm<DiagnoseForm>({
    resolver: zodResolver(diagnoseSchema),
    defaultValues: {
      machine_id: params.get("machine") ?? "", controller_brand: (params.get("brand") as DiagnoseForm["controller_brand"]) ?? undefined,
      controller_series: params.get("series") ?? "", alarm_code: params.get("code") ?? "", description: "", machine_type: "",
    },
  });
  const analyze = useMutation({
    mutationFn: (v: DiagnoseForm) => sendJson<DiagnosisResult>("POST", "/diagnose/analyze", {
      controller_brand: v.controller_brand, alarm_code: v.alarm_code, controller_series: v.controller_series || null,
      machine_id: v.machine_id || null, machine_type: v.machine_type || null, description: v.description || null,
    }),
    onMutate: () => setSavedAs(null),
  });

  const brand = form.watch("controller_brand");
  const machineId = form.watch("machine_id");
  const brands = options.data?.controllers ?? [];
  const seriesList = brands.find((b) => b.controller_brand === brand)?.series ?? [];
  const machineList = (machines.data ?? []).filter((m) => !brand || m.controller_brand === brand || m.id === machineId);

  useEffect(() => {
    const m = machines.data?.find((x) => x.id === machineId);
    if (m) {
      form.setValue("controller_brand", m.controller_brand as DiagnoseForm["controller_brand"]);
      form.setValue("controller_series", m.controller_series);
      form.setValue("machine_type", m.machine_type);
    }
  }, [machineId, machines.data, form]);

  useEffect(() => {
    // Options arrive asynchronously; re-apply values so the <select> elements show them.
    if (options.data) {
      const v = form.getValues();
      if (v.controller_brand) form.setValue("controller_brand", v.controller_brand);
      if (v.controller_series) form.setValue("controller_series", v.controller_series);
    }
  }, [options.data, form]);

  useEffect(() => {
    if (!autoRan.current && params.get("code") && params.get("brand") && options.data) {
      autoRan.current = true;
      void form.handleSubmit((v) => analyze.mutate(v))();
    }
  }, [params, options.data, form, analyze]);

  const r = analyze.data;
  const e = form.formState.errors;
  return (
    <>
      <PageHeader title="Diagnose" description="Explain a CNC alarm from the indexed manufacturer manual, then compare it with recorded fault history. Manual and history findings are kept separate." />
      <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
        <Panel title="Fault input" id="input" className="self-start">
          <form className="space-y-4" onSubmit={form.handleSubmit((v) => analyze.mutate(v))} noValidate>
            <Field label="Registered machine (optional)" htmlFor="d-machine">
              <Select id="d-machine" {...form.register("machine_id")}>
                <option value="">Enter controller details manually</option>
                {machineList.map((m) => <option key={m.id} value={m.id}>{m.machine_code} - {m.machine_name}</option>)}
              </Select>
            </Field>
            <Field label="Machine type" htmlFor="d-type">
              <Select id="d-type" {...form.register("machine_type")}>
                <option value="">Not specified</option>
                {options.data?.machine_types.map((t) => <option key={t}>{t}</option>)}
              </Select>
            </Field>
            <Field label="Controller manufacturer" htmlFor="d-brand" error={e.controller_brand?.message}>
              <Select id="d-brand" aria-invalid={!!e.controller_brand} {...form.register("controller_brand", { onChange: () => form.setValue("controller_series", "") })}>
                <option value="">Select</option>
                {brands.map((b) => <option key={b.controller_brand} value={b.controller_brand}>{b.controller_brand}</option>)}
              </Select>
            </Field>
            <Field label="Controller series" htmlFor="d-series" hint="Only series named in an indexed manual are offered.">
              <Select id="d-series" {...form.register("controller_series")} disabled={!brand}>
                <option value="">Any indexed series</option>
                {seriesList.map((s) => <option key={s} value={s}>{s}</option>)}
                {machineId && form.getValues("controller_series") && !seriesList.includes(form.getValues("controller_series") ?? "") && <option value={form.getValues("controller_series")}>{form.getValues("controller_series")}</option>}
              </Select>
            </Field>
            <Field label="Alarm code" htmlFor="d-code" error={e.alarm_code?.message}>
              <Input id="d-code" className="font-mono" placeholder="e.g. 1001, 4225, M01 0013" aria-invalid={!!e.alarm_code} {...form.register("alarm_code")} />
            </Field>
            <Field label="Fault description (optional)" htmlFor="d-desc">
              <Textarea id="d-desc" placeholder="What the operator observed" {...form.register("description")} />
            </Field>
            <Button type="submit" className="w-full" loading={analyze.isPending}><ScanSearch className="h-4 w-4" /> Analyze Fault</Button>
            {options.data && brands.length === 0 && <Notice tone="warn">RAG index is not available. Run the ingestion command.</Notice>}
          </form>
        </Panel>
        <div className="min-w-0 space-y-6" aria-live="polite">
          {analyze.isPending && (
            <Panel title="Analysing">
              <p className="mb-3 text-sm text-muted">Retrieving manual evidence, querying fault history and generating a grounded explanation with the local model. This can take up to a minute on CPU.</p>
              <Skeleton className="mb-2 h-6 w-1/3" /><Skeleton className="mb-2 h-4 w-full" /><Skeleton className="h-4 w-2/3" />
            </Panel>
          )}
          {analyze.isError && <ErrorState error={analyze.error} onRetry={() => form.handleSubmit((v) => analyze.mutate(v))()} title="Diagnosis failed" />}
          {!analyze.isPending && !r && !analyze.isError && (
            <Panel><EmptyState title="No diagnosis yet" description="Select a controller and enter an alarm code to see manual evidence and historical findings." /></Panel>
          )}
          {r && !analyze.isPending && (
            <>
              <ManualSection r={r} onEvidence={setEvidence} />
              <HistorySection h={r.history} machineSelected={!!r.inputs.machine_id} />
              <ForecastSection f={r.forecast} />
              {hasPerm(me.data, "diagnose:save") && (
                <Panel title="Record the outcome" id="save">
                  {savedAs ? (
                    <p className="flex items-center gap-2 text-sm"><CheckCircle2 className="h-4 w-4 text-low" /> Saved as incident #{savedAs}. <Link href="/history" className="text-accent hover:underline">Open History</Link></p>
                  ) : (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-sm text-muted">Record whether the fault was resolved. The record appears in History and updates Plant Insights.</p>
                      <SaveOutcome result={r} onSaved={setSavedAs} />
                    </div>
                  )}
                </Panel>
              )}
            </>
          )}
        </div>
      </div>
      <EvidenceDrawer evidence={evidence} onClose={() => setEvidence(null)} />
    </>
  );
}

export default function DiagnosePage() {
  return <Suspense><DiagnoseInner /></Suspense>;
}
