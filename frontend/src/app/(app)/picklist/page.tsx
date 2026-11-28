"use client";
import { Printer } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCompany } from "@/lib/company";
import { day } from "@/lib/dates";
import { printSheet } from "@/lib/print";
import { Unit, breakdown, nf, peso } from "@/lib/units";

interface BLine { line_id: string; sku: string; name: string; unit: Unit; qty: number; qty_pcs: number; unit_price: number }
interface Booking {
  so_id: string; so_no: string; customer_name: string; area: string | null; address: string | null; phone: string | null; total: number; stop_no: number;
  delivery_id: string | null; delivery_no: string | null; invoice_id: string | null; invoice_no: string | null; lines: BLine[];
}
interface Item { product_id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; required_pcs: number; remaining_pcs: number; on_hand_pcs: number; short_pcs: number }
interface Picklist {
  id: string; trip_no: string; status: string; trip_date: string; salesman_id: string; salesman_name: string; driver_name: string | null; helper_name: string | null;
  route_code: string; route_name: string; warehouse_name: string; truck_name: string | null; truck_model: string | null; truck_plate: string | null;
  bookings: Booking[]; items: Item[];
}
interface VanLoad {
  id: string; load_no: string; status: "LOADED" | "REMITTED"; load_date: string; salesman_name: string; van_name: string; plate_no: string | null; warehouse_name: string; driver_name: string | null; helper_name: string | null;
  items: { product_id: string; sku: string; name: string; unit: Unit; qty: number; qty_pcs: number; pcs_per_pack: number; packs_per_box: number }[];
  invoices: { id: string; invoice_no: string; total: number; status: string; customer_name: string }[];
}
const qtyText = (pcs: number, p: { pcs_per_pack: number; packs_per_box: number }) => {
  const b = breakdown(pcs, p);
  return [b.box && `${nf.format(b.box)} BOX`, b.pack && `${b.pack} PACK`, b.pcs && `${b.pcs} PCS`].filter(Boolean).join(" ") || "0";
};

