"use client";
import { Printer } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Badge, Button, ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCompany } from "@/lib/company";
import { printSheet } from "@/lib/print";
import { dt, nf, peso } from "@/lib/units";
import { Count, scopeText } from "@/lib/counts";

interface Line { id: string; sku: string; name: string; theoretical_pcs: number; counted_pcs: number | null; cost_per_pcs: number }
const tone = { IN_PROGRESS: "warn", DONE: "good", CANCELLED: "bad" } as const;

export default function CountDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const company = useCompany();
  const confirm = useConfirm();
  const { data, loading, error, reload } = useApi<{ count: Count; lines: Line[] }>(`/counts/${id}`);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (data) setVals(Object.fromEntries(data.lines.map((l) => [l.id, l.counted_pcs == null ? "" : String(l.counted_pcs)]))); }, [data]);
  if (loading && !data) return <Skeleton />;
  if (!data) return <ErrorNote message={error ?? "Count not found"} />;
  const { count, lines } = data;
  const open = count.status === "IN_PROGRESS";
  const diff = (l: Line) => vals[l.id] === "" || vals[l.id] == null ? null : Number(vals[l.id]) - l.theoretical_pcs;
  const net = lines.reduce((s, l) => s + (diff(l) ?? 0) * l.cost_per_pcs, 0);

  async function save() {
    await api(`/counts/${id}/lines`, { method: "PUT", body: { lines: lines.map((l) => ({ lineId: l.id, countedPcs: vals[l.id] === "" ? null : Number(vals[l.id]) })) } });
  }
  async function run(fn: () => Promise<void>) { setBusy(true); setErr(null); setNote(null); try { await fn(); } catch (e) { setErr((e as ApiError).message); } setBusy(false); }
  const doSave = () => run(async () => { await save(); setNote("Saved"); reload(); });
  const doValidate = () => run(async () => {
    const counted = lines.filter((l) => vals[l.id] !== "").length;
    if (!(await confirm({ title: `Validate ${count.count_no}?`, message: `${counted} of ${lines.length} products counted. The differences are posted to stock and the journal. Uncounted products stay as they are. This cannot be undone.`, confirmLabel: "Validate" }))) return;
    await save();
    const r = await api<{ adjusted: number; gains: number; losses: number }>(`/counts/${id}/validate`, { method: "POST", body: {} });
    setNote(`Validated: ${r.gains} gains, ${r.losses} losses posted.`); reload();
  });
  const doCancel = () => run(async () => {
    if (!(await confirm({ title: `Cancel ${count.count_no}?`, message: "Nothing is posted. The count is closed.", confirmLabel: "Cancel count" }))) return;
    await api(`/counts/${id}/cancel`, { method: "POST", body: {} }); reload();
  });
  const doPrint = () => printSheet({
    company, title: `Inventory count sheet ${count.count_no}`, subtitle: scopeText(count),
    meta: [["Location", count.location_name], ["Count as of", count.cutoff_date]],
    head: ["SKU", "Product", "On hand (system)", "Counted"], rows: lines.map((l) => [l.sku, l.name, nf.format(l.theoretical_pcs), ""]), numeric: [2], footer: "Write the counted PCS in the last column.",
  });

  return (
    <>
      <PageHeader title={count.count_no} subtitle={`${count.location_name} · ${scopeText(count)} · as of ${count.cutoff_date} · ${dt(count.created_at)}`}
        actions={<div className="flex flex-wrap items-center gap-2"><Badge tone={tone[count.status]}>{count.status === "IN_PROGRESS" ? "In progress" : count.status[0] + count.status.slice(1).toLowerCase()}</Badge>
          <Button variant="ghost" onClick={doPrint}><Printer className="h-4 w-4" />Print count sheet</Button>
          {open && can("warehouse") && <Button variant="ghost" onClick={doSave} loading={busy}>Save</Button>}
          {open && can("warehouse", "management") && <Button onClick={doValidate} loading={busy}>Validate</Button>}
          {open && can("warehouse") && <Button variant="ghost" onClick={doCancel}>Cancel</Button>}</div>} />
      {(err || error) && <div className="mb-4"><ErrorNote message={(err || error)!} /></div>}
      {note && <div className="mb-4 rounded-md bg-teal-50 px-4 py-2 text-sm font-bold text-teal-800" role="status">{note}</div>}
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead className="border-b border-line"><tr><th className="th">Product</th><th className="th text-right">Theoretical (PCS)</th><th className="th text-right">Counted (PCS)</th><th className="th text-right">Difference</th></tr></thead>
          <tbody className="divide-y divide-line">
            {lines.map((l) => { const d = open ? diff(l) : l.counted_pcs == null ? null : l.counted_pcs - l.theoretical_pcs; return (
              <tr key={l.id}>
                <td className="td text-sm font-bold">{l.name}<div className="text-xs font-normal text-ink-soft">{l.sku}</div></td>
                <td className="td text-right tabular-nums">{nf.format(l.theoretical_pcs)}</td>
                <td className="td text-right">{open && can("warehouse")
                  ? <input aria-label={`Counted PCS for ${l.name}`} inputMode="numeric" className="w-28 rounded-md border border-line px-2 py-1 text-right tabular-nums" value={vals[l.id] ?? ""} onChange={(e) => setVals({ ...vals, [l.id]: e.target.value.replace(/\D/g, "") })} />
                  : <span className="tabular-nums">{l.counted_pcs == null ? "—" : nf.format(l.counted_pcs)}</span>}</td>
                <td className={`td text-right font-bold tabular-nums ${d == null || d === 0 ? "text-ink-soft" : d > 0 ? "text-teal-700" : "text-van"}`}>{d == null ? "—" : d > 0 ? `+${nf.format(d)}` : nf.format(d)}</td>
              </tr>); })}
          </tbody>
        </table>
      </div>
      {open && <p className="mt-3 text-sm text-ink-soft">Net value of the differences so far: <b className="tabular-nums">{peso(net)}</b> at standard cost.</p>}
    </>
  );
}
