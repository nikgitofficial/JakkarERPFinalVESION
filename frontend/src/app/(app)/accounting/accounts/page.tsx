"use client";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Acct { id: string; code: string; name: string; type: string; group_name: string | null; is_system: boolean; is_active: boolean; has_entries: boolean }
const TYPES: [string, string][] = [["ASSET", "Assets"], ["LIABILITY", "Liabilities"], ["EQUITY", "Equity"], ["INCOME", "Revenue"], ["COGS", "Cost of sales"], ["EXPENSE", "Expenses"]];

function AccountModal({ acct, onClose, onDone }: { acct?: Acct; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ code: acct?.code ?? "", name: acct?.name ?? "", type: acct?.type ?? "EXPENSE", group_name: acct?.group_name ?? "", is_active: acct?.is_active ?? true });
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [errs, setErrs] = useState<Record<string, string>>({});
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setErrs({});
    try { await api(acct ? `/accounting/accounts/${acct.id}` : "/accounting/accounts", { method: acct ? "PATCH" : "POST", body: f }); onDone(); }
    catch (err) { const x = err as ApiError; setError(x.fields ? "Please fix the highlighted fields" : x.message); setErrs(x.fields ?? {}); setBusy(false); }
  }
  return (
    <Modal title={acct ? `Edit ${acct.code}` : "New account"} onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        {!acct && <Field label="Code" hint="Letters, numbers, . or -" error={errs.code}><Input autoFocus value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="6300" /></Field>}
        <Field label="Name" error={errs.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        {!acct && <Field label="Type" error={errs.type}><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>}
        <Field label="Group" hint="Heading it appears under in reports" error={errs.group_name}><Input value={f.group_name} onChange={(e) => setF({ ...f, group_name: e.target.value })} /></Field>
        {acct && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Active</label>}
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
      </form>
    </Modal>
  );
}

export default function AccountsPage() {
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<{ items: Acct[] }>("/accounting/accounts?all=true");
  const [modal, setModal] = useState<{ acct?: Acct } | null>(null);
  return (
    <>
      <PageHeader title="Chart of accounts" subtitle="The list of accounts the books are kept in. Accounts marked System are used by automatic postings (sales, collections, purchases, VAT)."
        actions={can("finance") && <Button onClick={() => setModal({})}><Plus className="h-4 w-4" />New account</Button>} />
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Skeleton rows={8} /> : (
        <div className="space-y-6">{TYPES.map(([t, label]) => { const rows = data?.items.filter((a) => a.type === t) ?? []; if (!rows.length) return null; return (
          <section key={t} className="panel"><h2 className="border-b border-line px-5 py-3 font-serif text-lg font-bold">{label}</h2>
            <table className="w-full"><tbody className="divide-y divide-line">{rows.map((a) => (
              <tr key={a.id} className={a.is_active ? "" : "opacity-50"}>
                <td className="td w-24 font-bold tabular-nums">{a.code}</td>
                <td className="td"><Link href={`/accounting/statements?tab=ledger&account=${a.id}`} className="font-bold text-teal-700 hover:underline">{a.name}</Link>
                  {a.group_name && <span className="ml-2 text-xs text-ink-soft">{a.group_name}</span>}</td>
                <td className="td w-40 text-right">{a.is_system && <Badge tone="info">System</Badge>} {!a.is_active && <Badge tone="neutral">Inactive</Badge>}</td>
                <td className="td w-20 text-right">{can("finance") && <button className="text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ acct: a })}>Edit</button>}</td>
              </tr>))}</tbody></table></section>); })}</div>)}
      {modal && <AccountModal acct={modal.acct} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
    </>
  );
}
