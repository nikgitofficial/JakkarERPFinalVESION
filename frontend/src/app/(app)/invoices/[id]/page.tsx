"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { InvBadge, InvStatus } from "@/components/StatusBadges";
import { CreditBadge, PayBadge, PayMethod, PayStatus, methodLabel } from "@/components/StatusBadges";
import { Button, ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useCompany } from "@/lib/company";
import { printHtml, renderInvoice } from "@/lib/print";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";
import { dt, nf, peso } from "@/lib/units";

interface Detail {
  invoice: {
    id: string; invoice_no: string; status: InvStatus; total: number; paid: number; credited: number; issued_at: string; due_date: string | null;
    customer_id: string; customer_name: string; customer_code: string; payment_terms: string | null; remit_no?: string | null; load_id?: string | null; load_no?: string | null; trip_date?: string | null; so_id: string | null; so_no: string | null; trip_id: string; trip_no: string;
    delivery_no: string; received_by_name: string | null; pod_ref: string | null;
    vat_type: string; vatable_sales: number; vat_exempt_sales: number; zero_rated_sales: number; vat_amount: number; bill_to_name: string; bill_to_tin: string | null; bill_to_address: string | null;
  };
  lines: { sku: string; name: string; unit: string; qty: number; qty_pcs: number; unit_price: number; amount: number }[];
  payments: { id: string; receipt_no: string; method: PayMethod; status: PayStatus; received_date: string; amount: number }[];
  creditNotes: { id: string; credit_no: string; status: "POSTED" | "VOID"; amount: number; reason: string; issued_at: string }[];
  returns: { id: string; return_no: string; created_at: string; total_pcs: number }[];
}

