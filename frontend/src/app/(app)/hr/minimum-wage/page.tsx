"use client";
import { useState } from "react";
import { Button, ErrorNote, Field, Input, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { peso } from "@/lib/units";

export default function MinimumWagePage() {
  const { data, loading, error, reload } = useApi<{ daily: number | null; minimumWageEmployees: number }>("/hr/minimum-wage");
  const [daily, setDaily] = useState<string | null>(null);
  const [apply, setApply] = useState(true);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  if (loading && !data) return <Skeleton />;
  const value = daily ?? (data?.daily ? String(data.daily) : "");
  async function save() {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const r = await api<{ daily: number; updated: number }>("/hr/minimum-wage", { method: "PUT", body: { daily: Number(value), applyToEmployees: apply } });
      setMsg(apply ? `Saved. ${r.updated} minimum-wage employee(s) moved to ${peso(r.daily)} a day.` : "Saved."); setDaily(null); reload();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  return (
    <>
      <PageHeader title="Minimum wage" subtitle="The company's daily minimum wage. On an employee's Compensation tab, pick Daily rate and tap Use minimum wage. When the wage order changes, update it here and move everyone on it at once." />
      {(err || error) && <div className="mb-4"><ErrorNote message={(err || error)!} /></div>}
      <div className="panel max-w-xl space-y-4 p-5">
        <Field label="Minimum daily wage (₱)" hint={data?.daily ? `Currently ${peso(data.daily)} a day` : "Not set yet"}><Input inputMode="decimal" value={value} onChange={(e) => setDaily(e.target.value.replace(/[^\d.]/g, ""))} /></Field>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={apply} onChange={(e) => setApply(e.target.checked)} />
          <span>Also change the daily rate of the {data?.minimumWageEmployees ?? 0} active employee(s) who are daily-paid and marked as minimum wage earners. The change is recorded in their pay history.</span></label>
        {msg && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
        <Button loading={busy} disabled={!Number(value)} onClick={save}>Save</Button>
      </div>
    </>
  );
}
