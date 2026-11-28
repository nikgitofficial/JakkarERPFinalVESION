"use client";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";
import { peso } from "@/lib/units";

interface Run { id: string; run_no: string; kind: "THIRTEENTH" | "FINAL"; year: number; pay_date: string; status: "DRAFT" | "FINALIZED"; posted: boolean; employees: number; gross: number; net: number }
interface Line { kind: "EARNING" | "DEDUCTION"; category: "PAY" | "TAX" | "CONTRIBUTION" | "OTHER"; label: string; amount: number }
interface Item { id: string; employee_id: string; employee_name: string; employee_no: string; gross: number; deductions: number; net: number; lines: Line[] }
interface Detail { run: Run & { entry_no: string | null }; items: Item[]; totals: { gross: number; deductions: number; net: number }; exemptLimit: number }
const kindName = (r: Run) => (r.kind === "FINAL" ? "Final pay" : `13th month ${r.year}`);
const CAT = { TAX: "Withholding tax", CONTRIBUTION: "SSS / PhilHealth / Pag-IBIG", OTHER: "Loan / other" } as const;

function NewRun({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const y = new Date().getFullYear();
  const [f, setF] = useState({ kind: "THIRTEENTH", year: String(y), payDate: `${y}-12-15`, employeeId: "" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const people = useApi<{ items: { id: string; full_name: string }[] }>("/hr/employees?status=INACTIVE");
  const gone = people.data?.items ?? [];
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api<{ id: string }>("/hr/special-pay/runs", { method: "POST", body: { kind: f.kind, year: Number(f.year), payDate: f.payDate, employeeId: f.kind === "FINAL" ? f.employeeId : undefined } }); onDone(r.id); }
    catch (x) { setErr((x as ApiError).fields ? "Check the year, pay date and employee" : (x as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title="New special pay run" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {err && <ErrorNote message={err} />}
        <Field label="Type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="THIRTEENTH">13th month pay (everyone paid this year)</option><option value="FINAL">Final pay (one separated employee)</option></Select></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Year" hint={f.kind === "THIRTEENTH" ? "Basic salary earned in this year ÷ 12" : "Year of separation"}><Input inputMode="numeric" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} /></Field>
          <Field label="Pay date"><Input type="date" value={f.payDate} onChange={(e) => setF({ ...f, payDate: e.target.value })} /></Field>
        </div>
        {f.kind === "FINAL" && <Field label="Employee" hint="Only separated employees. Record the separation on their profile first."><Select value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}><option value="">Choose</option>{gone.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select></Field>}
        <p className="text-xs text-ink-soft">Only finalized payroll runs count. You can edit every line before finalizing.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Create</Button></div>
      </form>
    </Modal>
  );
}

function EditLines({ run, item, onClose, onDone }: { run: string; item: Item; onClose: () => void; onDone: () => void }) {
  const [lines, setLines] = useState<(Line & { amountText: string })[]>(item.lines.map((l) => ({ ...l, amountText: String(l.amount) })));
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const set = (i: number, p: Partial<Line & { amountText: string }>) => setLines(lines.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const add = (kind: "EARNING" | "DEDUCTION") => setLines([...lines, { kind, category: kind === "EARNING" ? "PAY" : "TAX", label: "", amount: 0, amountText: "" }]);
  const gross = lines.filter((l) => l.kind === "EARNING").reduce((s, l) => s + (Number(l.amountText) || 0), 0);
  const ded = lines.filter((l) => l.kind === "DEDUCTION").reduce((s, l) => s + (Number(l.amountText) || 0), 0);
  async function save() {
    setBusy(true); setErr(null);
    try { await api(`/hr/special-pay/runs/${run}/employees/${item.employee_id}`, { method: "PUT", body: { lines: lines.filter((l) => l.label.trim() && Number(l.amountText) > 0).map((l) => ({ kind: l.kind, category: l.category, label: l.label.trim(), amount: Number(l.amountText) })) } }); onDone(); onClose(); }
    catch (x) { setErr((x as ApiError).fields ? "Every line needs a label and an amount" : (x as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title={item.employee_name} onClose={onClose} wide>
      <div className="space-y-3">
        {err && <ErrorNote message={err} />}
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_9rem_7rem_auto] items-center gap-2">
            <Input aria-label="Label" value={l.label} onChange={(e) => set(i, { label: e.target.value })} placeholder={l.kind === "EARNING" ? "Pay item" : "Deduction"} />
            {l.kind === "DEDUCTION" ? <Select aria-label="Category" value={l.category} onChange={(e) => set(i, { category: e.target.value as Line["category"] })}>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select> : <span className="text-xs text-ink-soft">Earning</span>}
            <Input aria-label="Amount" inputMode="decimal" value={l.amountText} onChange={(e) => set(i, { amountText: e.target.value })} placeholder="0.00" />
            <Button variant="ghost" aria-label="Remove line" onClick={() => setLines(lines.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
          </div>))}
        <div className="flex gap-2"><Button variant="ghost" onClick={() => add("EARNING")}><Plus className="h-4 w-4" />Pay</Button><Button variant="ghost" onClick={() => add("DEDUCTION")}><Plus className="h-4 w-4" />Deduction</Button></div>
        <div className="flex justify-between border-t border-line pt-3 text-sm"><span>Gross {peso(gross)} · Deductions {peso(ded)}</span><b>Net {peso(gross - ded)}</b></div>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Save</Button></div>
      </div>
    </Modal>
  );
}

function RunView({ id, onBack }: { id: string; onBack: () => void }) {
  const { can } = useAuth(); const confirm = useConfirm();
  const { data, loading, error, reload } = useApi<Detail>(`/hr/special-pay/runs/${id}`);
  const [edit, setEdit] = useState<Item | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [cash, setCash] = useState("1010");
  if (loading && !data) return <Skeleton />;
  if (!data) return <ErrorNote message={error ?? "Run not found"} />;
  const { run, items, totals } = data; const draft = run.status === "DRAFT";
  async function act(fn: () => Promise<void>) { setBusy(true); setErr(null); try { await fn(); } catch (x) { setErr((x as ApiError).message); } setBusy(false); }
  const finalize = () => act(async () => { if (!(await confirm({ title: `Finalize ${run.run_no}?`, message: "The amounts are locked. This can't be undone.", confirmLabel: "Finalize" }))) return; await api(`/hr/special-pay/runs/${id}/finalize`, { method: "POST", body: {} }); reload(); });
  const remove = () => act(async () => { if (!(await confirm({ title: `Delete ${run.run_no}?`, message: "The draft is removed.", confirmLabel: "Delete" }))) return; await api(`/hr/special-pay/runs/${id}`, { method: "DELETE" }); onBack(); });
  const post = (p: "post" | "unpost") => act(async () => { await api(`/hr/special-pay/runs/${id}/${p}`, { method: "POST", body: p === "post" ? { cashAccount: cash } : {} }); reload(); });
  return (
    <>
      <PageHeader title={`${run.run_no} · ${kindName(run)}`} subtitle={`Pay date ${day(run.pay_date)}`}
        actions={<div className="flex flex-wrap items-center gap-2"><Button variant="ghost" onClick={onBack}>Back</Button><Badge tone={draft ? "warn" : "good"}>{draft ? "Draft" : "Finalized"}</Badge>
          {draft && can("hr") && <><Button variant="ghost" onClick={remove}>Delete</Button><Button onClick={finalize} loading={busy}>Finalize</Button></>}</div>} />
      {err && <div className="mb-4"><ErrorNote message={err} /></div>}
      {!draft && (can("hr") || can("finance")) && (
        <div className="panel mb-4 flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          {run.posted ? <><span><Badge tone="good">In the books</Badge> <span className="ml-2">Posted as <b>{run.entry_no}</b></span></span><Button variant="ghost" onClick={() => post("unpost")} loading={busy}>Remove from books</Button></>
            : <><span className="text-ink-soft">Not in the books yet.</span><span className="flex items-center gap-2"><Select aria-label="Paid from" value={cash} onChange={(e) => setCash(e.target.value)} className="w-44"><option value="1010">Paid from Bank</option><option value="1000">Paid from Cash</option></Select><Button onClick={() => post("post")} loading={busy}>Post to books</Button></span></>}
        </div>)}
      {run.kind === "THIRTEENTH" && <p className="mb-3 text-sm text-ink-soft">13th month and other benefits are tax-free up to {peso(data.exemptLimit)} a year. If someone goes above that, add a withholding tax deduction for the excess.</p>}
      {run.kind === "FINAL" && <p className="mb-3 text-sm text-ink-soft">Check each line: unused leave is only paid if your policy converts it to cash, so remove it if not. Add withholding tax and any loans or other deductions by hand.</p>}
      <div className="space-y-3">
        {items.map((i) => (
          <div key={i.id} className="panel p-4">
            <div className="mb-2 flex items-center justify-between"><div className="font-bold">{i.employee_name} <span className="text-xs font-normal text-ink-soft">{i.employee_no}</span></div>{draft && can("hr") && <Button variant="ghost" onClick={() => setEdit(i)}>Edit lines</Button>}</div>
            <table className="w-full text-sm"><tbody className="divide-y divide-line">{i.lines.map((l, k) => <tr key={k}><td className="py-1.5">{l.label}</td><td className="py-1.5 text-right tabular-nums">{l.kind === "DEDUCTION" ? "− " : ""}{peso(l.amount)}</td></tr>)}</tbody></table>
            <div className="mt-2 flex justify-between border-t border-line pt-2 text-sm"><span className="text-ink-soft">Gross {peso(i.gross)} · Deductions {peso(i.deductions)}</span><b>Net {peso(i.net)}</b></div>
          </div>))}
        <div className="flex justify-end text-sm"><b>Total net {peso(totals.net)}</b></div>
      </div>
      {edit && <EditLines run={id} item={edit} onClose={() => setEdit(null)} onDone={reload} />}
    </>
  );
}

export default function SpecialPayPage() {
  const { can } = useAuth(); const { data, loading, error, reload } = useApi<{ items: Run[] }>("/hr/special-pay/runs");
  const [open, setOpen] = useState(false); const [view, setView] = useState<string | null>(null);
  if (view) return <RunView id={view} onBack={() => { setView(null); reload(); }} />;
  return (
    <>
      <PageHeader title="13th month and final pay" subtitle="Year-end 13th month pay and the last pay of employees who left." actions={can("hr") ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" />New run</Button> : undefined} />
      {error && <ErrorNote message={error} />}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No runs yet" hint="Create one after the year's payroll runs are finalized." /> : (
          <table className="w-full min-w-[640px] text-sm"><thead className="border-b border-line"><tr><th className="th">Run</th><th className="th">Type</th><th className="th">Pay date</th><th className="th text-right">Employees</th><th className="th text-right">Net</th><th className="th">Status</th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((r) => (
              <tr key={r.id} className="cursor-pointer hover:bg-paper" onClick={() => setView(r.id)}><td className="td font-bold">{r.run_no}</td><td className="td">{kindName(r)}</td><td className="td">{day(r.pay_date)}</td><td className="td text-right tabular-nums">{r.employees}</td><td className="td text-right tabular-nums">{peso(r.net)}</td>
                <td className="td"><Badge tone={r.status === "DRAFT" ? "warn" : "good"}>{r.status === "DRAFT" ? "Draft" : r.posted ? "In books" : "Finalized"}</Badge></td></tr>))}</tbody></table>)}
      </div>
      {open && <NewRun onClose={() => setOpen(false)} onDone={(id) => { setOpen(false); reload(); setView(id); }} />}
    </>
  );
}
