"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Input, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { peso } from "@/lib/units";

interface Row {
  customer_id: string; code: string; name: string; area: string | null; credit_limit: number | null; open_invoices: number;
  balance: number; current_amt: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number;
}

const cell = (n: number, bad = false) =>
  n ? <span className={bad ? "font-bold text-red-600" : ""}>{peso(n)}</span> : <span className="text-ink-faint">—</span>;

export default function ReceivablesPage() {
  const { can } = useAuth();
  const { data, loading, error } = useApi<{ items: Row[] }>("/collections/receivables");
  const [search, setSearch] = useState("");
  const all = data?.items ?? [];
  const q = search.trim().toLowerCase();
  const items = all.filter((r) => !q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q));
  const sum = (f: (r: Row) => number) => all.reduce((s, r) => s + f(r), 0);
  const total = sum((r) => r.balance);
  const overdue = sum((r) => r.d1_30 + r.d31_60 + r.d61_90 + r.d90_plus);
  const over60 = sum((r) => r.d61_90 + r.d90_plus);

  return (
    <>
      <PageHeader title="Receivables" subtitle="What customers owe, aged by how long past due. An invoice with no due date is due on receipt."
        actions={can("finance", "logistics") && <Link href="/payments/new"><Button>Record payment</Button></Link>} />

      {error ? <ErrorNote message={error} />
        : loading && !data ? <div className="panel"><Skeleton rows={4} /></div>
        : (
          <>
            <div className="panel mb-6 grid divide-y divide-line sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              {[
                ["Total receivables", peso(total), "text-finance"],
                ["Past due", peso(overdue), overdue ? "text-van" : "text-logistics"],
                ["Over 60 days", peso(over60), over60 ? "text-red-600" : "text-logistics"],
                ["Customers owing", String(all.length), "text-ink"],
              ].map(([k, v, c]) => (
                <div key={k} className="p-5">
                  <div className="text-sm text-ink-soft">{k}</div>
                  <div className={`mt-1 font-serif text-3xl font-bold tabular-nums ${c}`}>{v}</div>
                </div>
              ))}
            </div>

            <Input className="mb-4 max-w-xs" placeholder="Search customer" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search customers" />
            <div className="panel overflow-x-auto">
              {!items.length ? <Empty title={all.length ? "No customers match" : "Nothing is owed"} hint={all.length ? undefined : "Unpaid invoices will appear here."} />
                : (
                  <table className="w-full min-w-[980px]">
                    <thead className="border-b border-line"><tr>
                      <th className="th">Customer</th><th className="th text-right">Current</th><th className="th text-right">1–30 days</th>
                      <th className="th text-right">31–60</th><th className="th text-right">61–90</th><th className="th text-right">Over 90</th>
                      <th className="th text-right">Balance</th>
                    </tr></thead>
                    <tbody className="divide-y divide-line">
                      {items.map((r) => (
                        <tr key={r.customer_id} className="hover:bg-paper/60">
                          <td className="td">
                            <Link href={`/receivables/${r.customer_id}`} className="font-bold text-teal-700 hover:underline">{r.name}</Link>
                            <div className="text-xs text-ink-soft">{r.code} · {r.open_invoices} open {r.open_invoices === 1 ? "invoice" : "invoices"}
                              {r.credit_limit != null && r.balance > r.credit_limit && <span className="ml-2"><Badge tone="bad">Over credit limit</Badge></span>}</div>
                          </td>
                          <td className="td text-right tabular-nums">{cell(r.current_amt)}</td>
                          <td className="td text-right tabular-nums">{cell(r.d1_30)}</td>
                          <td className="td text-right tabular-nums">{cell(r.d31_60)}</td>
                          <td className="td text-right tabular-nums">{cell(r.d61_90, true)}</td>
                          <td className="td text-right tabular-nums">{cell(r.d90_plus, true)}</td>
                          <td className="td text-right font-bold tabular-nums">{peso(r.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
            </div>
          </>
        )}
    </>
  );
}
