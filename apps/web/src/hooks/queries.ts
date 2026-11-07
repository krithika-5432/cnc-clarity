"use client";

import { useQuery } from "@tanstack/react-query";

import { client, getJson, unwrap } from "@/lib/api";
import type { DataStatus, DiagnoseOptions, Machine, Me, SystemStatus } from "@/types/api";

export const qk = {
  me: ["me"] as const,
  system: ["system-status"] as const,
  dataStatus: ["data-status"] as const,
  machines: ["machines"] as const,
  options: ["diagnose-options"] as const,
  home: ["home"] as const,
  history: (p: object) => ["history", p] as const,
  incident: (id: string) => ["incident", id] as const,
  insights: (kind: string, p: object) => ["insights", kind, p] as const,
  conversations: (q: string) => ["conversations", q] as const,
  conversation: (id: string) => ["conversation", id] as const,
  manuals: ["manuals"] as const,
  jobs: ["ingestion-jobs"] as const,
  forecast: (p: object) => ["forecast", p] as const,
};

export function useMe() {
  return useQuery({
    queryKey: qk.me,
    queryFn: () => unwrap<Me>(client.GET("/api/v1/auth/me")),
    retry: false,
    staleTime: 60_000,
  });
}

export function useSystemStatus() {
  return useQuery({
    queryKey: qk.system,
    queryFn: () => getJson<SystemStatus>("/system/status"),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function useDataStatus() {
  return useQuery({ queryKey: qk.dataStatus, queryFn: () => getJson<DataStatus>("/system/data-status"), staleTime: 60_000 });
}

export function useMachines() {
  return useQuery({
    queryKey: qk.machines,
    queryFn: () => unwrap<Machine[]>(client.GET("/api/v1/machines")),
    staleTime: 5 * 60_000,
  });
}

export function useDiagnoseOptions() {
  return useQuery({ queryKey: qk.options, queryFn: () => getJson<DiagnoseOptions>("/diagnose/options"), staleTime: 5 * 60_000 });
}

export function hasPerm(me: Me | undefined, perm: string): boolean {
  return Boolean(me?.permissions.includes(perm));
}
