"use client";
import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { Badge, Button, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCompany } from "@/lib/company";
import { day } from "@/lib/dates";
import { printSheet } from "@/lib/print";

interface Row { employee_id: string; employee_no: string; name: string; department_name: string | null; shift_start: string; shift_end: string; rest: boolean; leave_request_id: string | null;
  status: string | null; time_in: string | null; time_out: string | null; late_minutes: number | null; undertime_minutes: number | null; worked_hours: number | null; ot_hours: number | null; remarks: string | null;
  log_in: string | null; log_out: string | null; suggest_late: number; suggest_under: number; suggest_over_minutes: number }
interface Edit { status: string; timeIn: string; timeOut: string; late: string; under: string; otHours: string; remarks: string }
const STATUS = { PRESENT: "Present", ABSENT: "Absent", LEAVE_PAID: "Paid leave", LEAVE_UNPAID: "Unpaid leave" } as const;
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

function TagBtn({ tone, children, onClick, disabled }: { tone: "warn" | "info"; children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button type="button" disabled={disabled} onClick={onClick} title="Use this" className={`rounded-full px-2 py-0.5 font-bold disabled:opacity-50 ${tone === "warn" ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"}`}>{children}</button>;
}

function DailySheet() {
  const { can } = useAuth();
  const [date, setDate] = useState(today());
  const { data, loading, error, reload } = useApi<{ date: string; holiday: { name: string; kind: string } | null; items: Row[] }>(`/hr/attendance/day?date=${date}`);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (data) setEdits(Object.fromEntries(data.items.map((r) => [r.employee_id, { status: r.status ?? (r.log_in && !r.leave_request_id ? "PRESENT" : ""), timeIn: r.time_in ?? r.log_in ?? "", timeOut: r.time_out ?? r.log_out ?? "",
    late: r.late_minutes ? String(r.late_minutes) : "", under: r.undertime_minutes ? String(r.undertime_minutes) : "", otHours: r.ot_hours ? String(r.ot_hours) : "", remarks: r.remarks ?? "" }]))); setMsg(null); }, [data]);
  const set = (id: string, k: keyof Edit, v: string) => { setMsg(null); setEdits({ ...edits, [id]: { ...edits[id], [k]: v } }); };
  const canEdit = can("hr");
  const markAll = () => setEdits(Object.fromEntries(Object.entries(edits).map(([id, e]) => [id, data?.items.find((r) => r.employee_id === id)?.leave_request_id ? e : { ...e, status: e.status || "PRESENT" }])));
  async function save() {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const items = (data?.items ?? []).filter((r) => !r.leave_request_id).map((r) => { const e = edits[r.employee_id]; return { employeeId: r.employee_id, status: e.status, timeIn: e.timeIn, timeOut: e.timeOut, lateMinutes: Number(e.late || 0), undertimeMinutes: Number(e.under || 0), otHours: Number(e.otHours || 0), remarks: e.remarks }; });
      const r = await api<{ saved: number; skipped: string[] }>("/hr/attendance/day", { method: "PUT", body: { date, items } });
      setMsg(`Saved ${r.saved} record${r.saved === 1 ? "" : "s"}.${r.skipped.length ? ` Skipped: ${r.skipped.join("; ")}` : ""}`); reload();
    } catch (e) { setErr((e as ApiError).message); }
    setBusy(false);
  }
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="block"><span className="mb-1 block text-sm font-bold">Date</span><Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></label>
        {canEdit && <Button variant="ghost" onClick={markAll}>Mark everyone present</Button>}
        {canEdit && <Button onClick={save} loading={busy}>Save attendance</Button>}
        {data?.holiday && <Badge tone="info">{data.holiday.kind === "REGULAR" ? "Regular holiday" : "Special day"}: {data.holiday.name}</Badge>}
      </div>
      {(err || error) && <div className="mb-3"><ErrorNote message={(err || error)!} /></div>}
      {msg && <div role="status" className="mb-3 rounded-md bg-teal-50 px-4 py-2 text-sm font-bold text-teal-800">{msg}</div>}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : (
          <table className="w-full min-w-[900px] text-sm">
            <thead className="border-b border-line"><tr><th className="th">Employee</th><th className="th">Status</th><th className="th">Time in</th><th className="th">Time out</th><th className="th">Late (min)</th><th className="th">Undertime (min)</th><th className="th">OT hrs</th><th className="th">Time log tag</th><th className="th">Remarks</th></tr></thead>
            <tbody className="divide-y divide-line">
              {!data?.items.length && <tr><td className="td text-ink-soft" colSpan={8}>No employees were employed on this date.</td></tr>}
              {data?.items.map((r) => { const e = edits[r.employee_id]; if (!e) return null; const locked = !canEdit || !!r.leave_request_id; return (
                <tr key={r.employee_id} className={r.rest ? "bg-paper/60" : ""}>
                  <td className="td font-bold">{r.name}<div className="text-xs font-normal text-ink-soft">{r.employee_no} · {r.shift_start}–{r.shift_end}{r.rest ? " · rest day" : ""}</div></td>
                  <td className="px-2 py-1.5"><Select aria-label={`Status for ${r.name}`} disabled={locked} value={e.status} onChange={(x) => set(r.employee_id, "status", x.target.value)}><option value="">{r.rest ? "Rest day" : "Not recorded"}</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></td>
                  <td className="px-2 py-1.5"><Input type="time" aria-label={`Time in for ${r.name}`} disabled={locked || e.status !== "PRESENT"} value={e.timeIn} onChange={(x) => set(r.employee_id, "timeIn", x.target.value)} /></td>
                  <td className="px-2 py-1.5"><Input type="time" aria-label={`Time out for ${r.name}`} disabled={locked || e.status !== "PRESENT"} value={e.timeOut} onChange={(x) => set(r.employee_id, "timeOut", x.target.value)} /></td>
                  <td className="px-2 py-1.5"><Input inputMode="numeric" className="w-20" aria-label={`Late minutes for ${r.name}`} disabled={locked || e.status !== "PRESENT"} value={e.late} onChange={(x) => set(r.employee_id, "late", x.target.value.replace(/\D/g, ""))} /></td>
                  <td className="px-2 py-1.5"><Input inputMode="numeric" className="w-20" aria-label={`Undertime minutes for ${r.name}`} disabled={locked || e.status !== "PRESENT"} value={e.under} onChange={(x) => set(r.employee_id, "under", x.target.value.replace(/\D/g, ""))} /></td>
                  <td className="px-2 py-1.5"><Input inputMode="decimal" className="w-20" aria-label={`Overtime hours for ${r.name}`} disabled={locked || e.status !== "PRESENT"} value={e.otHours} onChange={(x) => set(r.employee_id, "otHours", x.target.value.replace(/[^\d.]/g, ""))} /></td>
                  <td className="td text-xs">{!r.log_in ? <span className="text-ink-faint">No time logs</span> : <div className="flex flex-wrap gap-1">
                    {r.suggest_late > 0 && <TagBtn tone="warn" disabled={locked || e.status !== "PRESENT"} onClick={() => set(r.employee_id, "late", String(r.suggest_late))}>Late {r.suggest_late}m</TagBtn>}
                    {r.suggest_under > 0 && <TagBtn tone="warn" disabled={locked || e.status !== "PRESENT"} onClick={() => set(r.employee_id, "under", String(r.suggest_under))}>Under {r.suggest_under}m</TagBtn>}
                    {r.suggest_over_minutes > 0 && <TagBtn tone="info" disabled={locked || e.status !== "PRESENT"} onClick={() => set(r.employee_id, "otHours", String(Math.round((r.suggest_over_minutes / 60) * 100) / 100))}>Overtime {Math.floor(r.suggest_over_minutes / 60)}h {r.suggest_over_minutes % 60}m</TagBtn>}
                    {!r.suggest_late && !r.suggest_under && !r.suggest_over_minutes && <span className="text-ink-soft">On time</span>}</div>}</td>
                  <td className="px-2 py-1.5"><Input aria-label={`Remarks for ${r.name}`} disabled={locked} value={e.remarks} onChange={(x) => set(r.employee_id, "remarks", x.target.value)} />{r.leave_request_id && <div className="text-xs text-ink-soft">Set by approved leave</div>}</td>
                </tr>); })}
            </tbody>
          </table>)}
      </div>
      <p className="mt-3 text-sm text-ink-soft">Time in and out are filled from the time logs. A present day always counts as a full day (8 hours), however long the person was in. Late, undertime and overtime are typed in by you: tap a tag to copy what the time logs suggest. Monthly-paid staff are taken as present on working days unless marked absent; daily and hourly staff are paid only for days marked present. Overtime hours are the approved hours only.</p>
    </>
  );
}