function DrModal({ b, onClose, onDone }: { b: Booking; onClose: () => void; onDone: (invoiceNo: string | null) => void }) {
  const [receivedBy, setReceivedBy] = useState("");
  const [podRef, setPodRef] = useState("");
  const [qty, setQty] = useState<Record<string, string>>(Object.fromEntries(b.lines.map((l) => [l.line_id, String(l.qty)])));
  const [why, setWhy] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const out = await api<{ invoice: { invoice_no: string } | null }>(`/logistics/picklist/orders/${b.so_id}/dr`, { method: "POST", body: {
        receivedBy: receivedBy || null, podRef: podRef || null,
        lines: b.lines.map((l) => ({ lineId: l.line_id, unit: l.unit, qty: Number(qty[l.line_id] || 0), reason: why[l.line_id] || null })) } });
      onDone(out.invoice?.invoice_no ?? null);
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title={`DR · ${b.so_no}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <p className="text-sm text-ink-soft">{b.customer_name}. Confirming loads the goods from the warehouse onto the truck, records the delivery, issues the invoice and posts it to the journal.</p>
        <div className="divide-y divide-line rounded-lg border border-line">
          {b.lines.map((l) => {
            const short = Number(qty[l.line_id] || 0) < l.qty;
            return (
              <div key={l.line_id} className="grid items-center gap-3 p-3 sm:grid-cols-[1fr_7rem_1fr]">
                <div className="text-sm"><b>{l.name}</b><div className="text-xs text-ink-soft">{l.sku} · ordered {l.qty} {l.unit}</div></div>
                <Input aria-label={`Delivered ${l.unit} of ${l.name}`} inputMode="numeric" value={qty[l.line_id]} onChange={(e) => setQty({ ...qty, [l.line_id]: e.target.value.replace(/\D/g, "") })} />
                {short ? <Input aria-label="Reason for shortage" placeholder="Reason not fully delivered" value={why[l.line_id] ?? ""} onChange={(e) => setWhy({ ...why, [l.line_id]: e.target.value })} />
                  : <span className="text-xs text-ink-soft">Delivered in full ({l.unit})</span>}
              </div>
            );
          })}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Received by"><Input value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} /></Field>
          <Field label="POD / DR reference" hint="Optional"><Input value={podRef} onChange={(e) => setPodRef(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Confirm DR</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function PicklistPage() {
  const { can } = useAuth();
  const company = useCompany();
  const canDr = can("logistics");
  const [date, setDate] = useState(() => (typeof window !== "undefined" && /^\d{4}-\d{2}-\d{2}$/.test(new URLSearchParams(window.location.search).get("date") ?? "") ? new URLSearchParams(window.location.search).get("date")! : new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)));
  const [salesmanId, setSalesmanId] = useState("");
  const salesmen = useApi<{ items: { id: string; name: string }[] }>("/crew/salesmen");
  const { data, loading, error, reload } = useApi<{ date: string; picklists: Picklist[] }>(`/logistics/picklist?date=${date}${salesmanId ? `&salesmanId=${salesmanId}` : ""}`);
  const vans = useApi<{ loads: VanLoad[] }>(`/van/picklist?date=${date}${salesmanId ? `&salesmanId=${salesmanId}` : ""}`);
  const [dr, setDr] = useState<Booking | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function print(p: Picklist) {
    printSheet({
      company, title: `Picklist ${p.trip_no}`, subtitle: `${p.route_code} · ${p.route_name} · from ${p.warehouse_name}`,
      meta: [["Salesman", p.salesman_name], ["Delivery date", day(p.trip_date)], ["Truck", [p.truck_name, p.truck_model, p.truck_plate].filter(Boolean).join(" · ") || "—"],
        ["Driver", p.driver_name ?? "—"], ["Helper", p.helper_name ?? "—"], ["Bookings", p.bookings.map((b) => `${b.so_no} ${b.customer_name}`).join("; ")]],
      head: ["SKU", "Item", "Quantity to pick", "PCS"], rows: p.items.map((i) => [i.sku, i.name, qtyText(i.required_pcs, i), i.required_pcs]), numeric: [3],
      footer: "Picklist only. Invoices are issued when each booking is marked DR.",
    });
  }

  function printVan(v: VanLoad) {
    printSheet({
      company, title: `Van picklist ${v.load_no}`, subtitle: `Route van · from ${v.warehouse_name}`,
      meta: [["Salesman", v.salesman_name], ["Date", day(v.load_date)], ["Van", [v.van_name, v.plate_no].filter(Boolean).join(" · ")], ["Driver", v.driver_name ?? "—"], ["Helper", v.helper_name ?? "—"]],
      head: ["SKU", "Item", "Quantity to load", "PCS"], rows: v.items.map((i) => [i.sku, i.name, `${i.qty} ${i.unit}`, i.qty_pcs]), numeric: [3],
      footer: "Manual van picklist. Sales are invoiced when the salesman remits.",
    });
  }

  return (
    <>
      <PageHeader title="Picklist" subtitle="Approved bookings grouped by salesman and delivery date. Print it for the warehouse, then press DR when the goods are handed over: that issues the invoice." />
      <div className="mb-4 flex flex-wrap gap-3">
        <Input type="date" className="max-w-[11rem]" aria-label="Delivery date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <Select className="max-w-[14rem]" aria-label="Salesman" value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)}>
          <option value="">All salesmen</option>{salesmen.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      </div>
      {!!vans.data?.loads.length && (
        <div className="mb-6">
          <h2 className="mb-2 font-serif text-lg font-bold">Route van picklists</h2>
          {vans.data.loads.map((v) => (
            <section key={v.id} className="panel mb-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
                <div>
                  <h3 className="font-serif text-lg font-bold">{v.salesman_name} <span className="text-sm font-normal text-ink-soft">· {v.load_no}</span> <Badge tone={v.status === "LOADED" ? "warn" : "good"}>{v.status === "LOADED" ? "On the van" : "Remitted"}</Badge></h3>
                  <p className="text-sm text-ink-soft">Route van · {[v.van_name, v.plate_no].filter(Boolean).join(" · ")} · from {v.warehouse_name} · Driver {v.driver_name ?? "—"} · Helper {v.helper_name ?? "—"}</p>
                </div>
                <div className="flex gap-2"><Link href={`/van-sales/${v.id}`} className="inline-flex items-center rounded-lg border border-line px-3 py-2 text-sm font-bold text-teal-700 hover:bg-paper">{v.status === "LOADED" ? "Remit" : "Open"}</Link><Button variant="ghost" onClick={() => printVan(v)}><Printer className="h-4 w-4" />Print picklist</Button></div>
              </div>
              <div className="overflow-x-auto"><table className="w-full min-w-[480px]"><thead className="border-b border-line"><tr><th className="th">Item to load</th><th className="th">Quantity</th></tr></thead>
                <tbody className="divide-y divide-line">{v.items.map((i) => <tr key={i.product_id}><td className="td"><div className="font-bold">{i.name}</div><div className="text-xs text-ink-soft">{i.sku}</div></td><td className="td tabular-nums">{qtyText(i.qty_pcs, i)}</td></tr>)}</tbody></table></div>
              <div className="border-t border-line px-5 py-3 text-sm"><b>Invoices attached:</b> {v.invoices.length ? v.invoices.map((n, k) => <span key={n.id}>{k > 0 && ", "}<Link href={`/invoices/${n.id}`} className="font-bold text-teal-700 hover:underline">{n.invoice_no}</Link> <span className="text-ink-soft">({n.customer_name})</span></span>) : <span className="text-ink-soft">none yet. They are created when the salesman remits.</span>}</div>
            </section>))}
        </div>)}
      <div className="mb-3 flex items-center justify-between"><h2 className="font-serif text-lg font-bold">Booking picklists</h2><Link href="/van-sales" className="text-sm font-bold text-teal-700 hover:underline">+ New van picklist</Link></div>
      {notice && <div className="mb-4 rounded-xl border border-green-200 bg-green-50 px-5 py-3 text-sm text-green-800">{notice}</div>}
      {error ? <ErrorNote message={error} /> : loading && !data ? <div className="panel"><Skeleton /></div>
        : !data?.picklists.length ? <div className="panel"><Empty title="Nothing to pick for this date" hint="Bookings appear here after a manager approves them." /></div>
        : data.picklists.map((p) => (
          <section key={p.id} className="panel mb-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h2 className="font-serif text-lg font-bold">{p.salesman_name} <span className="text-sm font-normal text-ink-soft">· {p.trip_no}</span></h2>
                <p className="text-sm text-ink-soft">{p.route_code} · {p.route_name} · {[p.truck_name, p.truck_model, p.truck_plate].filter(Boolean).join(" · ") || "No truck"} · Driver {p.driver_name ?? "—"} · Helper {p.helper_name ?? "—"}</p>
              </div>
              <Button variant="ghost" onClick={() => print(p)}><Printer className="h-4 w-4" />Print picklist</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px]">
                <thead className="border-b border-line"><tr><th className="th">Item to pick</th><th className="th">Quantity</th><th className="th">Still to hand over</th><th className="th">In {p.warehouse_name}</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {p.items.map((i) => (
                    <tr key={i.product_id}>
                      <td className="td"><div className="font-bold">{i.name}</div><div className="text-xs text-ink-soft">{i.sku}</div></td>
                      <td className="td tabular-nums">{qtyText(i.required_pcs, i)}</td>
                      <td className="td tabular-nums">{qtyText(i.remaining_pcs, i)}</td>
                      <td className="td tabular-nums">{qtyText(i.on_hand_pcs, i)}{i.short_pcs > 0 && <div><Badge tone="bad">Short {qtyText(i.short_pcs, i)}</Badge></div>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto border-t border-line">
              <table className="w-full min-w-[620px]">
                <thead className="border-b border-line"><tr><th className="th">Booking</th><th className="th">Customer</th><th className="th text-right">Amount</th><th className="th">Status</th><th className="th"><span className="sr-only">Action</span></th></tr></thead>
                <tbody className="divide-y divide-line">
                  {p.bookings.map((b) => (
                    <tr key={b.so_id}>
                      <td className="td"><Link href={`/sales/${b.so_id}`} className="font-bold text-teal-700 hover:underline">{b.so_no}</Link></td>
                      <td className="td text-sm">{b.customer_name}<div className="text-xs text-ink-soft">{[b.area, b.address].filter(Boolean).join(" · ")}</div></td>
                      <td className="td text-right tabular-nums">{peso(b.total)}</td>
                      <td className="td text-sm">{b.delivery_no ? <>{b.delivery_no}{b.invoice_id && <> · <Link href={`/invoices/${b.invoice_id}`} className="font-bold text-teal-700 hover:underline">{b.invoice_no}</Link></>}</> : <Badge>To deliver</Badge>}</td>
                      <td className="td text-right">{!b.delivery_no && canDr && <Button onClick={() => { setNotice(null); setDr(b); }}>DR</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      {dr && <DrModal b={dr} onClose={() => setDr(null)} onDone={(inv) => { setDr(null); setNotice(inv ? `Delivered. Invoice ${inv} was issued and posted to the journal.` : "Recorded as not delivered. No invoice was issued."); reload(); }} />}
    </>
  );
}