export default function InvoiceDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data, loading, error } = useApi<Detail>(`/invoices/${id}`);
  const { settings } = useCompany();
  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Skeleton rows={6} />;
  if (!data) return null;
  const { invoice: i, lines, payments, creditNotes, returns } = data;
  const balance = Math.round((i.total - i.paid - i.credited) * 100) / 100;
  const payable = (i.status === "OPEN" || i.status === "PARTIAL") && balance > 0;

  return (
    <>
      <Link href="/invoices" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All invoices</Link>
      <PageHeader title={i.invoice_no} subtitle={`${i.customer_name} · issued ${dt(i.issued_at)}`}
        actions={settings && <Button variant="ghost" onClick={() => printHtml(renderInvoice({ company: settings, invoice: { ...i, so_no: i.so_no ?? i.remit_no ?? "", payment_terms: i.payment_terms }, lines }))}>Print invoice</Button>} />
      <div className="panel mb-6 grid gap-4 p-5 sm:grid-cols-4">
        {[
          ["Status", <InvBadge key="s" status={i.status} />],
          ["Due", i.due_date ? day(i.due_date) : "On receipt"],
          ...(i.so_id
            ? [["Booking", <Link key="b" href={`/sales/${i.so_id}`} className="text-teal-700 hover:underline">{i.so_no}</Link>], ["Picklist", <Link key="t" href={`/picklist?date=${i.trip_date}`} className="text-teal-700 hover:underline">{i.trip_no}</Link>], ["Delivery", i.delivery_no]]
            : [["Van picklist", <Link key="v" href={`/van-sales/${i.load_id}`} className="text-teal-700 hover:underline">{i.load_no}</Link>], ["Remittance", i.remit_no]]),
          ["Received by", i.received_by_name ?? "—"],
          ["Proof of delivery", i.pod_ref ?? "—"],
          ["Payment terms", i.payment_terms ?? "Not set"],
        ].map(([k, v]) => <div key={String(k)}><div className="mb-1 text-sm text-ink-soft">{k}</div><div className="text-sm font-bold">{v}</div></div>)}
      </div>

      <section className="panel mb-6 overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead className="border-b border-line"><tr>
            <th className="th">Product</th><th className="th">Delivered</th><th className="th text-right">Price</th><th className="th text-right">Amount</th>
          </tr></thead>
          <tbody className="divide-y divide-line">
            {lines.map((l) => (
              <tr key={l.sku}>
                <td className="td"><div className="font-bold">{l.name}</div><div className="text-xs text-ink-soft">{l.sku}</div></td>
                <td className="td"><b className="tabular-nums">{nf.format(l.qty)} {l.unit}</b><div className="text-xs text-ink-soft tabular-nums">{nf.format(l.qty_pcs)} PCS</div></td>
                <td className="td text-right tabular-nums">{peso(l.unit_price)}<div className="text-xs text-ink-soft">per {l.unit}</div></td>
                <td className="td text-right font-bold tabular-nums">{peso(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="space-y-1 border-t border-line px-5 py-4 text-sm">
          {i.vat_type === "VATABLE" && <div className="flex justify-between text-ink-soft"><span>VATable sales</span><span className="tabular-nums">{peso(i.vatable_sales)}</span></div>}
          {i.vat_type === "VATABLE" && <div className="flex justify-between text-ink-soft"><span>VAT included</span><span className="tabular-nums">{peso(i.vat_amount)}</span></div>}
          {i.vat_type === "VAT_EXEMPT" && <div className="flex justify-between text-ink-soft"><span>VAT-exempt sale</span><span className="tabular-nums">{peso(i.vat_exempt_sales)}</span></div>}
          {i.vat_type === "ZERO_RATED" && <div className="flex justify-between text-ink-soft"><span>Zero-rated sale</span><span className="tabular-nums">{peso(i.zero_rated_sales)}</span></div>}
          <div className="flex justify-between"><span className="text-ink-soft">Total</span><span className="tabular-nums">{peso(i.total)}</span></div>
          <div className="flex justify-between"><span className="text-ink-soft">Paid</span><span className="tabular-nums">{peso(i.paid)}</span></div>
          {i.credited > 0 && <div className="flex justify-between"><span className="text-ink-soft">Credited</span><span className="tabular-nums">−{peso(i.credited)}</span></div>}
          <div className="flex justify-between border-t border-line pt-2 font-bold"><span>Balance owed</span><span className="font-serif text-xl tabular-nums">{peso(balance)}</span></div>
        </div>
      </section>

      <section className="panel mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 className="font-serif text-lg font-bold">Returns and credit notes</h2>
          <div className="flex gap-2">
            {i.status !== "VOID" && can("warehouse", "logistics") && <Link href={`/returns/new?kind=customer&invoice=${i.id}`}><Button variant="ghost">Record a return</Button></Link>}
            {payable && can("finance") && <Link href={`/credit-notes/new?invoice=${i.id}`}><Button variant="ghost">Issue credit note</Button></Link>}
          </div>
        </div>
        {!creditNotes.length && !returns.length ? <p className="px-5 py-8 text-sm text-ink-soft">No goods have been returned and no credit has been issued on this invoice.</p> : (
          <ul className="divide-y divide-line">
            {returns.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div><Link href={`/returns/${r.id}`} className="font-bold text-teal-700 hover:underline">{r.return_no}</Link><div className="text-xs text-ink-soft">Goods returned · {dt(r.created_at)}</div></div>
                <b className="tabular-nums">{nf.format(r.total_pcs)} PCS</b>
              </li>
            ))}
            {creditNotes.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div><Link href={`/credit-notes/${n.id}`} className="font-bold text-teal-700 hover:underline">{n.credit_no}</Link><div className="text-xs text-ink-soft">{n.reason} · {dt(n.issued_at)}</div></div>
                <div className="flex items-center gap-3"><CreditBadge status={n.status} /><b className={`tabular-nums ${n.status === "VOID" ? "text-ink-faint line-through" : ""}`}>{peso(n.amount)}</b></div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 className="font-serif text-lg font-bold">Payments</h2>
          {payable && can("finance", "logistics") &&
            <Link href={`/payments/new?customer=${i.customer_id}`}><Button>Record payment</Button></Link>}
        </div>
        {!payments.length ? <p className="px-5 py-8 text-sm text-ink-soft">No payments have been applied to this invoice.</p> : (
          <ul className="divide-y divide-line">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div><Link href={`/payments/${p.id}`} className="font-bold text-teal-700 hover:underline">{p.receipt_no}</Link>
                  <div className="text-xs text-ink-soft">{methodLabel[p.method]} · {day(p.received_date)}</div></div>
                <div className="flex items-center gap-3"><PayBadge status={p.status} />
                  <b className={`tabular-nums ${p.status === "VOID" ? "text-ink-faint line-through" : ""}`}>{peso(p.amount)}</b></div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