/** Add, change or clear one employee's record for one day. Saving an empty status removes the record. */
function DayEditor({ employeeId, name, d, onClose, onDone }: { employeeId: string; name: string; d: any; onClose: () => void; onDone: (msg: string) => void }) {
  const [f, setF] = useState({ status: d.status ?? "PRESENT", timeIn: d.time_in ?? "", timeOut: d.time_out ?? "", late: d.late_minutes ? String(d.late_minutes) : "", under: d.undertime_minutes ? String(d.undertime_minutes) : "", otHours: d.ot_hours ? String(d.ot_hours) : "", remarks: d.remarks ?? "" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save(clear: boolean) {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ saved: number; skipped: string[] }>("/hr/attendance/day", { method: "PUT", body: { date: d.date, items: [{ employeeId, status: clear ? "" : f.status, timeIn: f.timeIn, timeOut: f.timeOut, lateMinutes: f.late || 0, undertimeMinutes: f.under || 0, otHours: f.otHours || 0, remarks: f.remarks }] } });
      if (r.skipped.length) { setErr(r.skipped.join("; ")); setBusy(false); return; }
      onDone(clear ? "Record cleared." : "Saved."); onClose();
    } catch (x) { setErr((x as ApiError).message); setBusy(false); }
  }
  const present = f.status === "PRESENT";
  return (
    <Modal title={`${name}: ${day(d.date)}`} onClose={onClose}>
      <div className="space-y-4">
        {err && <ErrorNote message={err} />}
        <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Time in"><Input type="time" disabled={!present} value={f.timeIn} onChange={(e) => setF({ ...f, timeIn: e.target.value })} /></Field>
          <Field label="Time out"><Input type="time" disabled={!present} value={f.timeOut} onChange={(e) => setF({ ...f, timeOut: e.target.value })} /></Field>
          <Field label="Late (min)"><Input inputMode="numeric" disabled={!present} value={f.late} onChange={(e) => setF({ ...f, late: e.target.value.replace(/\D/g, "") })} /></Field>
          <Field label="Undertime (min)"><Input inputMode="numeric" disabled={!present} value={f.under} onChange={(e) => setF({ ...f, under: e.target.value.replace(/\D/g, "") })} /></Field>
          <Field label="OT hours"><Input inputMode="decimal" disabled={!present} value={f.otHours} onChange={(e) => setF({ ...f, otHours: e.target.value })} /></Field>
        </div>
        <Field label="Remarks"><Input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
        <p className="text-xs text-ink-soft">A present day counts as a full day. Type late, undertime and overtime yourself. Days already paid in a finalized payroll, and days set by an approved leave, can't be changed here.</p>
        <div className="flex justify-between gap-2"><div>{d.status && <Button variant="ghost" onClick={() => save(true)} loading={busy}>Clear record</Button>}</div><div className="flex gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => save(false)} loading={busy}>Save</Button></div></div>
      </div>
    </Modal>
  );
}

