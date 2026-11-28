"use client";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Badge, Button, Empty, ErrorNote, Field, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";

export default function HolidaysPage() {
  const { can } = useAuth(); const confirm = useConfirm();
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const { data, loading, error, reload } = useApi<{ items: { id: string; holiday_date: string; name: string; kind: "REGULAR" | "SPECIAL" }[] }>(`/hr/holidays?year=${year}`);
  const [f, setF] = useState({ holidayDate: "", name: "", kind: "REGULAR" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api("/hr/holidays", { method: "POST", body: f }); setF({ ...f, holidayDate: "", name: "" }); reload(); } catch (x) { setErr((x as ApiError).fields ? "Enter the date and a name" : (x as ApiError).message); }
    setBusy(false);
  }
  async function del(id: string, name: string) {
    if (!(await confirm({ title: `Remove ${name}?`, message: "Payroll runs not yet finalized will treat that day as an ordinary day when recomputed.", confirmLabel: "Remove" }))) return;
    try { await api(`/hr/holidays/${id}`, { method: "DELETE" }); reload(); } catch (x) { setErr((x as ApiError).message); }
  }
  return (
    <>
      <PageHeader title="Holidays" subtitle="Regular holidays pay 200% if worked and 100% if not. Special non-working days pay 130% if worked. Enter each year's holidays from the proclamations." />
      {(err || error) && <div className="mb-4"><ErrorNote message={(err || error)!} /></div>}
      {can("hr") && <form onSubmit={add} className="panel mb-6 grid gap-4 p-5 sm:grid-cols-[10rem_1fr_12rem_auto] sm:items-end" noValidate>
        <Field label="Date"><Input type="date" value={f.holidayDate} onChange={(e) => setF({ ...f, holidayDate: e.target.value })} /></Field>
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Bonifacio Day" /></Field>
        <Field label="Type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="REGULAR">Regular holiday</option><option value="SPECIAL">Special non-working day</option></Select></Field>
        <Button type="submit" loading={busy}>Add holiday</Button>
      </form>}
      <Select className="mb-4 max-w-[8rem]" aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)}>{[-1, 0, 1].map((o) => { const y = String(new Date().getFullYear() + o); return <option key={y}>{y}</option>; })}</Select>
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title={`No holidays entered for ${year}`} /> : (
          <table className="w-full text-sm"><thead className="border-b border-line"><tr><th className="th">Date</th><th className="th">Holiday</th><th className="th">Type</th><th className="th"><span className="sr-only">Remove</span></th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((h) => <tr key={h.id}><td className="td">{day(h.holiday_date)}</td><td className="td font-bold">{h.name}</td><td className="td"><Badge tone={h.kind === "REGULAR" ? "info" : "neutral"}>{h.kind === "REGULAR" ? "Regular" : "Special"}</Badge></td>
              <td className="td text-right">{can("hr") && <button aria-label={`Remove ${h.name}`} onClick={() => del(h.id, h.name)} className="rounded p-1 text-ink-soft hover:bg-paper hover:text-red-600"><Trash2 className="h-4 w-4" /></button>}</td></tr>)}</tbody></table>)}
      </div>
    </>
  );
}
