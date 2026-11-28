"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useConfirm } from "@/components/ConfirmDialog";
import { FileText, Mail, PackageCheck, Printer } from "lucide-react";
import { useState } from "react";
import { BillingBadge, BillingStatus, Button, ErrorNote, Field, Input, Modal, PageHeader, PoBadge, PoStatus, Qty, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";
import { useCompany } from "@/lib/company";
import { printSheet } from "@/lib/print";
import { Unit, dt, nf, peso } from "@/lib/units";

interface Order {
  id: string; po_no: string; status: PoStatus; supplier_name: string; supplier_code: string; location_name: string;
  expected_date: string | null; notes: string | null; created_by_name: string; created_at: string; ordered_at: string | null;
  vendor_ref: string | null; order_deadline: string | null; sent_at: string | null; billing_status: BillingStatus; supplier_email: string | null;
}
interface Line {
  id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; unit: Unit; qty: number;
  pcs_per_unit: number; qty_pcs: number; unit_price: number; line_total: number; received_pcs: number; returned_pcs: number;
}
interface Receipt {
  id: string; receipt_no: string; delivery_ref: string | null; notes: string | null; received_at: string; received_by_name: string; bill_id: string | null; bill_no: string | null;
  lines: { sku: string; name: string; unit: string; qty: number; qty_pcs: number }[];
}
type Detail = { order: Order; lines: Line[]; receipts: Receipt[]; returns: { id: string; return_no: string; reason: string; created_at: string; credit_amount: number; created_by_name: string; lines: { sku: string; name: string; unit: string; qty: number }[] }[]; bills: { id: string; bill_no: string; bill_date: string; gross: number; paid: number; status: string }[] };

function ReceiveModal({ detail, onClose, onDone }: { detail: Detail; onClose: () => void; onDone: () => void }) {
  const open = detail.lines.filter((l) => l.qty_pcs > l.received_pcs);
  // Start from "everything arrived" in the ordered unit, so Receiving only edits what differs.
  const [rows, setRows] = useState(() => Object.fromEntries(open.map((l) => {
    const rem = l.qty_pcs - l.received_pcs;
    return [l.id, rem % l.pcs_per_unit === 0 ? { unit: l.unit, qty: String(rem / l.pcs_per_unit) } : { unit: "PCS" as Unit, qty: String(rem) }];
  })));
  const [ref, setRef] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const factor = (l: Line, u: Unit) => (u === "PCS" ? 1 : u === "PACK" ? l.pcs_per_pack : l.pcs_per_pack * l.packs_per_box);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api(`/purchasing/orders/${detail.order.id}/receive`, {
        method: "POST",
        body: { deliveryRef: ref, notes, lines: open.map((l) => ({ lineId: l.id, unit: rows[l.id].unit, qty: Number(rows[l.id].qty || 0) })) },
      });
      onDone();
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  }

  return (
    <Modal title={`Receive goods for ${detail.order.po_no}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <p className="text-sm text-ink-soft">Count what actually arrived and compare it with the order. Leave a quantity at 0 if that item did not come.</p>
        <div className="space-y-3">
          {open.map((l) => {
            const r = rows[l.id];
            const counted = (Number(r.qty) || 0) * factor(l, r.unit);
            const remaining = l.qty_pcs - l.received_pcs;
            const diff = counted - remaining;
            return (
              <div key={l.id} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="font-bold">{l.name} <span className="text-xs font-normal text-ink-soft">{l.sku}</span></div>
                  <div className="text-xs text-ink-soft tabular-nums">Expected {nf.format(remaining)} PCS</div>
                </div>
                <div className="mt-2 grid grid-cols-[1fr_6.5rem] gap-2">
                  <Input aria-label={`Counted quantity for ${l.name}`} inputMode="numeric" value={r.qty}
                    onChange={(e) => setRows({ ...rows, [l.id]: { ...r, qty: e.target.value.replace(/\D/g, "") } })} />
                  <Select aria-label="Unit" value={r.unit} onChange={(e) => setRows({ ...rows, [l.id]: { ...r, unit: e.target.value as Unit } })}>
                    <option>BOX</option><option>PACK</option><option>PCS</option>
                  </Select>
                </div>
                <p className={`mt-1 text-xs tabular-nums ${diff > 0 ? "font-bold text-red-600" : diff < 0 ? "font-bold text-van" : "text-logistics"}`}>
                  {nf.format(counted)} PCS counted ·{" "}
                  {diff === 0 ? "matches the order" : diff < 0 ? `${nf.format(-diff)} PCS short` : `${nf.format(diff)} PCS over, can't be accepted`}
                </p>
              </div>
            );
          })}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Supplier delivery number" hint="Optional"><Input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
          <Field label="Note" hint="Optional"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Accept and add to stock</Button>
        </div>
      </form>
    </Modal>
  );
}

