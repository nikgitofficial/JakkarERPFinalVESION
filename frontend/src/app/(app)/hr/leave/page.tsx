"use client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";

interface LType { id: string; code: string; name: string; days_per_year: number; is_paid: boolean; is_active: boolean }
interface Req { id: string; request_no: string; status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED"; date_from: string; date_to: string; days: number; reason: string | null; employee_name: string; employee_no: string; type_code: string; type_name: string; decided_by_name: string | null }
const tone = { PENDING: "warn", APPROVED: "good", REJECTED: "bad", CANCELLED: "neutral" } as const;

function NewRequest({ types, onClose, onDone }: { types: LType[]; onClose: () => void; onDone: () => void }) {
  const people = useApi<{ items: { id: string; full_name: string }[] }>("/hr/employees?status=ACTIVE");
  const [f, setF] = useState({ employeeId: "", leaveTypeId: "", dateFrom: "", dateTo: "", reason: "" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api("/hr/leave/requests", { method: "POST", body: { ...f, dateTo: f.dateTo || f.dateFrom } }); onDone(); onClose(); } catch (x) { setErr((x as ApiError).fields ? "Choose the employee, leave type and dates" : (x as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title="New leave request" onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {err && <ErrorNote message={err} />}
        <Field label="Employee"><Select value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}><option value="">Choose</option>{people.data?.items.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select></Field>
        <Field label="Leave type"><Select value={f.leaveTypeId} onChange={(e) => setF({ ...f, leaveTypeId: e.target.value })}><option value="">Choose</option>{types.filter((t) => t.is_active).map((t) => <option key={t.id} value={t.id}>{t.name}{t.is_paid ? "" : " (unpaid)"}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-4"><Field label="From"><Input type="date" value={f.dateFrom} onChange={(e) => setF({ ...f, dateFrom: e.target.value })} /></Field><Field label="To" hint="Leave empty for one day"><Input type="date" value={f.dateTo} onChange={(e) => setF({ ...f, dateTo: e.target.value })} /></Field></div>
        <Field label="Reason"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <p className="text-xs text-ink-soft">Rest days and holidays are not counted.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Submit request</Button></div>
      </form>
    </Modal>
  );
}

function Requests({ types }: { types: LType[] }) {
  const { can } = useAuth(); const confirm = useConfirm();
  const [status, setStatus] = useState("");
  const { data, loading, error, reload } = useApi<{ items: Req[] }>(`/hr/leave/requests${status ? `?status=${status}` : ""}`);
  const [adding, setAdding] = useState(false); const [err, setErr] = useState<string | null>(null);
  async function act(r: Req, what: "approve" | "reject" | "cancel") {
    if (what !== "approve" && !(await confirm({ title: `${what === "reject" ? "Reject" : "Cancel"} ${r.request_no}?`, message: what === "cancel" ? "Any attendance it created is cleared." : "The employee's request is closed.", confirmLabel: what === "reject" ? "Reject" : "Cancel leave" }))) return;
    setErr(null); try { await api(`/hr/leave/requests/${r.id}/${what}`, { method: "POST", body: {} }); reload(); } catch (x) { setErr((x as ApiError).message); }
  }
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select className="max-w-[12rem]" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All requests</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="CANCELLED">Cancelled</option></Select>
        {can("hr") && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New request</Button>}
      </div>
      {(err || error) && <div className="mb-3"><ErrorNote message={(err || error)!} /></div>}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No leave requests" /> : (
          <table className="w-full min-w-[760px] text-sm"><thead className="border-b border-line"><tr><th className="th">Request</th><th className="th">Employee</th><th className="th">Type</th><th className="th">Dates</th><th className="th text-right">Days</th><th className="th">Status</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((r) => (
              <tr key={r.id}><td className="td font-bold">{r.request_no}<div className="text-xs font-normal text-ink-soft">{r.reason ?? ""}</div></td><td className="td">{r.employee_name}</td><td className="td">{r.type_name}</td>
                <td className="td">{day(r.date_from)}{r.date_to !== r.date_from ? ` – ${day(r.date_to)}` : ""}</td><td className="td text-right tabular-nums">{r.days}</td><td className="td"><Badge tone={tone[r.status]}>{r.status[0] + r.status.slice(1).toLowerCase()}</Badge></td>
                <td className="td text-right whitespace-nowrap">{can("hr") && <>
                  {r.status === "PENDING" && <><Button variant="ghost" onClick={() => act(r, "approve")}>Approve</Button><Button variant="ghost" onClick={() => act(r, "reject")}>Reject</Button></>}
                  {(r.status === "PENDING" || r.status === "APPROVED") && <Button variant="ghost" onClick={() => act(r, "cancel")}>Cancel</Button>}</>}</td></tr>))}</tbody></table>)}
      </div>
      {adding && <NewRequest types={types} onClose={() => setAdding(false)} onDone={reload} />}
    </>
  );
}

interface Bal { used: number; left: number; credit: number; adjustment: number }
interface BalData { year: number; types: { id: string; code: string; name: string; credit: number }[]; items: { id: string; employee_no: string; name: string; balances: Record<string, Bal> }[] }

function AdjustModal({ emp, data, onClose, onDone }: { emp: BalData["items"][number]; data: BalData; onClose: () => void; onDone: () => void }) {
  const [typeId, setTypeId] = useState(data.types[0]?.id ?? "");
  const [days, setDays] = useState(""); const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const hist = useApi<{ items: { id: string; days: number; note: string; type_name: string; created_at: string }[] }>(`/hr/leave/adjustments?employeeId=${emp.id}&year=${data.year}`);
  const { can } = useAuth();
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api("/hr/leave/adjustments", { method: "POST", body: { employeeId: emp.id, leaveTypeId: typeId, year: data.year, days: Number(days), note } }); setDays(""); setNote(""); hist.reload(); onDone(); }
    catch (x) { setErr((x as ApiError).fields ? "Enter the days (not 0) and a short note" : (x as ApiError).message); } finally { setBusy(false); }
  }
  async function remove(id: string) { setErr(null); try { await api(`/hr/leave/adjustments/${id}`, { method: "DELETE" }); hist.reload(); onDone(); } catch (x) { setErr((x as ApiError).message); } }
  return (
    <Modal title={`Adjust credits: ${emp.name}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {err && <ErrorNote message={err} />}
        <p className="text-sm text-ink-soft">For {data.year}. Use a plus number to add days (carry-over, longer entitlement) and a minus number to remove them.</p>
        <Field label="Leave type"><Select value={typeId} onChange={(e) => setTypeId(e.target.value)}>{data.types.map((t) => <option key={t.id} value={t.id}>{t.name} (now {emp.balances[t.id].credit} days)</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-4"><Field label="Days (+ / −)"><Input inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} placeholder="e.g. 3 or -1" /></Field><Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Carry-over from 2025" /></Field></div>
        <div className="flex justify-end"><Button type="submit" loading={busy} disabled={!can("hr")}>Save adjustment</Button></div>
      </form>
      {hist.data && hist.data.items.length > 0 && (
        <div className="mt-5 border-t border-line pt-3"><div className="mb-2 text-sm font-bold">History</div>
          <ul className="divide-y divide-line text-sm">{hist.data.items.map((h) => <li key={h.id} className="flex items-center justify-between gap-3 py-2"><span><b>{h.days > 0 ? "+" : ""}{h.days}</b> {h.type_name} <span className="text-ink-soft">· {h.note}</span></span>{can("hr") && <Button variant="ghost" onClick={() => remove(h.id)}>Remove</Button>}</li>)}</ul></div>)}
    </Modal>
  );
}

function Balances() {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<BalData>(`/hr/leave/balances?year=${year}`);
  const [adj, setAdj] = useState<string | null>(null);
  const emp = data?.items.find((e) => e.id === adj);
  return (
    <>
      <Select className="mb-4 max-w-[8rem]" aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)}>{[-1, 0, 1].map((o) => { const y = String(new Date().getFullYear() + o); return <option key={y}>{y}</option>; })}</Select>
      {error && <ErrorNote message={error} />}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No active employees" /> : (
          <table className="w-full min-w-[640px] text-sm"><thead className="border-b border-line"><tr><th className="th">Employee</th>{data.types.map((t) => <th key={t.id} className="th text-right">{t.code}<div className="text-xs font-normal text-ink-soft">{t.credit} days</div></th>)}<th className="th"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((e) => <tr key={e.id}><td className="td font-bold">{e.name}<div className="text-xs font-normal text-ink-soft">{e.employee_no}</div></td>{data.types.map((t) => { const b = e.balances[t.id]; return <td key={t.id} className="td text-right tabular-nums">{b.left}<div className="text-xs text-ink-soft">{b.used} used{b.adjustment ? ` · ${b.adjustment > 0 ? "+" : ""}${b.adjustment} adj` : ""}</div></td>; })}
              <td className="td text-right">{can("hr") && <Button variant="ghost" onClick={() => setAdj(e.id)}>Adjust</Button>}</td></tr>)}</tbody></table>)}
      </div>
      <p className="mt-3 text-sm text-ink-soft">Credits reset each calendar year. Set the days per year under Leave types, and use Adjust for one employee (carry-over, a longer entitlement or a correction).</p>
      {emp && data && <AdjustModal emp={emp} data={data} onClose={() => setAdj(null)} onDone={reload} />}
    </>
  );
}

function Types({ types, reload }: { types: LType[]; reload: () => void }) {
  const { can } = useAuth();
  const [f, setF] = useState({ code: "", name: "", daysPerYear: "0", isPaid: true });
  const [err, setErr] = useState<string | null>(null);
  async function add(e: React.FormEvent) { e.preventDefault(); setErr(null); try { await api("/hr/leave/types", { method: "POST", body: { ...f, daysPerYear: Number(f.daysPerYear || 0) } }); setF({ code: "", name: "", daysPerYear: "0", isPaid: true }); reload(); } catch (x) { setErr((x as ApiError).fields ? "Enter a code and name" : (x as ApiError).message); } }
  async function patch(t: LType, o: Partial<{ name: string; daysPerYear: number; isPaid: boolean; isActive: boolean }>) {
    setErr(null); try { await api(`/hr/leave/types/${t.id}`, { method: "PATCH", body: { name: t.name, daysPerYear: t.days_per_year, isPaid: t.is_paid, isActive: t.is_active, ...o } }); reload(); } catch (x) { setErr((x as ApiError).message); }
  }
  return (
    <>
      {err && <div className="mb-3"><ErrorNote message={err} /></div>}
      <div className="panel mb-6 overflow-x-auto"><table className="w-full min-w-[620px] text-sm"><thead className="border-b border-line"><tr><th className="th">Code</th><th className="th">Name</th><th className="th">Days per year</th><th className="th">Paid</th><th className="th">Active</th></tr></thead>
        <tbody className="divide-y divide-line">{types.map((t) => <tr key={t.id}><td className="td font-bold">{t.code}</td><td className="td">{t.name}</td>
          <td className="px-2 py-1.5"><Input className="w-24" aria-label={`Days per year for ${t.name}`} disabled={!can("hr")} defaultValue={t.days_per_year} inputMode="decimal" onBlur={(e) => Number(e.target.value) !== t.days_per_year && patch(t, { daysPerYear: Number(e.target.value || 0) })} /></td>
          <td className="td"><input type="checkbox" aria-label={`${t.name} is paid`} disabled={!can("hr")} checked={t.is_paid} onChange={(e) => patch(t, { isPaid: e.target.checked })} /></td>
          <td className="td"><input type="checkbox" aria-label={`${t.name} is active`} disabled={!can("hr")} checked={t.is_active} onChange={(e) => patch(t, { isActive: e.target.checked })} /></td></tr>)}</tbody></table></div>
      {can("hr") && <form onSubmit={add} className="panel grid gap-4 p-5 sm:grid-cols-[8rem_1fr_9rem_auto_auto] sm:items-end" noValidate>
        <Field label="Code"><Input value={f.code} maxLength={10} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field><Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Days per year"><Input inputMode="decimal" value={f.daysPerYear} onChange={(e) => setF({ ...f, daysPerYear: e.target.value.replace(/[^\d.]/g, "") })} /></Field>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={f.isPaid} onChange={(e) => setF({ ...f, isPaid: e.target.checked })} />Paid</label><Button type="submit">Add type</Button></form>}
      <p className="mt-3 text-sm text-ink-soft">A type with 0 days has no yearly limit. Service incentive leave (5 days) is the legal minimum; vacation and sick leave are set by company policy.</p>
    </>
  );
}

interface Notice { id: string; notice_no: string; notice_date: string; kind: "ABSENT" | "LATE" | "HALF_DAY"; reason: string; status: "PENDING" | "ACKNOWLEDGED"; employee_name: string; employee_no: string; acknowledged_by_name: string | null }
const kindLabel = { ABSENT: "Absent", LATE: "Late", HALF_DAY: "Half day" } as const;

function Notices() {
  const { can } = useAuth();
  const { data, error, reload } = useApi<{ items: Notice[] }>("/hr/leave/notices");
  const [err, setErr] = useState<string | null>(null);
  async function ack(n: Notice) { setErr(null); try { await api(`/hr/leave/notices/${n.id}/acknowledge`, { method: "POST", body: {} }); reload(); } catch (x) { setErr((x as ApiError).message); } }
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Skeleton rows={4} />;
  return (
    <>
      {err && <ErrorNote message={err} />}
      <p className="mb-3 text-sm text-ink-soft">Employees send these from the employee app. Acknowledging only confirms HR has seen it. To excuse a day, record it on the attendance sheet or approve leave.</p>
      {data.items.length === 0 ? <Empty title="No notices yet" /> : (
        <div className="panel overflow-x-auto"><table className="w-full min-w-[680px] text-sm"><thead className="border-b border-line"><tr><th className="th">Notice</th><th className="th">Employee</th><th className="th">Date</th><th className="th">Type</th><th className="th">Reason</th><th className="th">Status</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody className="divide-y divide-line">{data.items.map((n) => (
            <tr key={n.id}><td className="td font-bold">{n.notice_no}</td><td className="td">{n.employee_name}<div className="text-xs text-ink-soft">{n.employee_no}</div></td><td className="td">{day(n.notice_date)}</td><td className="td">{kindLabel[n.kind]}</td><td className="td">{n.reason}</td>
              <td className="td"><Badge tone={n.status === "PENDING" ? "warn" : "good"}>{n.status === "PENDING" ? "New" : "Seen"}</Badge></td>
              <td className="td text-right">{n.status === "PENDING" && can("hr") && <Button variant="ghost" onClick={() => ack(n)}>Acknowledge</Button>}</td></tr>))}</tbody></table></div>)}
    </>
  );
}

export default function LeavePage() {
  const [tab, setTab] = useState<"requests" | "balances" | "notices" | "types">("requests");
  const types = useApi<{ items: LType[] }>("/hr/leave/types");
  return (
    <>
      <PageHeader title="Leave" subtitle="Requests, approvals and yearly balances. Approved leave fills the attendance sheet and counts in payroll." />
      <div role="tablist" className="mb-5 flex gap-1 border-b border-line">
        {([["requests", "Requests"], ["balances", "Balances"], ["notices", "Notices of absence"], ["types", "Leave types"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-bold ${tab === k ? "border-teal text-teal-700" : "border-transparent text-ink-soft hover:text-ink"}`}>{l}</button>)}
      </div>
      {tab === "requests" && <Requests types={types.data?.items ?? []} />}
      {tab === "balances" && <Balances />}
      {tab === "notices" && <Notices />}
      {tab === "types" && <Types types={types.data?.items ?? []} reload={types.reload} />}
    </>
  );
}
