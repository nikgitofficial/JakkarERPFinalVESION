"use client";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { peso } from "@/lib/units";

interface Bill { id: string; bill_no: string; supplier_ref: string | null; bill_date: string; due_date: string | null; description: string | null; source_type: string; status: string; supplier_id: string; supplier_name: string; gross: number; vat_amount: number; net_amount: number; paid: number; balance: number; atc: string | null }
interface Sup { id: string; name: string; vat_type?: string; default_atc?: string | null }
interface Atc { code: string; description: string; rate: number; payee_type: string; is_active: boolean }
const tone = (s: string) => (s === "PAID" ? "good" : s === "VOID" ? "bad" : s === "PARTIAL" ? "warn" : "info") as "good" | "bad" | "warn" | "info";
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function NewBill({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const sups = useApi<{ items: Sup[] }>("/suppliers"); const accts = useApi<{ items: { id: string; code: string; name: string; type: string }[] }>("/accounting/accounts"); const atcs = useApi<{ items: Atc[] }>("/accounting/atc");
  const [f, setF] = useState({ supplierId: "", supplierRef: "", billDate: today(), dueDate: "", description: "", claimVat: false, atc: "" });
  const [lines, setLines] = useState([{ accountId: "", description: "", amount: "" }]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const total = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api("/payables/bills", { method: "POST", body: { ...f, lines: lines.filter((l) => l.accountId).map((l) => ({ ...l, amount: Number(l.amount) || 0 })) } }); onDone(); }
    catch (err) { const x = err as ApiError; setError(x.fields ? Object.values(x.fields).join(". ") : x.message); setBusy(false); }
  }
  const expense = accts.data?.items.filter((a) => ["EXPENSE", "ASSET", "COGS"].includes(a.type)) ?? [];
  return (
    <Modal title="New supplier bill" onClose={onClose} wide>
      <form onSubmit={save} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <p className="text-sm text-ink-soft">For expenses that did not come from a purchase order: rent, utilities, freight, services. Amounts are the total on the supplier's invoice.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Supplier"><Select value={f.supplierId} onChange={(e) => { const s = sups.data?.items.find((x) => x.id === e.target.value); setF({ ...f, supplierId: e.target.value, claimVat: s?.vat_type === "VATABLE", atc: s?.default_atc ?? "" }); }}><option value="">Choose…</option>{sups.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Supplier invoice no."><Input value={f.supplierRef} onChange={(e) => setF({ ...f, supplierRef: e.target.value })} /></Field>
          <Field label="Bill date"><Input type="date" value={f.billDate} onChange={(e) => setF({ ...f, billDate: e.target.value })} /></Field>
          <Field label="Due date" hint="Optional"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        </div>
        <Field label="Description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="space-y-2">{lines.map((l, i) => (
          <div key={i} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr_8rem_2rem]">
            <Select aria-label={`Expense account ${i + 1}`} value={l.accountId} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, accountId: e.target.value } : x)))}><option value="">Expense account…</option>{expense.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</Select>
            <Input aria-label={`Line description ${i + 1}`} placeholder="Description" value={l.description} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
            <Input aria-label={`Amount ${i + 1}`} inputMode="decimal" placeholder="Amount" value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(/[^\d.]/g, "") } : x)))} />
            <button type="button" aria-label="Remove line" disabled={lines.length <= 1} className="text-ink-soft hover:text-red-600 disabled:opacity-30" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
          </div>))}
          <button type="button" className="text-sm font-bold text-teal-700 hover:underline" onClick={() => setLines([...lines, { accountId: "", description: "", amount: "" }])}>+ Add a line</button></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.claimVat} onChange={(e) => setF({ ...f, claimVat: e.target.checked })} />Claim input VAT (supplier is VAT-registered and the bill shows VAT)</label>
          <Field label="Withholding code (ATC)" hint="Applied when you pay this bill"><Select value={f.atc} onChange={(e) => setF({ ...f, atc: e.target.value })}><option value="">None</option>{atcs.data?.items.filter((a) => a.is_active && a.payee_type !== "CUSTOMER").map((a) => <option key={a.code} value={a.code}>{a.code} · {a.rate}% · {a.description}</option>)}</Select></Field>
        </div>
        <div className="flex items-center justify-between"><b>Total {peso(total)}</b><div className="flex gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save bill</Button></div></div>
      </form>
    </Modal>
  );
}

