"use client";
/* eslint-disable @next/next/no-img-element -- photos come from an authenticated API route, so next/image cannot fetch them */
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";

interface Log { id: string; kind: "IN" | "OUT"; time: string; work_date: string; applied: boolean; note: string | null; photo: string | null; employee_id: string; employee_no: string; name: string; device_name: string | null; manual: boolean; tag: { kind: "LATE" | "UNDERTIME" | "OVERTIME"; minutes: number } | null; local_at: string }
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

function LogForm({ log, people, defaultDate, onClose, onDone }: { log: Log | null; people: { id: string; full_name: string }[]; defaultDate: string; onClose: () => void; onDone: (msg: string | null) => void }) {
  const [f, setF] = useState({ employeeId: log?.employee_id ?? "", kind: log?.kind ?? "IN", at: log?.local_at ?? `${defaultDate}T08:00`, note: "" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const r = log ? await api<{ note: string | null }>(`/hr/time-logs/${log.id}`, { method: "PUT", body: { kind: f.kind, at: f.at, note: f.note || undefined } })
        : await api<{ note: string | null }>("/hr/time-logs", { method: "POST", body: { employeeId: f.employeeId, kind: f.kind, at: f.at, note: f.note } });
      onDone(r.note); onClose();
    } catch (x) { const a = x as ApiError; setErr(a.fields ? Object.values(a.fields)[0] : a.message); setBusy(false); }
  }
  return (
    <Modal title={log ? `Edit punch: ${log.name}` : "Add a missed punch"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {err && <ErrorNote message={err} />}
        {!log && <Field label="Employee"><Select value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}><option value="">Choose</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select></Field>}
        <div className="grid grid-cols-2 gap-4">
          <Field label="Punch"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as "IN" | "OUT" })}><option value="IN">Time in</option><option value="OUT">Time out</option></Select></Field>
          <Field label="Date and time"><Input type="datetime-local" value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} /></Field>
        </div>
        <Field label={log ? "Reason (optional)" : "Reason"} hint="Kept on the log and in the audit trail"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. Forgot to tap, phone was off" /></Field>
        <p className="text-xs text-ink-soft">The day's attendance is rebuilt from the first time in and the last time out. Days already paid in a finalized payroll can't be changed.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>{log ? "Save" : "Add punch"}</Button></div>
      </form>
    </Modal>
  );
}

export default function TimeLogsPage() {
  const { can } = useAuth(); const confirm = useConfirm();
  const [form, setForm] = useState<Log | "new" | null>(null); const [note, setNote] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  const [from, setFrom] = useState(today()); const [to, setTo] = useState(today()); const [emp, setEmp] = useState("");
  const people = useApi<{ items: { id: string; full_name: string }[] }>("/hr/employees?status=ACTIVE");
  const { data, loading, error, reload } = useApi<{ items: Log[]; clockedIn: { employee_id: string; name: string; since: string }[] }>(`/hr/time-logs?from=${from}&to=${to}${emp ? `&employeeId=${emp}` : ""}`);
  const [big, setBig] = useState<Log | null>(null);
  return (
    <>
      <PageHeader title="Time logs" subtitle="Every punch from the time clock phones, with the photo taken at the moment. The clock times go into Attendance automatically."
        actions={can("hr") ? <Button onClick={() => setForm("new")}><Plus className="h-4 w-4" />Add punch</Button> : undefined} />
      {note && <div className="mb-4 rounded-md border border-line bg-paper p-3 text-sm">{note}</div>}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="block"><span className="mb-1 block text-sm font-bold">From</span><Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="block"><span className="mb-1 block text-sm font-bold">To</span><Input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <label className="block"><span className="mb-1 block text-sm font-bold">Employee</span><Select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">Everyone</option>{people.data?.items.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select></label>
      </div>
      {(error || err) && <div className="mb-4"><ErrorNote message={(error || err)!} /></div>}
      {!!data?.clockedIn.length && <section className="panel mb-5 p-4"><h2 className="mb-2 font-bold">Clocked in now ({data.clockedIn.length})</h2><div className="flex flex-wrap gap-2">{data.clockedIn.map((c) => <Badge key={c.employee_id} tone="good">{c.name} since {c.since}</Badge>)}</div></section>}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No punches in this range" /> : (
          <table className="w-full min-w-[700px] text-sm"><thead className="border-b border-line"><tr><th className="th">Photo</th><th className="th">Employee</th><th className="th">Date</th><th className="th">Punch</th><th className="th">Time</th><th className="th">Phone</th><th className="th">Attendance</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((l) => (
              <tr key={l.id}>
                <td className="px-3 py-2">{l.photo ? <button onClick={() => setBig(l)} aria-label={`Open photo of ${l.name}`}><img src={l.photo} alt="" width={48} height={48} className="h-12 w-12 rounded-lg border border-line object-cover" loading="lazy" /></button> : <span className="text-ink-faint">—</span>}</td>
                <td className="td font-bold">{l.name}<div className="text-xs font-normal text-ink-soft">{l.employee_no}</div></td>
                <td className="td">{day(l.work_date)}</td><td className="td"><Badge tone={l.kind === "IN" ? "good" : "info"}>{l.kind === "IN" ? "Time in" : "Time out"}</Badge>{l.tag && <> <Badge tone={l.tag.kind === "OVERTIME" ? "info" : "warn"}>{l.tag.kind === "LATE" ? "Late" : l.tag.kind === "UNDERTIME" ? "Undertime" : "Overtime"} {l.tag.minutes >= 60 ? `${Math.floor(l.tag.minutes / 60)}h ${l.tag.minutes % 60}m` : `${l.tag.minutes}m`}</Badge></>}</td>
                <td className="td tabular-nums">{l.time}</td><td className="td text-ink-soft">{l.device_name ?? "—"}</td>
                <td className="td">{l.manual && <Badge tone="neutral">Manual</Badge>} {l.applied ? <span className="text-ink-soft">{l.manual ? l.note : "Updated"}</span> : <span className="text-van">Not updated: {l.note}</span>}</td>
                <td className="td text-right whitespace-nowrap">{can("hr") && <>
                  <Button variant="ghost" aria-label={`Edit punch of ${l.name}`} onClick={() => setForm(l)}><Pencil className="h-4 w-4" /></Button>
                  <Button variant="ghost" aria-label={`Delete punch of ${l.name}`} onClick={async () => { if (!(await confirm({ title: "Delete this punch?", message: `${l.name}, ${l.kind === "IN" ? "time in" : "time out"} ${l.time}. Attendance for the day is rebuilt from the remaining punches.`, confirmLabel: "Delete" }))) return; setErr(null); setNote(null); try { const r = await api<{ note: string | null }>(`/hr/time-logs/${l.id}`, { method: "DELETE" }); setNote(r.note); reload(); } catch (x) { setErr((x as ApiError).message); } }}><Trash2 className="h-4 w-4" /></Button></>}</td></tr>))}</tbody></table>)}
      </div>
      {form && <LogForm log={form === "new" ? null : form} people={people.data?.items ?? []} defaultDate={from} onClose={() => setForm(null)} onDone={(m) => { setNote(m); reload(); }} />}
      {big?.photo && <Modal title={`${big.name}: ${big.kind === "IN" ? "time in" : "time out"} ${big.time}`} onClose={() => setBig(null)}><img src={big.photo} alt={`Photo of ${big.name}`} className="mx-auto max-h-[70vh] rounded-lg" /></Modal>}
    </>
  );
}
