"use client";
import { Plus, Printer, Trash2 } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Badge, Button, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCompany } from "@/lib/company";
import { day } from "@/lib/dates";
import { printSheet } from "@/lib/print";
import { peso } from "@/lib/units";
import { FREQ } from "@/lib/hr";

interface Slip { id: string; employee_id: string; employee_no: string; name: string; department_name: string | null; basic_pay: number; overtime_pay: number; premium_pay: number; allowance: number; other_earnings: number; gross: number; total_deductions: number; net: number; sss: number; philhealth: number; pagibig: number; tax: number; absence_deduction: number; late_deduction: number; absence_manual: number | null; late_manual: number | null; absent_days: number; late_minutes: number }
interface Detail { period: { id: string; period_no: string; date_from: string; date_to: string; pay_date: string; frequency: string; status: "DRAFT" | "FINALIZED"; manual_deductions: boolean; posted: boolean }; items: Slip[]; totals: { gross: number; deductions: number; net: number; sss: number; philhealth: number; pagibig: number; tax: number } }
interface Full { payslip: Record<string, any>; lines: { id: string; kind: "EARNING" | "DEDUCTION"; label: string; amount: number; taxable: boolean }[] }

const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));
const clean = (v: string) => v.replace(/[^\d.]/g, "");

/** One click for everyone: fill late, undertime and absences from the time logs, drop typed amounts, and recompute. */
function AutoDeductions({ id, period, items, onClose, onDone }: { id: string; period: { date_from: string; date_to: string }; items: Slip[]; onClose: () => void; onDone: (m: string) => void }) {
  const [markAbsent, setMarkAbsent] = useState(true); const [overwrite, setOverwrite] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ late: number; undertime: number; absent: number }>("/hr/attendance/auto-fill", { method: "POST", body: { from: period.date_from, to: period.date_to, markAbsent, overwrite } });
      await api(`/hr/payroll/periods/${id}/deductions`, { method: "PUT", body: { manual: false, items: items.map((s) => ({ payslipId: s.id, absence: null, late: null })) } });
      onDone(`Automatic deductions applied for everyone: ${r.late} late day(s), ${r.undertime} undertime day(s) and ${r.absent} absent day(s) filled from the time logs, then payslips recomputed.`); onClose();
    } catch (x) { setErr((x as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title="Use automatic deductions" onClose={onClose}>
      <div className="space-y-3 text-sm">
        {err && <ErrorNote message={err} />}
        <p>For <b>every employee in this run</b> ({period.date_from} to {period.date_to}) this will:</p>
        <ul className="list-disc space-y-1 pl-5 text-ink-soft"><li>read the time logs and fill each day&apos;s <b>late</b> and <b>undertime</b> minutes against the employee&apos;s shift;</li><li>switch off the typed absence and late amounts, so deductions come from attendance (daily rate ÷ hours per day ÷ 60 per minute);</li><li>recompute all payslips.</li></ul>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={markAbsent} onChange={(e) => setMarkAbsent(e.target.checked)} /><span>Mark a working day as <b>absent</b> when an employee who uses the time clock has no time logs that day (rest days, holidays, leave and future days are skipped).</span></label>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /><span>Replace late/undertime minutes HR already typed on the Daily sheet. Leave unticked to keep them.</span></label>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={go} loading={busy}>Apply to everyone</Button></div>
      </div>
    </Modal>
  );
}

/** Type the absence and late/undertime amounts for everyone in the run. */
function DeductionsGrid({ id, manualNow, items, onClose, onSaved }: { id: string; manualNow: boolean; items: Slip[]; onClose: () => void; onSaved: () => void }) {
  const [manual, setManual] = useState(manualNow);
  const [rows, setRows] = useState<Record<string, { absence: string; late: string }>>(() => Object.fromEntries(items.map((s) => [s.id, { absence: s.absence_manual == null ? "" : String(s.absence_manual), late: s.late_manual == null ? "" : String(s.late_manual) }])));
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const set = (sid: string, k: "absence" | "late", v: string) => setRows({ ...rows, [sid]: { ...rows[sid], [k]: clean(v) } });
  async function save() {
    setBusy(true); setErr(null);
    try {
      await api(`/hr/payroll/periods/${id}/deductions`, { method: "PUT", body: { manual, items: items.map((s) => ({ payslipId: s.id, absence: numOrNull(rows[s.id].absence), late: numOrNull(rows[s.id].late) })) } });
      onSaved(); onClose();
    } catch (x) { setErr((x as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title="Absences and late deductions" onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        {err && <ErrorNote message={err} />}
        <label className="flex items-start gap-2 rounded-lg bg-paper p-3"><input type="checkbox" className="mt-0.5" checked={manual} onChange={(e) => setManual(e.target.checked)} />
          <span><b>I will enter these by hand.</b> Absences and late/undertime are no longer taken from attendance: a blank box counts as 0. Untick to work them out from attendance again (a typed amount still wins).</span></label>
        <div className="max-h-[55vh] overflow-auto rounded-lg border border-line">
          <table className="w-full"><thead className="sticky top-0 border-b border-line bg-white"><tr><th className="th">Employee</th><th className="th text-right">Attendance</th><th className="th w-28 text-right">Absences ₱</th><th className="th w-28 text-right">Late ₱</th></tr></thead>
            <tbody className="divide-y divide-line">{items.map((s) => (
              <tr key={s.id}><td className="td"><div className="font-bold">{s.name}</div><div className="text-xs text-ink-soft">{s.employee_no}</div></td>
                <td className="td text-right text-xs text-ink-soft">{s.absent_days} absent<br />{s.late_minutes} min late</td>
                <td className="td"><Input aria-label={`Absences for ${s.name}`} inputMode="decimal" className="text-right" placeholder={manual ? "0" : "auto"} value={rows[s.id].absence} onChange={(e) => set(s.id, "absence", e.target.value)} /></td>
                <td className="td"><Input aria-label={`Late for ${s.name}`} inputMode="decimal" className="text-right" placeholder={manual ? "0" : "auto"} value={rows[s.id].late} onChange={(e) => set(s.id, "late", e.target.value)} /></td></tr>))}</tbody></table>
        </div>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Save and recompute</Button></div>
      </div>
    </Modal>
  );
}

function SlipModal({ id, editable, onClose, onChanged }: { id: string; editable: boolean; onClose: () => void; onChanged: () => void }) {
  const company = useCompany();
  const { data, reload } = useApi<Full>(`/hr/payroll/payslips/${id}`);
  const [lines, setLines] = useState<Full["lines"]>([]);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setLines(data.lines); }, [data]);
  const [absIn, setAbsIn] = useState(""); const [lateIn, setLateIn] = useState("");
  useEffect(() => { if (data) { setAbsIn(data.payslip.absence_manual == null ? "" : String(data.payslip.absence_manual)); setLateIn(data.payslip.late_manual == null ? "" : String(data.payslip.late_manual)); } }, [data]);
  async function saveDeductions(abs: string | null, late: string | null) {
    setBusy(true); setErr(null);
    try { await api(`/hr/payroll/payslips/${id}/deductions`, { method: "PUT", body: { absence: abs == null ? null : numOrNull(abs), late: late == null ? null : numOrNull(late) } }); reload(); onChanged(); } catch (x) { setErr((x as ApiError).message); }
    setBusy(false);
  }
  if (!data) return <Modal title="Payslip" onClose={onClose} wide><Skeleton /></Modal>;
  const p = data.payslip;
  const earn: [string, number][] = [["Basic pay", p.basic_pay], ["Overtime", p.overtime_pay], ["Holiday / rest-day premium", p.premium_pay], ["Allowance", p.allowance], ["Other earnings", p.other_earnings]];
  const ded: [string, number][] = [["Absences", p.absence_deduction], ["Late / undertime", p.late_deduction], ["SSS", p.sss], ["PhilHealth", p.philhealth], ["Pag-IBIG", p.pagibig], ["Withholding tax", p.tax], ["Other deductions", p.other_deductions]];
  const setLine = (i: number, o: Partial<Full["lines"][0]>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...o } : l)));
  async function saveLines() {
    setBusy(true); setErr(null);
    try { await api(`/hr/payroll/payslips/${id}/lines`, { method: "PUT", body: { items: lines.map((l) => ({ kind: l.kind, label: l.label, amount: Number(l.amount || 0), taxable: l.taxable })) } }); reload(); onChanged(); } catch (x) { setErr((x as ApiError).fields ? "Each line needs a label and an amount" : (x as ApiError).message); }
    setBusy(false);
  }
  const print = () => printSheet({ company, title: `Payslip ${p.period_no}`, subtitle: `${day(p.date_from)} – ${day(p.date_to)} · pay date ${day(p.pay_date)}`,
    meta: [["Employee", `${p.name} (${p.employee_no})`], ["Department / position", `${p.department_name ?? "—"} / ${p.position_name ?? "—"}`], ["Days worked / absent / leave", `${p.days_worked} / ${p.absent_days} / ${p.leave_days}`], ["Late+under / OT", `${p.late_minutes} min / ${p.ot_hours} hrs`], ["TIN", p.tin ?? "—"]],
    head: ["Earnings", "Amount", "Deductions", "Amount"], numeric: [1, 3],
    rows: [...Array(Math.max(earn.length, ded.length))].map((_, i) => [earn[i]?.[0] ?? "", earn[i] ? peso(earn[i][1]) : "", ded[i]?.[0] ?? "", ded[i] ? peso(ded[i][1]) : ""]).concat([["Gross pay", peso(p.gross), "Total deductions", peso(p.total_deductions)], ["", "", "NET PAY", peso(p.net)]]),
    footer: `${data.lines.map((l) => `${l.label}: ${peso(l.amount)}`).join(" · ")}${data.lines.length ? " · " : ""}Pay rate ${peso(p.monthly)} a month, ${peso(p.daily)} a day, ${peso(p.hourly)} an hour.` });
  const money = (n: number) => (n ? peso(n) : "—");
  return (
    <Modal title={`${p.name}: payslip`} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        {err && <ErrorNote message={err} />}
        <p className="text-ink-soft">{p.period_no} · {day(p.date_from)} – {day(p.date_to)} · days worked {p.days_worked}, absent {p.absent_days}, leave {p.leave_days}, late/under {p.late_minutes} min, OT {p.ot_hours} hrs</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><h3 className="mb-1 font-bold">Earnings</h3>{earn.map(([k, v]) => <div key={k} className="flex justify-between py-0.5"><span className="text-ink-soft">{k}</span><span className="tabular-nums">{money(v)}</span></div>)}<div className="mt-1 flex justify-between border-t border-line pt-1 font-bold"><span>Gross pay</span><span className="tabular-nums">{peso(p.gross)}</span></div></div>
          <div><h3 className="mb-1 font-bold">Deductions</h3>{ded.map(([k, v]) => <div key={k} className="flex justify-between py-0.5"><span className="text-ink-soft">{k}</span><span className="tabular-nums">{money(v)}</span></div>)}<div className="mt-1 flex justify-between border-t border-line pt-1 font-bold"><span>Total deductions</span><span className="tabular-nums">{peso(p.total_deductions)}</span></div></div>
        </div>
        {editable && (
          <div className="rounded-lg border border-line p-3">
            <h3 className="mb-1 font-bold">Absence and late deductions</h3>
            <p className="mb-2 text-xs text-ink-soft">{p.manual_deductions ? "This run uses amounts typed by HR: blank counts as 0." : "Blank = worked out from attendance. Type an amount to replace it."}</p>
            <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <Field label="Absences (₱)"><Input inputMode="decimal" className="text-right" placeholder={p.manual_deductions ? "0" : "auto"} value={absIn} onChange={(e) => setAbsIn(clean(e.target.value))} /></Field>
              <Field label="Late / undertime (₱)"><Input inputMode="decimal" className="text-right" placeholder={p.manual_deductions ? "0" : "auto"} value={lateIn} onChange={(e) => setLateIn(clean(e.target.value))} /></Field>
              <div className="flex gap-2"><Button onClick={() => saveDeductions(absIn, lateIn)} loading={busy}>Save</Button><Button variant="ghost" onClick={() => saveDeductions(null, null)}>Use automatic</Button></div>
            </div>
          </div>
        )}
        <div className="flex justify-between rounded-lg bg-paper px-4 py-3 text-lg font-bold"><span>Net pay</span><span className="tabular-nums">{peso(p.net)}</span></div>
        <div>
          <h3 className="mb-1 font-bold">Adjustments (loans, bonuses, other)</h3>
          {lines.length === 0 && <p className="text-ink-soft">None.</p>}
          {lines.map((l, i) => (
            <div key={i} className="mb-2 grid grid-cols-[8rem_1fr_7rem_auto_auto] items-center gap-2">
              <Select aria-label="Kind" disabled={!editable} value={l.kind} onChange={(e) => setLine(i, { kind: e.target.value as any })}><option value="EARNING">Earning</option><option value="DEDUCTION">Deduction</option></Select>
              <Input aria-label="Label" disabled={!editable} value={l.label} onChange={(e) => setLine(i, { label: e.target.value })} placeholder="e.g. SSS loan" />
              <Input aria-label="Amount" inputMode="decimal" disabled={!editable} value={String(l.amount ?? "")} onChange={(e) => setLine(i, { amount: e.target.value.replace(/[^\d.]/g, "") as any })} />
              {l.kind === "EARNING" ? <label className="flex items-center gap-1 text-xs"><input type="checkbox" disabled={!editable} checked={l.taxable} onChange={(e) => setLine(i, { taxable: e.target.checked })} />Taxable</label> : <span />}
              {editable && <button aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))} className="rounded p-1 text-ink-soft hover:bg-paper hover:text-red-600"><Trash2 className="h-4 w-4" /></button>}
            </div>))}
          {editable && <div className="flex gap-2"><Button variant="ghost" onClick={() => setLines([...lines, { id: "", kind: "DEDUCTION", label: "", amount: 0, taxable: false }])}><Plus className="h-4 w-4" />Add line</Button><Button onClick={saveLines} loading={busy}>Save adjustments</Button></div>}
        </div>
        <div className="flex justify-end"><Button variant="ghost" onClick={print}><Printer className="h-4 w-4" />Print payslip</Button></div>
      </div>
    </Modal>
  );
}