function Pay({ bills, onClose, onDone }: { bills: Bill[]; onClose: () => void; onDone: () => void }) {
  const atcs = useApi<{ items: Atc[] }>("/accounting/atc");
  const sup = bills[0];
  const [f, setF] = useState({ method: "BANK_TRANSFER", referenceNo: "", paidDate: today(), atc: bills.find((b) => b.atc)?.atc ?? "", withheld: "0" });
  const [amts, setAmts] = useState<Record<string, string>>(Object.fromEntries(bills.map((b) => [b.id, String(b.balance)])));
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const total = bills.reduce((s, b) => s + (Number(amts[b.id]) || 0), 0); const wh = Number(f.withheld) || 0;
  const rate = atcs.data?.items.find((a) => a.code === f.atc)?.rate ?? 0;
  const base = bills.reduce((s, b) => { const a = Number(amts[b.id]) || 0; return s + (b.gross > 0 ? (a * b.net_amount) / b.gross : 0); }, 0);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api("/payables/payments", { method: "POST", body: { supplierId: sup.supplier_id, method: f.method, referenceNo: f.referenceNo, paidDate: f.paidDate, atc: f.atc, withheldAmount: wh, allocations: bills.filter((b) => Number(amts[b.id]) > 0).map((b) => ({ billId: b.id, amount: Number(amts[b.id]) })) } }); onDone(); }
    catch (err) { const x = err as ApiError; setError(x.fields ? Object.values(x.fields).join(". ") : x.message); setBusy(false); }
  }
  return (
    <Modal title={`Pay ${sup.supplier_name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        {bills.map((b) => <Field key={b.id} label={`${b.bill_no} · balance ${peso(b.balance)}`}><Input inputMode="decimal" value={amts[b.id]} onChange={(e) => setAmts({ ...amts, [b.id]: e.target.value.replace(/[^\d.]/g, "") })} /></Field>)}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Method"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="BANK_TRANSFER">Bank transfer</option><option value="CHEQUE">Cheque</option><option value="CASH">Cash</option></Select></Field>
          <Field label="Date"><Input type="date" value={f.paidDate} onChange={(e) => setF({ ...f, paidDate: e.target.value })} /></Field>
        </div>
        <Field label={f.method === "CASH" ? "Reference no." : "Reference no. (required)"} hint="Cheque or transfer number"><Input value={f.referenceNo} onChange={(e) => setF({ ...f, referenceNo: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Withholding code"><Select value={f.atc} onChange={(e) => setF({ ...f, atc: e.target.value })}><option value="">No withholding</option>{atcs.data?.items.filter((a) => a.is_active && a.payee_type !== "CUSTOMER").map((a) => <option key={a.code} value={a.code}>{a.code} · {a.rate}%</option>)}</Select></Field>
          <Field label="Tax withheld" hint={f.atc ? <button type="button" className="font-bold text-teal-700" onClick={() => setF({ ...f, withheld: (Math.round(base * rate) / 100).toFixed(2) })}>Suggest {peso(Math.round(base * rate) / 100)}</button> : "Choose a code first"}><Input inputMode="decimal" value={f.withheld} onChange={(e) => setF({ ...f, withheld: e.target.value.replace(/[^\d.]/g, "") })} /></Field>
        </div>
        <div className="rounded-lg bg-paper p-3 text-sm font-bold">Settles {peso(total)} · tax withheld {peso(wh)} · you pay {peso(total - wh)}</div>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy} disabled={total <= 0 || wh > total}>Record payment</Button></div>
      </form>
    </Modal>
  );
}

function VoidAsk({ title, path, onClose, onDone }: { title: string; path: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState(""); const [error, setError] = useState<string | null>(null);
  async function go(e: React.FormEvent) { e.preventDefault(); try { await api(path, { method: "POST", body: { reason } }); onDone(); } catch (x) { setError((x as ApiError).message); } }
  return <Modal title={title} onClose={onClose}><form onSubmit={go} className="space-y-4">{error && <ErrorNote message={error} />}<Field label="Reason"><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field><div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="danger" disabled={reason.trim().length < 3}>Void</Button></div></form></Modal>;
}

export default function BillsPage() {
  const { can } = useAuth(); const canWrite = can("finance");
  const [tab, setTab] = useState<"bills" | "payments">("bills"); const [status, setStatus] = useState("UNPAID"); const [search, setSearch] = useState(""); const [term, setTerm] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(search), 300); return () => clearTimeout(t); }, [search]);
  const bills = useApi<{ items: Bill[]; total: number; open_balance: number }>(`/payables/bills?status=${status}${term ? `&search=${encodeURIComponent(term)}` : ""}`);
  const pays = useApi<{ items: any[] }>("/payables/payments");
  const [sel, setSel] = useState<string[]>([]); const [modal, setModal] = useState<"new" | "pay" | null>(null); const [voidBill, setVoidBill] = useState<Bill | null>(null); const [voidPay, setVoidPay] = useState<any | null>(null);
  const picked = bills.data?.items.filter((b) => sel.includes(b.id)) ?? [];
  const sameSupplier = picked.length > 0 && picked.every((b) => b.supplier_id === picked[0].supplier_id);
  const reload = () => { bills.reload(); pays.reload(); setSel([]); };
  return (
    <>
      <PageHeader title="Supplier bills" subtitle="What you owe suppliers. Receiving a purchase order creates its bill automatically; add other expenses here. Paying a bill can withhold tax (EWT) for the BIR."
        actions={canWrite && <Button onClick={() => setModal("new")}><Plus className="h-4 w-4" />New bill</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="tablist" className="flex gap-1 rounded-lg bg-paper p-1">{(["bills", "payments"] as const).map((k) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-md px-3 py-1.5 text-sm font-bold ${tab === k ? "bg-white shadow-sm" : "text-ink-soft"}`}>{k === "bills" ? "Bills" : "Payments made"}</button>)}</div>
        {tab === "bills" && <>
          <Select aria-label="Status" className="w-40" value={status} onChange={(e) => { setStatus(e.target.value); setSel([]); }}><option value="UNPAID">Unpaid</option><option value="PAID">Paid</option><option value="VOID">Void</option><option value="">All</option></Select>
          <Input aria-label="Search" className="min-w-[12rem] flex-1" placeholder="Search bill, supplier or invoice no." value={search} onChange={(e) => setSearch(e.target.value)} />
          {canWrite && <Button disabled={!sameSupplier} onClick={() => setModal("pay")}>Pay selected</Button>}</>}
      </div>
      {tab === "bills" ? (<>
        {bills.error && <ErrorNote message={bills.error} />}
        <div className="panel overflow-x-auto">
          {bills.loading && !bills.data ? <Skeleton rows={6} /> : !bills.data?.items.length ? <Empty title="No bills" hint="Receive a purchase order or add a bill." /> : (
            <table className="w-full min-w-[820px]"><thead className="border-b border-line"><tr><th className="th w-8" /><th className="th">Bill</th><th className="th">Supplier</th><th className="th">Date</th><th className="th text-right">Total</th><th className="th text-right">VAT</th><th className="th text-right">Balance</th><th className="th">Status</th><th className="th" /></tr></thead>
              <tbody className="divide-y divide-line">{bills.data.items.map((b) => (
                <tr key={b.id}><td className="td">{canWrite && (b.status === "OPEN" || b.status === "PARTIAL") && <input type="checkbox" aria-label={`Select ${b.bill_no}`} checked={sel.includes(b.id)} onChange={(e) => setSel(e.target.checked ? [...sel, b.id] : sel.filter((x) => x !== b.id))} />}</td>
                  <td className="td font-bold">{b.bill_no}{b.supplier_ref && <div className="text-xs font-normal text-ink-soft">{b.supplier_ref}</div>}</td><td className="td">{b.supplier_name}</td><td className="td">{b.bill_date}{b.due_date && <div className="text-xs text-ink-soft">due {b.due_date}</div>}</td>
                  <td className="td text-right tabular-nums">{peso(b.gross)}</td><td className="td text-right tabular-nums">{b.vat_amount ? peso(b.vat_amount) : ""}</td><td className="td text-right font-bold tabular-nums">{peso(b.balance)}</td>
                  <td className="td"><Badge tone={tone(b.status)}>{b.status}</Badge></td><td className="td text-right">{canWrite && b.status !== "VOID" && b.paid === 0 && <button className="text-sm font-bold text-red-600 hover:underline" onClick={() => setVoidBill(b)}>Void</button>}</td></tr>))}</tbody></table>)}
        </div>
        {bills.data && <p className="mt-3 text-sm text-ink-soft">Open balance for this view: <b>{peso(bills.data.open_balance)}</b></p>}
      </>) : (
        <div className="panel overflow-x-auto">{pays.loading && !pays.data ? <Skeleton rows={4} /> : !pays.data?.items.length ? <Empty title="No payments yet" hint="Pay a bill and it will appear here." /> : (
          <table className="w-full min-w-[680px]"><thead className="border-b border-line"><tr><th className="th">Payment</th><th className="th">Supplier</th><th className="th">Date</th><th className="th">Method</th><th className="th text-right">Settled</th><th className="th text-right">Tax withheld</th><th className="th">Status</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-line">{pays.data.items.map((p) => <tr key={p.id}><td className="td font-bold">{p.payment_no}</td><td className="td">{p.supplier_name}</td><td className="td">{p.paid_date}</td><td className="td">{p.method.replace("_", " ")}</td>
              <td className="td text-right tabular-nums">{peso(p.amount)}</td><td className="td text-right tabular-nums">{p.withheld_amount ? `${peso(p.withheld_amount)} ${p.atc ?? ""}` : ""}</td><td className="td"><Badge tone={p.status === "VOID" ? "bad" : "good"}>{p.status}</Badge></td>
              <td className="td text-right">{canWrite && p.status !== "VOID" && <button className="text-sm font-bold text-red-600 hover:underline" onClick={() => setVoidPay(p)}>Void</button>}</td></tr>)}</tbody></table>)}</div>)}
      {modal === "new" && <NewBill onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {modal === "pay" && <Pay bills={picked} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {voidBill && <VoidAsk title={`Void ${voidBill.bill_no}`} path={`/payables/bills/${voidBill.id}/void`} onClose={() => setVoidBill(null)} onDone={() => { setVoidBill(null); reload(); }} />}
      {voidPay && <VoidAsk title={`Void ${voidPay.payment_no}`} path={`/payables/payments/${voidPay.id}/void`} onClose={() => setVoidPay(null)} onDone={() => { setVoidPay(null); reload(); }} />}
    </>
  );
}
