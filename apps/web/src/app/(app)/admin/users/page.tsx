"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button, Chip, Drawer, Field, Input, Modal, PageHeader, Panel, QueryState, Select, StatusChip, Table, Td, Th } from "@/components/ui";
import { useMe } from "@/hooks/queries";
import { ApiError, getJson, sendJson } from "@/lib/api";
import { fmtDate } from "@/lib/utils";
import type { Paged, UserOut } from "@/types/api";

const ROLES = ["viewer", "operator", "technician", "engineer", "admin"] as const;

export default function UsersPage() {
  const me = useMe();
  const qc = useQueryClient();
  const [filters, setFilters] = useState({ q: "", role: "", active: "" });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<UserOut | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invite, setInvite] = useState({ full_name: "", email: "", role: "viewer" });
  const users = useQuery({ queryKey: ["admin-users", filters, page], queryFn: () => getJson<Paged<UserOut>>("/admin/users", { ...filters, page }) });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: object }) => sendJson<UserOut>("PATCH", `/admin/users/${id}`, body),
    onSuccess: (u) => { toast.success("User updated"); setSelected(u); qc.invalidateQueries({ queryKey: ["admin-users"] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Update failed"),
  });
  const doInvite = useMutation({
    mutationFn: () => sendJson<UserOut>("POST", "/admin/users/invite", invite),
    onSuccess: () => { toast.success("Invitation sent"); setInviteOpen(false); setInvite({ full_name: "", email: "", role: "viewer" }); qc.invalidateQueries({ queryKey: ["admin-users"] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Invitation failed"),
  });
  return (
    <>
      <PageHeader title="Users" description="Accounts, roles and access. Roles are always read from the database on the server." actions={<Button onClick={() => setInviteOpen(true)}><UserPlus className="h-4 w-4" /> Invite user</Button>} />
      <Panel className="mb-4" bodyClassName="grid gap-3 sm:grid-cols-3">
        <Field label="Search" htmlFor="u-q"><Input id="u-q" value={filters.q} onChange={(e) => { setFilters({ ...filters, q: e.target.value }); setPage(1); }} placeholder="Name or email" /></Field>
        <Field label="Role" htmlFor="u-role"><Select id="u-role" value={filters.role} onChange={(e) => { setFilters({ ...filters, role: e.target.value }); setPage(1); }}><option value="">All roles</option>{ROLES.map((r) => <option key={r}>{r}</option>)}</Select></Field>
        <Field label="Status" htmlFor="u-active"><Select id="u-active" value={filters.active} onChange={(e) => { setFilters({ ...filters, active: e.target.value }); setPage(1); }}><option value="">All</option><option value="true">Active</option><option value="false">Inactive</option></Select></Field>
      </Panel>
      <Panel bodyClassName="p-0">
        <QueryState query={users} empty={(d) => d.items.length === 0} emptyTitle="No users match">
          {(d) => (
            <>
              <Table caption="Users">
                <thead><tr><Th>Name</Th><Th>Email</Th><Th>Role</Th><Th>Status</Th><Th>Last sign-in</Th></tr></thead>
                <tbody>{d.items.map((u) => (
                  <tr key={u.id} tabIndex={0} className="cursor-pointer hover:bg-raised" onClick={() => setSelected(u)} onKeyDown={(e) => e.key === "Enter" && setSelected(u)}>
                    <Td>{u.full_name}</Td><Td>{u.email}</Td><Td className="capitalize">{u.role}</Td><Td><StatusChip status={u.is_active ? "active" : "inactive"} /></Td><Td className="text-muted">{u.last_login_at ? fmtDate(u.last_login_at, true) : "Never"}</Td>
                  </tr>
                ))}</tbody>
              </Table>
              <div className="flex justify-between border-t border-line px-4 py-3 text-sm text-muted">
                <span>{d.total} users</span>
                <div className="flex gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="secondary" disabled={page * d.page_size >= d.total} onClick={() => setPage(page + 1)}>Next</Button></div>
              </div>
            </>
          )}
        </QueryState>
      </Panel>
      <Drawer open={!!selected} onOpenChange={(o) => !o && setSelected(null)} title={selected?.full_name ?? "User"} description={selected?.email}>
        {selected && (
          <div className="space-y-5 text-sm">
            <dl className="space-y-2">
              <div><dt className="font-mono-label text-muted">Created</dt><dd>{fmtDate(selected.created_at, true)}</dd></div>
              <div><dt className="font-mono-label text-muted">Last sign-in</dt><dd>{selected.last_login_at ? fmtDate(selected.last_login_at, true) : "Never"}</dd></div>
              <div><dt className="font-mono-label text-muted">Status</dt><dd><StatusChip status={selected.is_active ? "active" : "inactive"} /></dd></div>
            </dl>
            <Field label="Role" htmlFor="u-setrole">
              <Select id="u-setrole" value={selected.role} disabled={selected.id === me.data?.id} onChange={(e) => update.mutate({ id: selected.id, body: { role: e.target.value } })}>
                {ROLES.map((r) => <option key={r}>{r}</option>)}
              </Select>
            </Field>
            {selected.id === me.data?.id ? <Chip>You cannot change your own role or deactivate yourself.</Chip> : (
              <Button variant={selected.is_active ? "danger" : "secondary"} onClick={() => update.mutate({ id: selected.id, body: { is_active: !selected.is_active } })}>
                {selected.is_active ? "Deactivate user" : "Reactivate user"}
              </Button>
            )}
          </div>
        )}
      </Drawer>
      <Modal open={inviteOpen} onOpenChange={setInviteOpen} title="Invite user" description="The user receives a single-use link valid for 72 hours to set their password.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); doInvite.mutate(); }}>
          <Field label="Full name" htmlFor="i-name"><Input id="i-name" required minLength={2} value={invite.full_name} onChange={(e) => setInvite({ ...invite, full_name: e.target.value })} /></Field>
          <Field label="Email" htmlFor="i-email"><Input id="i-email" type="email" required value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} /></Field>
          <Field label="Role" htmlFor="i-role"><Select id="i-role" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>{ROLES.map((r) => <option key={r}>{r}</option>)}</Select></Field>
          <Button type="submit" loading={doInvite.isPending}>Send invitation</Button>
        </form>
      </Modal>
    </>
  );
}
