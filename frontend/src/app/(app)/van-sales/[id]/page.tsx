"use client";
import { Printer, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, ErrorNote, Field, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useCompany } from "@/lib/company";
import { day } from "@/lib/dates";
import { printSheet } from "@/lib/print";
import { Unit, breakdown, nf, peso } from "@/lib/units";

interface Line { product_id: string; sku: string; name: string; unit: Unit; qty: number; qty_pcs: number; pcs_per_pack: number; packs_per_box: number; sold_pcs: number }
interface Detail {
  load: { id: string; load_no: string; status: "LOADED" | "REMITTED" | "CANCELLED"; load_date: string; notes: string | null; salesman_name: string; salesman_code: string; van_name: string; plate_no: string | null; warehouse_name: string; created_by_name: string };
  lines: Line[]; remittance: { remit_no: string; remitted_date: string; expected_cash: number; cash_received: number; variance: number; sold_pcs: number; returned_pcs: number; notes: string | null } | null;
  invoices: { id: string; invoice_no: string; total: number; paid: number; status: string; customer_name: string }[];
}
interface Cust { id: string; name: string }
interface SaleLine { productId: string; unit: Unit; qty: string; unitPrice: string }
interface Sale { customerId: string; paymentType: "CASH" | "CREDIT"; invoiceNo: string; lines: SaleLine[] }
const text = (pcs: number, p: { pcs_per_pack: number; packs_per_box: number }) => {
  const b = breakdown(pcs, p);
  return [b.box && `${nf.format(b.box)} BOX`, b.pack && `${b.pack} PACK`, b.pcs && `${b.pcs} PCS`].filter(Boolean).join(" ") || "0";
};