function ReturnModal({ detail, onClose, onDone }: { detail: Detail; onClose: () => void; onDone: () => void }) {
  const open = detail.lines.filter((l) => l.received_pcs - l.returned_pcs > 0);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [unit, setUnit] = useState<Record<string, Unit>>(Object.fromEntries(open.map((l) => [l.id, "PCS" as Unit])));
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const factor = (l: Line, u: Unit) => (u === "PCS" ? 1 : u === "PACK" ? l.pcs_per_pack : l.pcs_per_pack * l.packs_per_box);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await api(`/purchasing/orders/${detail.order.id}/return`, { method: "POST", body: { reason, notes: notes || null,
        lines: open.map((l) => ({ lineId: l.id, unit: unit[l.id], qty: Number(qty[l.id] || 0) })).filter((l) => l.qty > 0) } });
      onDone();
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title={`Return goods to ${detail.order.supplier_name}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <p className="text-sm text-ink-soft">Returns refer to {detail.order.po_no}. Stock leaves {detail.order.location_name}. Goods not billed yet will not be billed. Goods already billed get a vendor credit against the bill.</p>
        <div className="space-y-3">
          {open.map((l) => {
            const left = l.received_pcs - l.returned_pcs;
            const counted = (Number(qty[l.id]) || 0) * factor(l, unit[l.id]);
            return (
              <div key={l.id} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="font-bold">{l.name} <span className="text-xs font-normal text-ink-soft">{l.sku}</span></div>
                  <div className="text-xs text-ink-soft tabular-nums">Can return up to {nf.format(left)} PCS</div>
                </div>
                <div className="mt-2 grid grid-cols-[1fr_6.5rem] gap-2">
                  <Input aria-label={`Return quantity for ${l.name}`} inputMode="numeric" placeholder="0" value={qty[l.id] ?? ""} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value.replace(/\D/g, "") })} />
                  <Select aria-label="Unit" value={unit[l.id]} onChange={(e) => setUnit({ ...unit, [l.id]: e.target.value as Unit })}><option>BOX</option><option>PACK</option><option>PCS</option></Select>
                </div>
                {counted > left && <p className="mt-1 text-xs font-bold text-red-600">That is more than was received.</p>}
              </div>
            );
          })}
        </div>
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Damaged, wrong item, expired..." /></Field>
        <Field label="Note" hint="Optional"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Return goods</Button>
        </div>
      </form>
    </Modal>
  );
}

function BillModal({ detail, onClose, onDone }: { detail: Detail; onClose: () => void; onDone: () => void }) {
  const [ref, setRef] = useState(detail.order.vendor_ref ?? "");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unbilled = detail.receipts.filter((r) => !r.bill_id);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api(`/purchasing/orders/${detail.order.id}/bill`, { method: "POST", body: { supplierRef: ref || null, billDate: date || null } }); onDone(); }
    catch (err) { setError((err as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title={`Create bill for ${detail.order.po_no}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <p className="text-sm text-ink-soft">The bill covers what was received and not yet billed: {unbilled.map((r) => r.receipt_no).join(", ") || "nothing"}. It moves the amount to Accounts Payable and claims the input VAT.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Vendor invoice no." hint="Optional"><Input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
          <Field label="Bill date" hint="Leave blank for today"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Create bill</Button>
        </div>
      </form>
    </Modal>
  );
}

const isRfqStatus = (s: string) => s === "DRAFT" || s === "SENT" || s === "CANCELLED";