function Dtr() {
  const { can } = useAuth(); const [editDay, setEditDay] = useState<any | null>(null); const [saved, setSaved] = useState<string | null>(null);
  const company = useCompany();
  const people = useApi<{ items: { id: string; full_name: string }[] }>("/hr/employees?status=ACTIVE");
  const month = today().slice(0, 7);
  const [emp, setEmp] = useState(""); const [m, setM] = useState(month);
  const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
  const { data, loading, error, reload } = useApi<{ employee: { name: string; employee_no: string }; days: any[]; totals: { present: number; absent: number; leave: number; lateMinutes: number; otHours: number } }>(emp ? `/hr/attendance/employee/${emp}?from=${m}-01&to=${m}-${String(last).padStart(2, "0")}` : null);
  const tag = (d: any) => d.status ? STATUS[d.status as keyof typeof STATUS] : d.holiday ? `${d.holiday === "REGULAR" ? "Regular holiday" : "Special day"}: ${d.holiday_name}` : d.rest ? "Rest day" : "";
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="block"><span className="mb-1 block text-sm font-bold">Employee</span><Select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">Choose an employee</option>{people.data?.items.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select></label>
        <label className="block"><span className="mb-1 block text-sm font-bold">Month</span><Input type="month" value={m} onChange={(e) => e.target.value && setM(e.target.value)} /></label>
        {data && <Button variant="ghost" onClick={() => printSheet({ company, title: `Daily time record: ${data.employee.name}`, subtitle: m, meta: [["Employee no.", data.employee.employee_no], ["Present / absent / leave", `${data.totals.present} / ${data.totals.absent} / ${data.totals.leave}`], ["Late + undertime", `${data.totals.lateMinutes} min`], ["Overtime", `${data.totals.otHours} hrs`]],
          head: ["Date", "Status", "In", "Out", "Late/under (min)", "OT (hrs)"], rows: data.days.map((d) => [day(d.date), tag(d), d.time_in ?? "", d.time_out ?? "", d.status === "PRESENT" ? String((d.late_minutes ?? 0) + (d.undertime_minutes ?? 0)) : "", d.ot_hours ? String(d.ot_hours) : ""]), numeric: [4, 5] })}>Print DTR</Button>}
      </div>
      {saved && <div role="status" className="mb-3 rounded-md bg-teal-50 px-4 py-2 text-sm font-bold text-teal-800">{saved}</div>}
      {error && <ErrorNote message={error} />}
      {editDay && data && <DayEditor employeeId={emp} name={data.employee.name} d={editDay} onClose={() => setEditDay(null)} onDone={(m) => { setSaved(m); reload(); }} />}
      {emp && loading && !data && <Skeleton />}
      {data && <div className="panel overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="border-b border-line"><tr><th className="th">Date</th><th className="th">Status</th><th className="th">In</th><th className="th">Out</th><th className="th text-right">Late/under</th><th className="th text-right">OT hrs</th><th className="th"><span className="sr-only">Edit</span></th></tr></thead>
          <tbody className="divide-y divide-line">{data.days.map((d) => (
            <tr key={d.date} className={d.rest || d.holiday ? "bg-paper/60" : ""}><td className="td">{day(d.date)}</td><td className="td">{tag(d) || <span className="text-ink-faint">—</span>}</td><td className="td">{d.time_in ?? ""}</td><td className="td">{d.time_out ?? ""}</td>
              <td className="td text-right tabular-nums">{d.status === "PRESENT" ? (d.late_minutes ?? 0) + (d.undertime_minutes ?? 0) : ""}</td><td className="td text-right tabular-nums">{d.ot_hours || ""}</td>
              <td className="td text-right">{can("hr") && <Button variant="ghost" aria-label={`Edit ${day(d.date)}`} onClick={() => setEditDay(d)}><Pencil className="h-4 w-4" /></Button>}</td></tr>))}</tbody>
        </table>
        <p className="border-t border-line px-4 py-3 text-sm text-ink-soft">Present {data.totals.present} · Absent {data.totals.absent} · Leave {data.totals.leave} · Late/under {data.totals.lateMinutes} min · OT {data.totals.otHours} hrs</p>
      </div>}
    </>
  );
}

export default function AttendancePage() {
  const [tab, setTab] = useState<"day" | "dtr">("day");
  return (
    <>
      <PageHeader title="Attendance" subtitle="Record who came in each day, then use it for leave and payroll." />
      <div role="tablist" className="mb-5 flex gap-1 border-b border-line">
        {([["day", "Daily sheet"], ["dtr", "Employee DTR"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-bold ${tab === k ? "border-teal text-teal-700" : "border-transparent text-ink-soft hover:text-ink"}`}>{l}</button>)}
      </div>
      {tab === "day" ? <DailySheet /> : <Dtr />}
    </>
  );
}