export default function VanLoadPage() {
  const { id } = useParams<{ id: string }>();
  const { data, loading, error, reload } = useApi<Detail>(`/van/loads/${id}`);
  const customers = useApi<{ items: Cust[] }>("/customers");
  const company = useCompany();
  const [sales, setSales] = useState<Sale[]>([]);
  const [cash, setCash] = useState(""); const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  if (loading && !data) return <Skeleton />;
  if (!data) return <ErrorNote message={error ?? "Not found"} />;
  const { load, lines, remittance, invoices } = data;
  const open = load.status === "LOADED";
  const upd = (i: number, p: Partial<Sale>) => setSales(sales.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const updLine = (i: number, j: number, p: Partial<SaleLine>) => upd(i, { lines: sales[i].lines.map((l, k) => (k === j ? { ...l, ...p } : l)) });
  const soldNow = new Map<string, number>();
  for (const s of sales) for (const l of s.lines) { const p = lines.find((x) => x.product_id === l.productId); if (p && l.qty) soldNow.set(l.productId, (soldNow.get(l.productId) ?? 0) + Number(l.qty) * (l.unit === "PCS" ? 1 : l.unit === "PACK" ? p.pcs_per_pack : p.pcs_per_pack * p.packs_per_box)); }

  const print = () => printSheet({ company: { name: company.name, address: company.address, tin: company.tin },
    title: `Van picklist ${load.load_no}`, subtitle: "Manual picklist: goods loaded onto the van",
    meta: [["Salesman", load.salesman_name], ["Van", `${load.van_name}${load.plate_no ? ` · ${load.plate_no}` : ""}`], ["Loaded from", load.warehouse_name], ["Date", day(load.load_date)]],
    head: ["SKU", "Product", "Loaded", "Pieces"], rows: lines.map((l) => [l.sku, l.name, `${l.qty} ${l.unit}`, l.qty_pcs]), numeric: [3], footer: "The salesman remits cash and unsold stock against this picklist." });

  async function cancel() { if (!confirm(`Take ${load.load_no} off the van and return the stock to the warehouse?`)) return; try { await api(`/van/loads/${id}/cancel`, { method: "POST" }); reload(); } catch (e) { setErr(e instanceof ApiError ? e.message : "Failed"); } }
  async function remit(noSales = false) {
    if (noSales && !confirm(`Nothing was sold? All stock on ${load.load_no} goes back to the warehouse and the load is closed.`)) return;
    setBusy(true); setErr(null);
    try {
      await api(`/van/loads/${id}/remit`, { method: "POST", body: { cashReceived: Number(cash || 0), notes: notes || null, confirmNoSales: noSales,
        sales: sales.map((s) => ({ customerId: s.customerId, paymentType: s.paymentType, invoiceNo: s.invoiceNo.trim() || null, lines: s.lines.filter((l) => l.productId && l.qty).map((l) => ({ productId: l.productId, unit: l.unit, qty: Number(l.qty), unitPrice: l.unitPrice ? Number(l.unitPrice) : null })) })) } });
      reload();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Could not remit"); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader title={load.load_no} subtitle={`${load.salesman_name} · ${load.van_name} · ${day(load.load_date)}`}
        actions={<div className="flex gap-2"><Button variant="ghost" onClick={print}><Printer className="h-4 w-4" />Print picklist</Button>{open && <Button variant="ghost" onClick={cancel}>Cancel load</Button>}</div>} />
      {(err || error) && <div className="mb-4"><ErrorNote message={(err || error)!} /></div>}
      <div className="panel mb-5 overflow-x-auto">
        <div className="flex items-center gap-2 border-b border-line px-4 py-3 text-sm font-bold">Picklist <Badge tone={open ? "warn" : load.status === "REMITTED" ? "good" : "neutral"}>{open ? "On the van" : load.status === "REMITTED" ? "Remitted" : "Cancelled"}</Badge></div>
        <table className="w-full min-w-[560px]"><thead className="border-b border-line"><tr><th className="th">Product</th><th className="th">Loaded</th><th className="th">Sold</th><th className="th">Back to warehouse</th></tr></thead>
          <tbody className="divide-y divide-line">{lines.map((l) => (
            <tr key={l.product_id}><td className="td"><div className="font-bold">{l.sku}</div><div className="text-xs text-ink-soft">{l.name}</div></td>
              <td className="td">{text(l.qty_pcs, l)}</td><td className="td">{remittance ? text(l.sold_pcs, l) : open && soldNow.get(l.product_id) ? <span className={(soldNow.get(l.product_id) ?? 0) > l.qty_pcs ? "font-bold text-red-600" : ""}>{text(soldNow.get(l.product_id)!, l)}</span> : "—"}</td>
              <td className="td">{remittance ? text(l.qty_pcs - l.sold_pcs, l) : open ? text(Math.max(0, l.qty_pcs - (soldNow.get(l.product_id) ?? 0)), l) : "—"}</td></tr>))}</tbody></table>
      </div>

      {remittance && (
        <div className="panel mb-5 p-4">
          <div className="mb-2 font-bold">Remittance {remittance.remit_no} · {day(remittance.remitted_date)}</div>
          <div className="grid gap-3 text-sm sm:grid-cols-3"><div>Cash expected<div className="text-lg font-bold">{peso(remittance.expected_cash)}</div></div><div>Cash handed in<div className="text-lg font-bold">{peso(remittance.cash_received)}</div></div>
            <div>Difference<div className={`text-lg font-bold ${remittance.variance < 0 ? "text-red-600" : ""}`}>{remittance.variance === 0 ? "None" : `${remittance.variance < 0 ? "Short " : "Over "}${peso(Math.abs(remittance.variance))}`}</div></div></div>
          {remittance.notes && <div className="mt-2 text-sm text-ink-soft">{remittance.notes}</div>}
          <div className="mt-4 text-sm font-bold">Invoices created</div>
          <ul className="mt-1 divide-y divide-line text-sm">{invoices.map((i) => <li key={i.id} className="flex justify-between py-1.5"><Link href={`/invoices/${i.id}`} className="font-bold text-teal-700 hover:underline">{i.invoice_no} · {i.customer_name}</Link><span>{peso(i.total)} <Badge tone={i.status === "PAID" ? "good" : "warn"}>{i.status}</Badge></span></li>)}{!invoices.length && <li className="py-1.5 text-ink-soft">Nothing was sold. All stock returned to the warehouse.</li>}</ul>
        </div>)}

      {open && (
        <div className="panel space-y-4 p-4">
          <div><div className="font-bold">Remit this load</div><p className="text-sm text-ink-soft">Enter each sale the salesman made, typing the invoice number from his booklet if he used one. Every sale becomes an invoice at the customer&apos;s price (type a price only to override it). Cash sales are collected right away; credit sales stay open. Stock not sold goes back to the warehouse.</p></div>
          {sales.map((s, i) => (
            <div key={i} className="rounded-lg border border-line p-3">
              <div className="mb-2 flex flex-wrap items-end gap-3">
                <Field label="Customer"><Select value={s.customerId} onChange={(e) => upd(i, { customerId: e.target.value })}><option value="">Choose…</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
                <Field label="Payment"><Select value={s.paymentType} onChange={(e) => upd(i, { paymentType: e.target.value as "CASH" | "CREDIT" })}><option value="CASH">Cash (paid now)</option><option value="CREDIT">On credit</option></Select></Field>
                <Field label="Invoice no." hint="From the salesman's booklet. Blank = automatic"><Input value={s.invoiceNo} onChange={(e) => upd(i, { invoiceNo: e.target.value })} placeholder="Auto" /></Field>
                <button aria-label="Remove sale" className="mb-2 text-ink-soft hover:text-red-600" onClick={() => setSales(sales.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></button>
              </div>
              {s.lines.map((l, j) => (
                <div key={j} className="mb-2 flex flex-wrap items-center gap-2">
                  <Select className="min-w-[13rem] flex-1" value={l.productId} onChange={(e) => updLine(i, j, { productId: e.target.value })}><option value="">Product…</option>{lines.map((x) => <option key={x.product_id} value={x.product_id}>{x.sku} · {x.name}</option>)}</Select>
                  <Select className="w-24" value={l.unit} onChange={(e) => updLine(i, j, { unit: e.target.value as Unit })}><option>BOX</option><option>PACK</option><option>PCS</option></Select>
                  <Input className="w-24" inputMode="numeric" placeholder="Qty" value={l.qty} onChange={(e) => updLine(i, j, { qty: e.target.value.replace(/\D/g, "") })} />
                  <Input className="w-32" inputMode="decimal" placeholder="Price (auto)" value={l.unitPrice} onChange={(e) => updLine(i, j, { unitPrice: e.target.value.replace(/[^\d.]/g, "") })} />
                </div>))}
              <button className="text-sm font-bold text-teal-700 hover:underline" onClick={() => upd(i, { lines: [...s.lines, { productId: "", unit: "BOX", qty: "", unitPrice: "" }] })}>+ Add product</button>
            </div>))}
          <Button variant="ghost" onClick={() => setSales([...sales, { customerId: "", paymentType: "CASH", invoiceNo: "", lines: [{ productId: "", unit: "BOX", qty: "", unitPrice: "" }] }])}>+ Add a sale</Button>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Cash handed in (₱)" hint="Compared with the cash sales above"><Input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ""))} /></Field>
            <Field label="Notes" hint="Optional"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {!sales.length && <Button variant="ghost" loading={busy} onClick={() => remit(true)}>Nothing was sold: return all stock</Button>}
            <Button loading={busy} onClick={() => remit()} disabled={!sales.length || sales.some((s) => !s.customerId || !s.lines.some((l) => l.productId && Number(l.qty) > 0) || s.lines.some((l) => l.unitPrice !== "" && !(Number(l.unitPrice) > 0)))}>Remit and create invoices</Button>
          </div>
        </div>)}
    </>
  );
}