export default function PoDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data, loading, error, reload } = useApi<Detail>(`/purchasing/orders/${id}`);
  const company = useCompany();
  const [receiving, setReceiving] = useState(false);
  const [billing, setBilling] = useState(false);
  const [returning, setReturning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function act(path: string, confirmMsg?: string) {
    if (confirmMsg && !(await confirm({ message: confirmMsg, danger: true }))) return;
    setActionError(null);
    try { await api(`/purchasing/orders/${id}/${path}`, { method: "POST" }); reload(); }
    catch (e) { setActionError((e as ApiError).message); }
  }

  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Skeleton rows={6} />;
  if (!data) return null;
  const { order, lines, receipts, bills, returns } = data;
  const canReturn = can("procurement", "warehouse") && !isRfqStatus(order.status) && lines.some((l) => l.received_pcs - l.returned_pcs > 0);
  const isRfq = order.status === "DRAFT" || order.status === "SENT";
  const canBill = can("finance", "procurement") && order.billing_status === "TO_BILL";
  const total = lines.reduce((s, l) => s + l.line_total, 0);
  const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-PH", { dateStyle: "medium" }) : "Not set");

  function printRfq() {
    printSheet({
      company, title: isRfq ? `Request for quotation ${order.po_no}` : `Purchase order ${order.po_no}`, subtitle: `To ${order.supplier_name}`,
      meta: [["Vendor reference", order.vendor_ref ?? "—"], ["Order deadline", fmt(order.order_deadline)], ["Receipt date", fmt(order.expected_date)], ["Deliver to", order.location_name], ...(order.notes ? [["Terms and notes", order.notes] as [string, string]] : [])],
      head: ["Product", "Quantity", "Unit price", "Amount"], rows: lines.map((l) => [`${l.name} (${l.sku})`, `${l.qty} ${l.unit}`, peso(l.unit_price), peso(l.line_total)]), numeric: [2, 3],
      totalLabel: "Total (VAT inclusive)", total: peso(total),
    });
  }
  async function sendRfq(how: "print" | "mail") {
    if (how === "print") printRfq();
    else {
      const body = lines.map((l) => `${l.name}: ${l.qty} ${l.unit} at ${peso(l.unit_price)}`).join("\n");
      window.location.href = `mailto:${order.supplier_email ?? ""}?subject=${encodeURIComponent(`Request for quotation ${order.po_no}`)}&body=${encodeURIComponent(`Please quote for:\n\n${body}\n\nTotal ${peso(total)}`)}`;
    }
    if (order.status === "DRAFT") await act("send");
  }
  const canReceive = can("warehouse") && (order.status === "ORDERED" || order.status === "PARTIAL");

  return (
    <>
      <Link href="/purchasing" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All purchase orders</Link>
      <PageHeader
        title={`${isRfq ? "RFQ" : "Purchase order"} ${order.po_no}`}
        subtitle={`${order.supplier_name} · deliver to ${order.location_name}`}
        actions={<>
          {isRfq && can("procurement") && <>
            <Link href={`/purchasing/${id}/edit`}><Button variant="ghost">Edit</Button></Link>
            <Button variant="ghost" onClick={() => act("cancel", "Cancel this RFQ?")}>Cancel</Button>
            <Button variant="ghost" onClick={() => sendRfq("mail")}><Mail className="h-4 w-4" />Send by email</Button>
            <Button variant="ghost" onClick={() => sendRfq("print")}><Printer className="h-4 w-4" />Print RFQ</Button>
            <Button onClick={() => act("order")}>Confirm order</Button>
          </>}
          {!isRfq && <Button variant="ghost" onClick={printRfq}><Printer className="h-4 w-4" />Print</Button>}
          {order.status === "ORDERED" && can("procurement") && <Button variant="ghost" onClick={() => act("cancel", "Cancel this order? Nothing has been received yet.")}>Cancel order</Button>}
          {order.status === "PARTIAL" && can("procurement") && <Button variant="ghost" onClick={() => act("close", "Close this order short? The undelivered balance will no longer be expected.")}>Close short</Button>}
          {canReceive && <Button onClick={() => setReceiving(true)}><PackageCheck className="h-4 w-4" />Receive goods</Button>}
          {canReturn && <Button variant="ghost" onClick={() => setReturning(true)}>Return goods</Button>}
          {canBill && <Button onClick={() => setBilling(true)}><FileText className="h-4 w-4" />Create bill</Button>}
        </>}
      />
      {actionError && <div className="mb-4"><ErrorNote message={actionError} /></div>}

      <div className="panel mb-6 grid gap-4 p-5 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Status", <PoBadge key="s" status={order.status} />],
          ["Vendor reference", order.vendor_ref ?? "Not set"],
          ["Order deadline", fmt(order.order_deadline)],
          ["Receipt date", fmt(order.expected_date)],
          ["Billing", isRfq ? "—" : <BillingBadge key="b" status={order.billing_status} />],
          ["Created by", `${order.created_by_name}`],
          ["Order total", <b key="t" className="font-serif text-xl tabular-nums">{peso(total)}</b>],
        ].map(([k, v]) => <div key={String(k)}><div className="mb-1 text-sm text-ink-soft">{k}</div><div className="text-sm font-bold">{v}</div></div>)}
        {order.notes && <p className="text-sm text-ink-soft sm:col-span-3 lg:col-span-6">Note: {order.notes}</p>}
      </div>

      <section className="panel mb-6 overflow-x-auto">
        <table className="w-full min-w-[780px]">
          <thead className="border-b border-line"><tr>
            <th className="th">Product</th><th className="th">Ordered</th><th className="th text-right">Price</th><th className="th">Received</th><th className="th text-right">Line total</th>
          </tr></thead>
          <tbody className="divide-y divide-line">
            {lines.map((l) => {
              const done = l.received_pcs >= l.qty_pcs;
              return (
                <tr key={l.id}>
                  <td className="td"><div className="font-bold">{l.name}</div><div className="text-xs text-ink-soft">{l.sku}</div></td>
                  <td className="td"><b className="tabular-nums">{nf.format(l.qty)} {l.unit}</b><div className="text-xs text-ink-soft tabular-nums">{nf.format(l.qty_pcs)} PCS</div></td>
                  <td className="td text-right tabular-nums">{peso(l.unit_price)}<div className="text-xs text-ink-soft">per {l.unit}</div></td>
                  <td className="td">{l.received_pcs === 0 ? <span className="text-sm text-ink-soft">Nothing yet</span> : <Qty pcs={l.received_pcs} packaging={l} tone={done ? "ink" : "low"} />}
                    {l.received_pcs > 0 && !done && <div className="mt-1 text-xs font-bold text-van tabular-nums">{nf.format(l.qty_pcs - l.received_pcs)} PCS still expected</div>}</td>
                  <td className="td text-right font-bold tabular-nums">{peso(l.line_total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h2 className="border-b border-line px-5 py-4 font-serif text-lg font-bold">Receiving history</h2>
        {receipts.length === 0 ? <p className="px-5 py-8 text-sm text-ink-soft">No deliveries have been received for this order.</p> : (
          <ul className="divide-y divide-line">
            {receipts.map((r) => (
              <li key={r.id} className="px-5 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <b>{r.receipt_no}{r.delivery_ref ? ` · delivery ${r.delivery_ref}` : ""}{" "}<span className="text-sm font-normal text-ink-soft">{r.bill_id ? <>· billed on <Link href={`/accounting/bills`} className="font-bold text-teal-700 hover:underline">{r.bill_no}</Link></> : "· not billed yet"}</span></b>
                  <span className="text-sm text-ink-soft">{dt(r.received_at)} by {r.received_by_name}</span>
                </div>
                <ul className="mt-2 space-y-0.5 text-sm">
                  {r.lines.map((l, i) => <li key={i} className="text-ink-soft">{l.name}: <b className="text-ink tabular-nums">{nf.format(l.qty)} {l.unit}</b> ({nf.format(l.qty_pcs)} PCS)</li>)}
                </ul>
                {r.notes && <p className="mt-1 text-sm text-ink-soft">Note: {r.notes}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {bills.length > 0 && (
        <section className="panel mt-6">
          <h2 className="border-b border-line px-5 py-4 font-serif text-lg font-bold">Vendor bills</h2>
          <ul className="divide-y divide-line">
            {bills.map((b) => (
              <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3 text-sm">
                <Link href={`/accounting/bills`} className="font-bold text-teal-700 hover:underline">{b.bill_no}</Link>
                <span className="text-ink-soft">{day(b.bill_date)} · {b.status.toLowerCase()}</span>
                <b className="tabular-nums">{peso(b.gross)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}

      {returns.length > 0 && (
        <section className="panel mt-6">
          <h2 className="border-b border-line px-5 py-4 font-serif text-lg font-bold">Returns to vendor</h2>
          <ul className="divide-y divide-line">
            {returns.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3 text-sm">
                <span><b>{r.return_no}</b> · {r.lines.map((l) => `${l.qty} ${l.unit} ${l.name}`).join(", ")}</span>
                <span className="text-ink-soft">{r.reason} · {dt(r.created_at)}{r.credit_amount > 0 && ` · credit ${peso(r.credit_amount)}`}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {returning && <ReturnModal detail={data} onClose={() => setReturning(false)} onDone={() => { setReturning(false); reload(); }} />}
      {billing && <BillModal detail={data} onClose={() => setBilling(false)} onDone={() => { setBilling(false); reload(); }} />}
      {receiving && <ReceiveModal detail={data} onClose={() => setReceiving(false)} onDone={() => { setReceiving(false); reload(); }} />}
    </>
  );
}
