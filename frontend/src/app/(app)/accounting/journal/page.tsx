"use client";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { peso } from "@/lib/units";

interface Entry { id: string; entry_no: string; entry_date: string; description: string; reference: string | null; source_type: string; status: string; reverses_id: string | null; total: number }
interface Detail { entry: Entry & { created_by_name: string | null }; lines: { line_no: number; code: string; account_name: string; debit: number; credit: number; memo: string | null; party: string | null }[] }
const SOURCES: Record<string, string> = { MANUAL: "Manual", INVOICE: "Sales invoice", PAYMENT: "Collection", CREDIT_NOTE: "Credit note", BILL: "Supplier bill", AP_PAYMENT: "Supplier payment", STOCK: "Stock", RETURN: "Return", OPENING: "Opening balance" };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const c = (v: string) => Math.round((Number(v) || 0) * 100);

function NewEntry({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const accts = useApi<{ items: { id: string; code: string; name: string }[] }>("/accounting/accounts");
  const [date, setDate] = useState(today()); const [description, setDescription] = useState(""); const [reference, setReference] = useState("");
  const [lines, setLines] = useState([{ accountId: "", debit: "", credit: "" }, { accountId: "", debit: "", credit: "" }]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const dr = lines.reduce((s, l) => s + c(l.debit), 0), cr = lines.reduce((s, l) => s + c(l.credit), 0);
  const upd = (i: number, k: string, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v, ...(k === "debit" && v ? { credit: "" } : {}), ...(k === "credit" && v ? { debit: "" } : {}) } : l)));
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api("/accounting/journal", { method: "POST", body: { date, description, reference, lines: lines.filter((l) => l.accountId).map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })) } }); onDone(); }
    catch (err) { const x = err as ApiError; setError(x.fields ? Object.values(x.fields).join(". ") : x.message); setBusy(false); }
  }
  return (
    <Modal title="New journal entry" onClose={onClose} wide>
      <form onSubmit={save} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Reference" hint="Optional"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
          <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this entry for?" /></Field>
        </div>
        <div className="space-y-2">{lines.map((l, i) => (
          <div key={i} className="grid items-center gap-2 sm:grid-cols-[1fr_8rem_8rem_2rem]">
            <Select aria-label={`Account ${i + 1}`} value={l.accountId} onChange={(e) => upd(i, "accountId", e.target.value)}><option value="">Account…</option>{accts.data?.items.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</Select>
            <Input aria-label={`Debit ${i + 1}`} inputMode="decimal" placeholder="Debit" value={l.debit} onChange={(e) => upd(i, "debit", e.target.value.replace(/[^\d.]/g, ""))} />
            <Input aria-label={`Credit ${i + 1}`} inputMode="decimal" placeholder="Credit" value={l.credit} onChange={(e) => upd(i, "credit", e.target.value.replace(/[^\d.]/g, ""))} />
            <button type="button" aria-label="Remove line" disabled={lines.length <= 2} className="text-ink-soft hover:text-red-600 disabled:opacity-30" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
          </div>))}
          <button type="button" className="text-sm font-bold text-teal-700 hover:underline" onClick={() => setLines([...lines, { accountId: "", debit: "", credit: "" }])}>+ Add a line</button></div>
        <div className="flex items-center justify-between rounded-lg bg-paper p-3 text-sm font-bold">
          <span>Debits {peso(dr / 100)} · Credits {peso(cr / 100)}</span>
          <span className={dr === cr && dr > 0 ? "text-logistics" : "text-red-600"}>{dr === cr && dr > 0 ? "Balanced" : `Out by ${peso(Math.abs(dr - cr) / 100)}`}</span></div>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy} disabled={dr !== cr || dr === 0}>Post entry</Button></div>
      </form>
    </Modal>
  );
}

