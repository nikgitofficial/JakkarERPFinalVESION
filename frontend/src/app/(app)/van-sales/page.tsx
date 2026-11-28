"use client";
import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { day } from "@/lib/dates";
import { Unit, nf, peso } from "@/lib/units";

interface Load { id: string; load_no: string; status: "LOADED" | "REMITTED" | "CANCELLED"; load_date: string; salesman_name: string; van_name: string; warehouse_name: string; loaded_pcs: number; remit_no: string | null; expected_cash: number | null; cash_received: number | null; variance: number | null }
interface Salesman { id: string; name: string; van_name: string | null; warehouse_id: string | null; open_load: string | null }
interface Stock { product_id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; on_hand_pcs: number }
const tone = { LOADED: "warn", REMITTED: "good", CANCELLED: "neutral" } as const;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());

function NewLoad({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const salesmen = useApi<{ items: Salesman[] }>("/van/salesmen");
  const warehouses = useApi<{ items: { id: string; name: string }[] }>("/van/warehouses");
  const [salesmanId, setSalesmanId] = useState(""); const [warehouseId, setWarehouseId] = useState(""); const [loadDate, setLoadDate] = useState(today()); const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<{ productId: string; unit: Unit; qty: string }[]>([{ productId: "", unit: "BOX", qty: "" }]);
  const stock = useApi<{ items: Stock[] }>(warehouseId ? `/van/stock?warehouseId=${warehouseId}` : null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const pickSalesman = (id: string) => { setSalesmanId(id); const s = salesmen.data?.items.find((x) => x.id === id); if (s?.warehouse_id && !warehouseId) setWarehouseId(s.warehouse_id); };
  const set = (i: number, p: Partial<(typeof lines)[number]>) => setLines(lines.map((l, k) => (k === i ? { ...l, ...p } : l)));
  async function save() {
    setBusy(true); setError(null);
    try {
      const out = await api<{ id: string }>("/van/loads", { method: "POST", body: { salesmanId, warehouseId, loadDate, notes: notes || null, lines: lines.filter((l) => l.productId && l.qty).map((l) => ({ productId: l.productId, unit: l.unit, qty: Number(l.qty) })) } });
      onDone(out.id);
    } catch (e) { setError(e instanceof ApiError ? e.message : "Could not create the picklist"); setBusy(false); }
  }
  return (
    <Modal title="New van picklist" onClose={onClose} wide>
      <div className="space-y-4">
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Route van salesman"><Select value={salesmanId} onChange={(e) => pickSalesman(e.target.value)}><option value="">Choose…</option>
            {salesmen.data?.items.map((s) => <option key={s.id} value={s.id} disabled={!!s.open_load}>{s.name}{s.van_name ? ` · ${s.van_name}` : ""}{s.open_load ? ` (${s.open_load} not remitted)` : ""}</option>)}</Select></Field>
          <Field label="Load from"><Select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">Choose…</option>{warehouses.data?.items.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
          <Field label="Date"><Input type="date" value={loadDate} onChange={(e) => setLoadDate(e.target.value)} /></Field>
        </div>
        <div className="space-y-2">
          <div className="text-sm font-bold">Products to put on the van</div>
          {lines.map((l, i) => {
            const p = stock.data?.items.find((x) => x.product_id === l.productId);
            return (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Select className="min-w-[14rem] flex-1" value={l.productId} onChange={(e) => set(i, { productId: e.target.value })} disabled={!warehouseId}><option value="">Product…</option>
                  {stock.data?.items.map((x) => <option key={x.product_id} value={x.product_id} disabled={lines.some((o, k) => k !== i && o.productId === x.product_id)}>{x.sku} · {x.name} ({nf.format(x.on_hand_pcs)} pcs in stock)</option>)}</Select>
                <Select className="w-24" value={l.unit} onChange={(e) => set(i, { unit: e.target.value as Unit })}><option>BOX</option><option>PACK</option><option>PCS</option></Select>
                <Input className="w-24" inputMode="numeric" placeholder="Qty" value={l.qty} onChange={(e) => set(i, { qty: e.target.value.replace(/\D/g, "") })} />
                {p && <span className="text-xs text-ink-soft">{p.pcs_per_pack} pcs/pack · {p.packs_per_box} packs/box</span>}
                {lines.length > 1 && <button aria-label="Remove line" className="text-ink-soft hover:text-red-600" onClick={() => setLines(lines.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></button>}
              </div>);
          })}
          <button className="text-sm font-bold text-teal-700 hover:underline" onClick={() => setLines([...lines, { productId: "", unit: "BOX", qty: "" }])}>+ Add product</button>
        </div>
        <Field label="Notes" hint="Optional"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!salesmanId || !warehouseId || !lines.some((l) => l.productId && l.qty)} onClick={save}>Load the van</Button></div>
      </div>
    </Modal>
  );
}

export default function VanSalesPage() {
  const router = useRouter();
  const [status, setStatus] = useState("");
  const { data, loading, error } = useApi<{ items: Load[] }>(`/van/loads${status ? `?status=${status}` : ""}`);
  const [modal, setModal] = useState(false);
  return (
    <>
      <PageHeader title="Van sales" subtitle="Route van salesmen sell from a loaded van. A manual picklist loads it; the sales are invoiced and the cash is recorded when the salesman remits."
        actions={<Button onClick={() => setModal(true)}><Plus className="h-4 w-4" />New picklist</Button>} />
      {error && <div className="mb-4"><ErrorNote message={error} /></div>}
      <div className="mb-3 max-w-xs"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All loads</option><option value="LOADED">On the van (to remit)</option><option value="REMITTED">Remitted</option><option value="CANCELLED">Cancelled</option></Select></div>
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No van loads yet" hint="Set a salesman's type to Route van in Setup → Salesmen, then create a picklist." /> : (
          <table className="w-full min-w-[760px]">
            <thead className="border-b border-line"><tr><th className="th">Picklist</th><th className="th">Date</th><th className="th">Salesman</th><th className="th">Van</th><th className="th">Status</th><th className="th text-right">Cash expected</th><th className="th text-right">Cash handed in</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((l) => (
                <tr key={l.id} className="cursor-pointer hover:bg-paper/60" onClick={() => router.push(`/van-sales/${l.id}`)}>
                  <td className="td font-bold"><Link href={`/van-sales/${l.id}`} className="text-teal-700 hover:underline">{l.load_no}</Link></td>
                  <td className="td text-sm">{day(l.load_date)}</td><td className="td">{l.salesman_name}</td><td className="td text-sm">{l.van_name}</td>
                  <td className="td"><Badge tone={tone[l.status]}>{l.status === "LOADED" ? "On the van" : l.status === "REMITTED" ? "Remitted" : "Cancelled"}</Badge></td>
                  <td className="td text-right">{l.expected_cash === null ? "—" : peso(l.expected_cash)}</td>
                  <td className="td text-right">{l.cash_received === null ? "—" : peso(l.cash_received)}{l.variance ? <div className={`text-xs font-bold ${l.variance < 0 ? "text-red-600" : "text-amber-700"}`}>{l.variance < 0 ? "Short" : "Over"} {peso(Math.abs(l.variance))}</div> : null}</td>
                </tr>))}
            </tbody>
          </table>)}
      </div>
      {modal && <NewLoad onClose={() => setModal(false)} onDone={(id) => router.push(`/van-sales/${id}`)} />}
    </>
  );
}
