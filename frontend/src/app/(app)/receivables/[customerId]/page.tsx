"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { InvBadge, InvStatus } from "@/components/StatusBadges";
import { PayBadge, PayMethod, PayStatus, methodLabel } from "@/components/StatusBadges";
import { Button, ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";
import { peso } from "@/lib/units";

interface Detail {
  customer: { id: string; code: string; name: string; area: string | null; payment_terms: string | null; credit_limit: number | null };
  invoices: { id: string; invoice_no: string; so_no: string; status: InvStatus; total: number; paid: number; credited: number; balance: number; issued_at: string; due_date: string | null; days_overdue: number }[];
  payments: { id: string; receipt_no: string; method: PayMethod; amount: number; received_date: string; status: PayStatus }[];
  balance: number;
}

export default function CustomerReceivable() {
  const { customerId } = useParams<{ customerId: string }>();
  const { can } = useAuth();
  const { data, loading, error } = useApi<Detail>(`/collections/receivables/${customerId}`);
  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Skeleton rows={6} />;
  if (!data) return null;
  const { customer: c, invoices, payments, balance } = data;
  const over = c.credit_limit != null && balance > c.credit_limit;

  return (
    <>
      <Link href="/receivables" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All receivables</Link>
      <PageHeader title={c.name} subtitle={[c.code, c.area, c.payment_terms].filter(Boolean).join(" · ")}
        actions={can("finance", "logistics") && invoices.length > 0 &&
          <Link href={`/payments/new?customer=${c.id}`}><Button>Record payment</Button></Link>} />

      <div className="panel mb-6 grid gap-4 p-5 sm:grid-cols-3">
        {[
          ["Balance owed", <b key="b" className="font-serif text-xl tabular-nums">{peso(balance)}</b>],
          ["Credit limit", c.credit_limit != null ? peso(c.credit_limit) : "No limit set"],
          ["Credit status", over ? <span key="s" className="text-red-600">Over the limit by {peso(balance - (c.credit_limit ?? 0))}</span> : "Within limit"],
        ].map(([k, v]) => <div key={String(k)}><div className="mb-1 text-sm text-ink-soft">{k}</div><div className="text-sm font-bold">{v}</div></div>)}
      </div>

      <section className="panel mb-6 overflow-x-auto">
        <h2 className="border-b border-line px-5 py-4 font-serif text-lg font-bold">Unpaid invoices</h2>
        {!invoices.length ? <p className="px-5 py-8 text-sm text-ink-soft">This customer has no unpaid invoices.</p> : (
          <table className="w-full min-w-[840px]">
            <thead className="border-b border-line"><tr>
              <th className="th">Invoice</th><th className="th">Status</th><th className="th">Due</th>
              <th className="th text-right">Total</th><th className="th text-right">Paid</th><th className="th text-right">Credited</th><th className="th text-right">Balance</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td className="td"><Link href={`/invoices/${i.id}`} className="font-bold text-teal-700 hover:underline">{i.invoice_no}</Link>
                    <div className="text-xs text-ink-soft">{i.so_no}</div></td>
                  <td className="td"><InvBadge status={i.status} /></td>
                  <td className="td text-sm">{i.due_date ? day(i.due_date) : "On receipt"}
                    {i.days_overdue > 0 && <div className="text-xs font-bold text-red-600">{i.days_overdue} days overdue</div>}</td>
                  <td className="td text-right tabular-nums">{peso(i.total)}</td>
                  <td className="td text-right tabular-nums text-ink-soft">{peso(i.paid)}</td>
                  <td className="td text-right tabular-nums text-ink-soft">{i.credited ? peso(i.credited) : "—"}</td>
                  <td className="td text-right font-bold tabular-nums">{peso(i.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <h2 className="border-b border-line px-5 py-4 font-serif text-lg font-bold">Recent payments</h2>
        {!payments.length ? <p className="px-5 py-8 text-sm text-ink-soft">No payments recorded yet.</p> : (
          <ul className="divide-y divide-line">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div><Link href={`/payments/${p.id}`} className="font-bold text-teal-700 hover:underline">{p.receipt_no}</Link>
                  <div className="text-xs text-ink-soft">{methodLabel[p.method]} · {day(p.received_date)}</div></div>
                <div className="flex items-center gap-3"><PayBadge status={p.status} /><b className="tabular-nums">{peso(p.amount)}</b></div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
