"use client";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";
import { FREQ } from "@/lib/hr";
import { peso } from "@/lib/units";
import { useRouter } from "next/navigation";

interface Period { id: string; period_no: string; date_from: string; date_to: string; pay_date: string; frequency: string; status: "DRAFT" | "FINALIZED"; employees: number; gross: number; net: number }

function NewPeriod({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const t = new Date(); const y = t.getFullYear(), m = t.getMonth();
  const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [f, setF] = useState({ frequency: "SEMI_MONTHLY", dateFrom: iso(new Date(y, m, 1)), dateTo: iso(new Date(y, m, 15)), payDate: iso(new Date(y, m, 15)), manualDeductions: false });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const preset = (which: "first" | "second" | "month") => {
    const last = new Date(y, m + 1, 0);
    setF({ ...f, dateFrom: iso(new Date(y, m, which === "second" ? 16 : 1)), dateTo: iso(which === "first" ? new Date(y, m, 15) : last), payDate: iso(which === "first" ? new Date(y, m, 15) : last), frequency: which === "month" ? "MONTHLY" : "SEMI_MONTHLY" });
  };
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api<{ id: string }>("/hr/payroll/periods", { method: "POST", body: f }); router.push(`/hr/payroll/${r.id}`); } catch (x) { setErr((x as ApiError).fields ? "Check the dates" : (x as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title="New payroll run" onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {err && <ErrorNote message={err} />}
        <div className="flex flex-wrap gap-2 text-sm"><span className="self-center text-ink-soft">This month:</span><Button type="button" variant="ghost" onClick={() => preset("first")}>1st – 15th</Button><Button type="button" variant="ghost" onClick={() => preset("second")}>16th – end</Button><Button type="button" variant="ghost" onClick={() => preset("month")}>Whole month</Button></div>
        <Field label="Pay schedule" hint="Only employees paid on this schedule are included"><Select value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}>{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <div className="grid gap-4 sm:grid-cols-3"><Field label="From"><Input type="date" value={f.dateFrom} onChange={(e) => setF({ ...f, dateFrom: e.target.value })} /></Field><Field label="To"><Input type="date" value={f.dateTo} onChange={(e) => setF({ ...f, dateTo: e.target.value })} /></Field><Field label="Pay date"><Input type="date" value={f.payDate} onChange={(e) => setF({ ...f, payDate: e.target.value })} /></Field></div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={f.manualDeductions} onChange={(e) => setF({ ...f, manualDeductions: e.target.checked })} /><span>I will type the absences and late/undertime deductions myself <span className="text-ink-soft">(otherwise they are worked out from attendance)</span></span></label>
        <p className="text-xs text-ink-soft">The payslips are worked out from the attendance, leave and holidays already recorded for these dates.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Create payroll</Button></div>
      </form>
    </Modal>
  );
}

export default function PayrollPage() {
  const { can } = useAuth();
  const { data, loading, error } = useApi<{ items: Period[] }>("/hr/payroll/periods");
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader title="Payroll" subtitle="One run per pay period. Review the draft, adjust, then finalize to lock it." actions={can("hr") && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New payroll run</Button>} />
      {error && <div className="mb-4"><ErrorNote message={error} /></div>}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No payroll runs yet" /> : (
          <table className="w-full min-w-[760px] text-sm"><thead className="border-b border-line"><tr><th className="th">Run</th><th className="th">Period</th><th className="th">Pay date</th><th className="th">Schedule</th><th className="th text-right">Employees</th><th className="th text-right">Gross</th><th className="th text-right">Net pay</th><th className="th">Status</th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((p) => (
              <tr key={p.id} className="hover:bg-paper/60"><td className="td font-bold"><Link href={`/hr/payroll/${p.id}`} className="text-teal-700 hover:underline">{p.period_no}</Link></td><td className="td">{day(p.date_from)} – {day(p.date_to)}</td><td className="td">{day(p.pay_date)}</td>
                <td className="td">{FREQ[p.frequency as keyof typeof FREQ]}</td><td className="td text-right tabular-nums">{p.employees}</td><td className="td text-right tabular-nums">{peso(p.gross)}</td><td className="td text-right tabular-nums">{peso(p.net)}</td>
                <td className="td"><Badge tone={p.status === "FINALIZED" ? "good" : "warn"}>{p.status === "FINALIZED" ? "Finalized" : "Draft"}</Badge></td></tr>))}</tbody></table>)}
      </div>
      {adding && <NewPeriod onClose={() => setAdding(false)} />}
    </>
  );
}