function View({ id, canReverse, onClose, onDone }: { id: string; canReverse: boolean; onClose: () => void; onDone: () => void }) {
  const { data } = useApi<Detail>(`/accounting/journal/${id}`);
  const [reason, setReason] = useState(""); const [asking, setAsking] = useState(false); const [error, setError] = useState<string | null>(null);
  async function reverse() { setError(null); try { await api(`/accounting/journal/${id}/reverse`, { method: "POST", body: { reason } }); onDone(); } catch (e) { setError((e as ApiError).message); } }
  const e = data?.entry;
  return (
    <Modal title={e ? `${e.entry_no} · ${e.entry_date}` : "Journal entry"} onClose={onClose} wide>
      {!data ? <Skeleton rows={4} /> : (
        <div className="space-y-4">
          <div className="text-sm"><b>{e!.description}</b><div className="text-ink-soft">{SOURCES[e!.source_type] ?? e!.source_type}{e!.reference ? ` · ${e!.reference}` : ""}{e!.created_by_name ? ` · by ${e!.created_by_name}` : ""} {e!.status === "REVERSED" && <Badge tone="warn">Reversed</Badge>}</div></div>
          <table className="w-full"><thead className="border-b border-line"><tr><th className="th">Account</th><th className="th text-right">Debit</th><th className="th text-right">Credit</th></tr></thead>
            <tbody className="divide-y divide-line">{data.lines.map((l) => <tr key={l.line_no}><td className="td"><b>{l.code}</b> {l.account_name}{l.party && <div className="text-xs text-ink-soft">{l.party}</div>}</td>
              <td className="td text-right tabular-nums">{l.debit ? peso(l.debit) : ""}</td><td className="td text-right tabular-nums">{l.credit ? peso(l.credit) : ""}</td></tr>)}</tbody></table>
          {error && <ErrorNote message={error} />}
          {canReverse && e!.status === "POSTED" && !e!.reverses_id && (asking ? (
            <div className="flex flex-wrap items-end gap-2"><Field label="Reason for reversing"><Input autoFocus value={reason} onChange={(x) => setReason(x.target.value)} /></Field><Button variant="danger" onClick={reverse} disabled={reason.trim().length < 3}>Reverse entry</Button></div>
          ) : <Button variant="ghost" onClick={() => setAsking(true)}>Reverse this entry</Button>)}
        </div>)}
    </Modal>
  );
}

export default function JournalPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState(""); const [term, setTerm] = useState(""); const [source, setSource] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [page, setPage] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setTerm(search); setPage(0); }, 300); return () => clearTimeout(t); }, [search]);
  const qs = new URLSearchParams({ limit: "50", offset: String(page * 50) }); if (term) qs.set("search", term); if (source) qs.set("source", source); if (from) qs.set("from", from); if (to) qs.set("to", to);
  const { data, loading, error, reload } = useApi<{ items: Entry[]; total: number }>(`/accounting/journal?${qs}`);
  const [modal, setModal] = useState<"new" | string | null>(null);
  return (
    <>
      <PageHeader title="Journal entries" subtitle="Every posting in the books. Sales, collections, purchases and stock post here automatically; use a manual entry for anything else. Entries are never edited, only reversed."
        actions={can("finance") && <Button onClick={() => setModal("new")}><Plus className="h-4 w-4" />New entry</Button>} />
      <div className="mb-4 flex flex-wrap gap-3">
        <Input aria-label="Search" className="min-w-[14rem] flex-1" placeholder="Search number, description or reference" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="Source" className="w-44" value={source} onChange={(e) => { setSource(e.target.value); setPage(0); }}><option value="">All sources</option>{Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Input aria-label="From" type="date" className="!w-40" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} />
        <Input aria-label="To" type="date" className="!w-40" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }} />
      </div>
      {error && <ErrorNote message={error} />}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton rows={6} /> : !data?.items.length ? <Empty title="No entries" hint="Nothing matches these filters." /> : (
          <table className="w-full min-w-[720px]"><thead className="border-b border-line"><tr><th className="th">No.</th><th className="th">Date</th><th className="th">Description</th><th className="th">Source</th><th className="th text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((e) => (
              <tr key={e.id} className="cursor-pointer hover:bg-paper/60" onClick={() => setModal(e.id)}>
                <td className="td font-bold text-teal-700">{e.entry_no}</td><td className="td">{e.entry_date}</td>
                <td className="td">{e.description} {e.status === "REVERSED" && <Badge tone="warn">Reversed</Badge>}{e.reverses_id && <Badge tone="neutral">Reversal</Badge>}</td>
                <td className="td text-sm">{SOURCES[e.source_type] ?? e.source_type}</td><td className="td text-right tabular-nums">{peso(e.total)}</td></tr>))}</tbody></table>)}
      </div>
      {data && data.total > 50 && <div className="mt-3 flex items-center justify-between text-sm text-ink-soft"><span>{data.total} entries</span>
        <span className="flex gap-3"><button className="font-bold text-teal-700 disabled:opacity-40" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><button className="font-bold text-teal-700 disabled:opacity-40" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</button></span></div>}
      {modal === "new" && <NewEntry onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {modal && modal !== "new" && <View id={modal} canReverse={can("finance")} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
    </>
  );
}
