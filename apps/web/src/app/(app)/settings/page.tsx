"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { Button, Chip, Field, Input, PageHeader, Panel, QueryState, Select, Table, Tabs, TabsContent, TabsList, TabsTrigger, Td, Th } from "@/components/ui";
import { qk, useMachines, useMe } from "@/hooks/queries";
import { ApiError, getJson, sendJson } from "@/lib/api";
import { fmtDate } from "@/lib/utils";
import { changePasswordSchema } from "@/schemas/forms";
import { BRANDS, type SessionOut } from "@/types/api";

function Profile() {
  const me = useMe();
  const qc = useQueryClient();
  const [form, setForm] = useState({ full_name: "", phone: "", job_title: "" });
  useEffect(() => { if (me.data) setForm({ full_name: me.data.full_name, phone: me.data.phone ?? "", job_title: me.data.job_title ?? "" }); }, [me.data]);
  const save = useMutation({
    mutationFn: () => sendJson("PATCH", "/auth/me", { full_name: form.full_name, phone: form.phone || null, job_title: form.job_title || null }),
    onSuccess: () => { toast.success("Profile saved"); qc.invalidateQueries({ queryKey: qk.me }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Save failed"),
  });
  return (
    <Panel title="Profile" id="profile">
      <form className="grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Name" htmlFor="p-name"><Input id="p-name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required minLength={2} /></Field>
        <Field label="Email" htmlFor="p-email" hint="Contact an administrator to change your email."><Input id="p-email" value={me.data?.email ?? ""} disabled /></Field>
        <Field label="Phone" htmlFor="p-phone"><Input id="p-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputMode="tel" /></Field>
        <Field label="Job title" htmlFor="p-job"><Input id="p-job" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} /></Field>
        <p className="text-sm text-muted">Role: <Chip className="capitalize">{me.data?.role}</Chip></p>
        <div><Button type="submit" loading={save.isPending}>Save profile</Button></div>
      </form>
    </Panel>
  );
}

function Security() {
  const qc = useQueryClient();
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => getJson<SessionOut[]>("/auth/sessions") });
  const form = useForm<z.infer<typeof changePasswordSchema>>({ resolver: zodResolver(changePasswordSchema), defaultValues: { current_password: "", new_password: "", confirm: "" } });
  const change = useMutation({
    mutationFn: (v: z.infer<typeof changePasswordSchema>) => sendJson("POST", "/auth/change-password", { current_password: v.current_password, new_password: v.new_password }),
    onSuccess: () => { toast.success("Password changed. Other sessions were signed out."); form.reset(); qc.invalidateQueries({ queryKey: ["sessions"] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Change failed"),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => sendJson("DELETE", `/auth/sessions/${id}`),
    onSuccess: () => { toast.success("Session revoked"); qc.invalidateQueries({ queryKey: ["sessions"] }); },
  });
  const e = form.formState.errors;
  return (
    <div className="space-y-6">
      <Panel title="Change password" id="pw">
        <form className="grid max-w-xl gap-4" onSubmit={form.handleSubmit((v) => change.mutate(v))} noValidate>
          <Field label="Current password" htmlFor="s-cur" error={e.current_password?.message}><Input id="s-cur" type="password" autoComplete="current-password" {...form.register("current_password")} /></Field>
          <Field label="New password" htmlFor="s-new" error={e.new_password?.message}><Input id="s-new" type="password" autoComplete="new-password" {...form.register("new_password")} /></Field>
          <Field label="Confirm new password" htmlFor="s-conf" error={e.confirm?.message}><Input id="s-conf" type="password" autoComplete="new-password" {...form.register("confirm")} /></Field>
          <div><Button type="submit" loading={change.isPending}>Change password</Button></div>
        </form>
      </Panel>
      <Panel title="Active sessions" id="sessions" bodyClassName="p-0">
        <QueryState query={sessions} empty={(d) => d.length === 0} emptyTitle="No active sessions">
          {(d) => (
            <Table caption="Active sessions">
              <thead><tr><Th>Device</Th><Th>IP</Th><Th>Started</Th><Th>Expires</Th><Th /></tr></thead>
              <tbody>{d.map((s) => (
                <tr key={s.id}><Td className="max-w-xs truncate">{s.user_agent ?? "Unknown"} {s.current && <Chip tone="accent">This session</Chip>}</Td><Td>{s.ip_address ?? "Unknown"}</Td><Td>{fmtDate(s.created_at, true)}</Td><Td>{fmtDate(s.expires_at)}</Td>
                  <Td>{!s.current && <Button size="sm" variant="danger" onClick={() => revoke.mutate(s.id)}>Revoke</Button>}</Td></tr>
              ))}</tbody>
            </Table>
          )}
        </QueryState>
      </Panel>
    </div>
  );
}

function Preferences() {
  const me = useMe();
  const machines = useMachines();
  const qc = useQueryClient();
  const current = (me.data?.preferences ?? {}) as Record<string, unknown>;
  const [p, setP] = useState({ theme: "dark", default_controller: "", default_machine_id: "", notify_critical: true, notify_weekly_summary: false });
  useEffect(() => {
    setP({ theme: (current.theme as string) ?? "dark", default_controller: (current.default_controller as string) ?? "", default_machine_id: (current.default_machine_id as string) ?? "",
      notify_critical: (current.notify_critical as boolean) ?? true, notify_weekly_summary: (current.notify_weekly_summary as boolean) ?? false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.data]);
  const save = useMutation({
    mutationFn: () => sendJson("PUT", "/auth/me/preferences", { ...p, default_controller: p.default_controller || null, default_machine_id: p.default_machine_id || null, sidebar_collapsed: Boolean(current.sidebar_collapsed) }),
    onSuccess: () => { toast.success("Preferences saved"); document.documentElement.dataset.theme = p.theme; qc.invalidateQueries({ queryKey: qk.me }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Save failed"),
  });
  return (
    <Panel title="Preferences" id="prefs">
      <form className="grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Theme" htmlFor="pr-theme"><Select id="pr-theme" value={p.theme} onChange={(e) => setP({ ...p, theme: e.target.value })}><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></Select></Field>
        <Field label="Default controller" htmlFor="pr-ctl"><Select id="pr-ctl" value={p.default_controller} onChange={(e) => setP({ ...p, default_controller: e.target.value })}><option value="">None</option>{BRANDS.map((b) => <option key={b}>{b}</option>)}</Select></Field>
        <Field label="Default machine" htmlFor="pr-m"><Select id="pr-m" value={p.default_machine_id} onChange={(e) => setP({ ...p, default_machine_id: e.target.value })}><option value="">None</option>{machines.data?.map((m) => <option key={m.id} value={m.id}>{m.machine_code}</option>)}</Select></Field>
        <fieldset className="space-y-2"><legend className="mb-1 text-sm">Notifications</legend>
          <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" className="accent-[#c44d20]" checked={p.notify_critical} onChange={(e) => setP({ ...p, notify_critical: e.target.checked })} /> Critical incident alerts</label>
          <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" className="accent-[#c44d20]" checked={p.notify_weekly_summary} onChange={(e) => setP({ ...p, notify_weekly_summary: e.target.checked })} /> Weekly summary</label>
          <p className="text-xs text-muted">Notification preferences are stored; email delivery of alerts is not implemented yet.</p>
        </fieldset>
        <div><Button type="submit" loading={save.isPending}>Save preferences</Button></div>
      </form>
    </Panel>
  );
}

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs defaultValue="profile">
        <TabsList><TabsTrigger value="profile">Profile</TabsTrigger><TabsTrigger value="security">Security</TabsTrigger><TabsTrigger value="preferences">Preferences</TabsTrigger></TabsList>
        <TabsContent value="profile"><Profile /></TabsContent>
        <TabsContent value="security"><Security /></TabsContent>
        <TabsContent value="preferences"><Preferences /></TabsContent>
      </Tabs>
    </>
  );
}