/** Put one employee into the run (back in after removal, or added late). Held people are listed so they're easy to find. */
function AddEmployee({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const held = useApi<{ items: { employee_id: string; name: string; employee_no: string; reason: string | null }[] }>(`/hr/payroll/periods/${id}/held`);
  const people = useApi<{ items: { id: string; full_name: string }[] }>("/hr/employees?status=ACTIVE");
  const [emp, setEmp] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function add(employeeId: string) {
    setBusy(true); setErr(null);
    try { await api(`/hr/payroll/periods/${id}/payslips`, { method: "POST", body: { employeeId } }); onDone(); onClose(); } catch (x) { setErr((x as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title="Add employee to this run" onClose={onClose}>
      <div className="space-y-4">
        {err && <ErrorNote message={err} />}
        {!!held.data?.items.length && <div><div className="mb-1 text-sm font-bold">Removed from this run</div><ul className="divide-y divide-line text-sm">{held.data.items.map((h) => <li key={h.employee_id} className="flex items-center justify-between gap-3 py-2"><span>{h.name} <span className="text-ink-soft">{h.reason ? `· ${h.reason}` : ""}</span></span><Button variant="ghost" onClick={() => add(h.employee_id)} loading={busy}>Add back</Button></li>)}</ul></div>}
        <Field label="Someone else"><Select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">Choose an employee</option>{people.data?.items.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select></Field>
        <p className="text-xs text-ink-soft">They must be paid on this run&apos;s schedule and employed in these dates.</p>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => emp && add(emp)} disabled={!emp} loading={busy}>Add</Button></div>
      </div>
    </Modal>
  );
}

/** Finalized runs can be posted to the books (salary expense, withholdings owed, cash out). */
function PostingBar({ id, onError }: { id: string; onError: (m: string) => void }) {
  const confirm = useConfirm();
  const { data, reload } = useApi<{ posted: boolean; entry_no: string | null }>(`/hr/payroll/periods/${id}/posting`);
  const [cash, setCash] = useState("1010"); const [busy, setBusy] = useState(false);
  if (!data) return null;
  async function act(path: "post" | "unpost") {
    if (path === "unpost" && !(await confirm({ title: "Remove from the books?", message: "A reversing journal entry is posted. The payroll run itself stays finalized.", confirmLabel: "Remove" }))) return;
    setBusy(true);
    try { await api(`/hr/payroll/periods/${id}/${path}`, { method: "POST", body: path === "post" ? { cashAccount: cash } : {} }); reload(); } catch (x) { onError((x as ApiError).message); }
    setBusy(false);
  }
  return (
    <div className="panel mb-4 flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
      {data.posted
        ? <><span><Badge tone="good">In the books</Badge> <span className="ml-2">Posted as <b>{data.entry_no}</b></span></span><Button variant="ghost" onClick={() => act("unpost")} loading={busy}>Remove from books</Button></>
        : <><span className="text-ink-soft">Not in the books yet. Posting records salaries expense, the SSS / PhilHealth / Pag-IBIG and tax owed, and the cash paid out.</span>
            <span className="flex items-center gap-2"><Select aria-label="Paid from" value={cash} onChange={(e) => setCash(e.target.value)} className="w-44"><option value="1010">Paid from Bank</option><option value="1000">Paid from Cash</option></Select><Button onClick={() => act("post")} loading={busy}>Post to books</Button></span></>}
    </div>
  );
}

export default function PayrollRunPage() {
  const { id } = useParams<{ id: string }>(); const router = useRouter(); const { can } = useAuth(); const confirm = useConfirm(); const company = useCompany();
  const { data, loading, error, reload } = useApi<Detail>(`/hr/payroll/periods/${id}`);
  const [auto, setAuto] = useState(false); const [open, setOpen] = useState<string | null>(null); const [grid, setGrid] = useState(false); const [add, setAdd] = useState(false); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [note, setNote] = useState<string | null>(null);
  if (loading && !data) return <Skeleton />;
  if (!data) return <ErrorNote message={error ?? "Payroll run not found"} />;
  const { period, items, totals } = data; const draft = period.status === "DRAFT";
  async function run(fn: () => Promise<void>) { setBusy(true); setErr(null); setNote(null); try { await fn(); } catch (x) { setErr((x as ApiError).message); } setBusy(false); }
  const recompute = () => run(async () => { const r = await api<{ employees: number }>(`/hr/payroll/periods/${id}/recompute`, { method: "POST", body: {} }); setNote(`Recomputed ${r.employees} payslips from the latest attendance.`); reload(); });
  const finalize = () => run(async () => {
    if (!(await confirm({ title: `Finalize ${period.period_no}?`, message: "Payslips and the attendance for these dates are locked. Check the register first: this can't be undone.", confirmLabel: "Finalize" }))) return;
    await api(`/hr/payroll/periods/${id}/finalize`, { method: "POST", body: {} }); reload();
  });
  const remove = () => run(async () => {
    if (!(await confirm({ title: `Delete ${period.period_no}?`, message: "The draft and its payslips are removed. Attendance is not affected.", confirmLabel: "Delete" }))) return;
    await api(`/hr/payroll/periods/${id}`, { method: "DELETE" }); router.push("/hr/payroll");
  });
  const removeSlip = (s: Slip) => run(async () => {
    if (!(await confirm({ title: `Remove ${s.name} from ${period.period_no}?`, message: "Their payslip is deleted from this run and they stay out when you recompute. You can add them back.", confirmLabel: "Remove" }))) return;
    await api(`/hr/payroll/payslips/${s.id}`, { method: "DELETE", body: {} }); reload();
  });
  const reopen = () => run(async () => {
    if (!(await confirm({ title: `Reopen ${period.period_no}?`, message: "The run goes back to draft so you can correct it. Attendance for these dates unlocks. Finalize again when you're done.", confirmLabel: "Reopen" }))) return;
    await api(`/hr/payroll/periods/${id}/reopen`, { method: "POST", body: {} }); reload();
  });
  const print = () => printSheet({ company, title: `Payroll register ${period.period_no}`, subtitle: `${day(period.date_from)} – ${day(period.date_to)} · pay date ${day(period.pay_date)} · ${FREQ[period.frequency as keyof typeof FREQ]}`, meta: [],
    head: ["Employee", "Basic", "OT", "Premium", "Allowance", "Gross", "SSS", "PhilHealth", "Pag-IBIG", "Tax", "Deductions", "Net pay"], numeric: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    rows: [...items.map((s) => [`${s.name} (${s.employee_no})`, peso(s.basic_pay), peso(s.overtime_pay), peso(s.premium_pay), peso(s.allowance), peso(s.gross), peso(s.sss), peso(s.philhealth), peso(s.pagibig), peso(s.tax), peso(s.total_deductions), peso(s.net)]),
      ["TOTAL", "", "", "", "", peso(totals.gross), peso(totals.sss), peso(totals.philhealth), peso(totals.pagibig), peso(totals.tax), peso(totals.deductions), peso(totals.net)]], footer: "Confidential." });
  return (
    <>
      <PageHeader title={period.period_no} subtitle={`${day(period.date_from)} – ${day(period.date_to)} · pay date ${day(period.pay_date)} · ${FREQ[period.frequency as keyof typeof FREQ]}`}
        actions={<div className="flex flex-wrap items-center gap-2"><Badge tone={draft ? "warn" : "good"}>{draft ? "Draft" : "Finalized"}</Badge>{period.manual_deductions && <Badge tone="neutral">Manual absences / lates</Badge>}<Button variant="ghost" onClick={print}><Printer className="h-4 w-4" />Print register</Button>
          {!draft && can("hr") && !period.posted && <Button variant="ghost" onClick={reopen} loading={busy}>Reopen to edit</Button>}
          {draft && can("hr") && <><Button variant="ghost" onClick={() => setAdd(true)}><Plus className="h-4 w-4" />Add employee</Button><Button variant="ghost" onClick={() => setAuto(true)}>Use automatic deductions</Button><Button variant="ghost" onClick={() => setGrid(true)}>Absences &amp; lates</Button><Button variant="ghost" onClick={recompute} loading={busy}>Recompute</Button><Button variant="ghost" onClick={remove}>Delete</Button><Button onClick={finalize} loading={busy}>Finalize</Button></>}</div>} />
      {!draft && (can("hr") || can("finance")) && <PostingBar id={id} onError={setErr} />}
      {(err || error) && <div className="mb-4"><ErrorNote message={(err || error)!} /></div>}
      {note && <div role="status" className="mb-4 rounded-md bg-teal-50 px-4 py-2 text-sm font-bold text-teal-800">{note}</div>}
      <div className="mb-5 grid gap-4 sm:grid-cols-3"><div className="panel p-4"><div className="text-sm text-ink-soft">Gross pay</div><div className="text-xl font-bold tabular-nums">{peso(totals.gross)}</div></div><div className="panel p-4"><div className="text-sm text-ink-soft">Deductions</div><div className="text-xl font-bold tabular-nums">{peso(totals.deductions)}</div></div><div className="panel p-4"><div className="text-sm text-ink-soft">Net pay</div><div className="text-xl font-bold tabular-nums">{peso(totals.net)}</div></div></div>
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[1000px] text-sm"><thead className="border-b border-line"><tr><th className="th">Employee</th><th className="th text-right">Basic</th><th className="th text-right">OT + premium</th><th className="th text-right">Allowance</th><th className="th text-right">Gross</th><th className="th text-right">Absent / late</th><th className="th text-right">SSS / PH / HDMF</th><th className="th text-right">Tax</th><th className="th text-right">Deductions</th><th className="th text-right">Net pay</th><th className="th"><span className="sr-only">Remove</span></th></tr></thead>
          <tbody className="divide-y divide-line">{items.map((s) => (
            <tr key={s.id} className="cursor-pointer hover:bg-paper/60" onClick={() => setOpen(s.id)}>
              <td className="td"><button className="font-bold text-teal-700 hover:underline" onClick={() => setOpen(s.id)}>{s.name}</button><div className="text-xs text-ink-soft">{s.employee_no} · {s.department_name ?? "No department"}</div></td>
              <td className="td text-right tabular-nums">{peso(s.basic_pay)}</td><td className="td text-right tabular-nums">{peso(s.overtime_pay + s.premium_pay)}</td><td className="td text-right tabular-nums">{peso(s.allowance)}</td><td className="td text-right tabular-nums">{peso(s.gross)}</td>
              <td className="td text-right tabular-nums text-xs">{peso(s.absence_deduction)} / {peso(s.late_deduction)}</td><td className="td text-right tabular-nums text-xs">{peso(s.sss)} / {peso(s.philhealth)} / {peso(s.pagibig)}</td><td className="td text-right tabular-nums">{peso(s.tax)}</td><td className="td text-right tabular-nums">{peso(s.total_deductions)}</td><td className="td text-right font-bold tabular-nums">{peso(s.net)}</td>
              <td className="td text-right" onClick={(e) => e.stopPropagation()}>{draft && can("hr") && <Button variant="ghost" aria-label={`Remove ${s.name} from this run`} onClick={() => removeSlip(s)}><Trash2 className="h-4 w-4" /></Button>}</td></tr>))}</tbody></table>
      </div>
      <p className="mt-3 text-sm text-ink-soft">Click a name for the payslip. SSS, PhilHealth and Pag-IBIG are split across the cut-offs in the month; withholding tax is worked out on each cut-off&apos;s taxable pay. Estimates use the tables in the system and should be checked before paying.</p>
      {auto && <AutoDeductions id={id} period={period} items={items} onClose={() => setAuto(false)} onDone={(m) => { setNote(m); reload(); }} />}
      {grid && <DeductionsGrid id={id} manualNow={period.manual_deductions} items={items} onClose={() => setGrid(false)} onSaved={() => { setNote("Absence and late deductions saved and payslips recomputed."); reload(); }} />}
      {add && <AddEmployee id={id} onClose={() => setAdd(false)} onDone={reload} />}
      {open && <SlipModal id={open} editable={draft && can("hr")} onClose={() => setOpen(null)} onChanged={reload} />}
    </>
  );
}
