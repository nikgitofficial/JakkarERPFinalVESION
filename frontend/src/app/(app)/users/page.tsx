"use client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { Role, useAuth } from "@/lib/auth";
import { dt } from "@/lib/units";

interface Row { id: string; email: string; name: string; role: Role; is_active: boolean; last_login_at: string | null; created_at: string }

const roles: { value: Role; label: string }[] = [
  { value: "admin", label: "Administrator" },
  { value: "management", label: "Management" },
  { value: "sales", label: "Sales" },
  { value: "procurement", label: "Procurement" },
  { value: "warehouse", label: "Warehouse" },
  { value: "logistics", label: "Logistics" },
  { value: "finance", label: "Finance" },
  { value: "hr", label: "Human Resources" },
];
const roleLabel = Object.fromEntries(roles.map((r) => [r.value, r.label])) as Record<Role, string>;

function UserModal({ target, onClose, onDone }: { target?: Row; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: target?.name ?? "", email: target?.email ?? "", role: (target?.role ?? "sales") as Role, password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try {
      if (target) {
        // Send only what changed so nothing is overwritten by accident.
        const body: Record<string, unknown> = {};
        if (f.name.trim() !== target.name) body.name = f.name.trim();
        if (f.role !== target.role) body.role = f.role;
        if (f.password) body.password = f.password;
        if (!Object.keys(body).length) { onClose(); return; }
        await api(`/users/${target.id}`, { method: "PATCH", body });
      } else {
        await api("/users", { method: "POST", body: { name: f.name.trim(), email: f.email.trim(), role: f.role, password: f.password } });
      }
      onDone();
    } catch (err) {
      const x = err as ApiError;
      setError(x.fields ? "Please fix the highlighted fields" : x.message); setFields(x.fields ?? {}); setBusy(false);
    }
  }

  return (
    <Modal title={target ? "Edit user" : "New user"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <Field label="Full name" error={fields.name}><Input autoFocus value={f.name} onChange={set("name")} /></Field>
        <Field label="Email" hint={target ? "The email can't be changed after the account is created" : "They sign in with this"} error={fields.email}>
          <Input type="email" value={f.email} onChange={set("email")} disabled={!!target} autoComplete="off" />
        </Field>
        <Field label="Role" hint="Decides which pages and actions they can use" error={fields.role}>
          <Select value={f.role} onChange={set("role")}>{roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
        </Field>
        <Field label={target ? "New password" : "Password"} hint={target ? "Leave empty to keep the current password. Setting one signs them out everywhere." : "At least 10 characters"} error={fields.password}>
          <Input type="password" value={f.password} onChange={set("password")} autoComplete="new-password" />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{target ? "Save changes" : "Create user"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function UsersPage() {
  const { user: me, can } = useAuth();
  const isAdmin = can(); // no roles listed: only administrators pass
  const { data, loading, error, reload } = useApi<{ items: Row[] }>(isAdmin ? "/users" : null);
  const [modal, setModal] = useState<{ target?: Row } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function toggle(u: Row) {
    setActionError(null);
    try { await api(`/users/${u.id}`, { method: "PATCH", body: { is_active: !u.is_active } }); reload(); }
    catch (e) { setActionError((e as ApiError).message); }
  }

  if (!isAdmin) return <p className="panel p-6 text-sm text-ink-soft">Only administrators can manage users.</p>;

  return (
    <>
      <PageHeader title="Users" subtitle="Create accounts for your team and choose what each person can do. Deactivating an account signs the person out straight away."
        actions={<Button onClick={() => setModal({})}><Plus className="h-4 w-4" />New user</Button>} />
      {actionError && <div className="mb-4"><ErrorNote message={actionError} /></div>}
      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div>
          : loading && !data ? <Skeleton />
          : !data?.items.length ? <Empty title="No users yet" />
          : (
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-line"><tr>
                <th className="th">User</th><th className="th">Role</th><th className="th">Status</th><th className="th">Last sign-in</th>
                <th className="th"><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.items.map((u) => {
                  const self = u.id === me.id;
                  return (
                    <tr key={u.id} className={u.is_active ? "hover:bg-paper/60" : "bg-paper/50 text-ink-soft"}>
                      <td className="td"><div className="font-bold">{u.name}{self && <span className="ml-2 text-xs font-normal text-ink-soft">(you)</span>}</div>
                        <div className="text-xs text-ink-soft">{u.email}</div></td>
                      <td className="td text-sm">{roleLabel[u.role] ?? u.role}</td>
                      <td className="td">{u.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</td>
                      <td className="td text-sm text-ink-soft">{u.last_login_at ? dt(u.last_login_at) : "Never"}</td>
                      <td className="td whitespace-nowrap text-right">
                        <button className="mr-4 text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ target: u })}>Edit</button>
                        {!self && <button className="text-sm font-bold text-ink-soft hover:underline" onClick={() => toggle(u)}>{u.is_active ? "Deactivate" : "Reactivate"}</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </div>
      {modal && <UserModal target={modal.target} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
    </>
  );
}
