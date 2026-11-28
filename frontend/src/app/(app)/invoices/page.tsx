"use client";
import Link from "next/link";
import { useState } from "react";
import { InvBadge, type InvStatus } from "@/components/StatusBadges";
import { Button, Empty, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { day } from "@/lib/dates";
import { dt, peso } from "@/lib/units";

interface Row {
  id: string; invoice_no: string; status: InvStatus; total: number; paid: number; credited: number; issued_at: string; due_date: string | null;
  customer_name: string; so_no: string | null; trip_no: string | null; van_sale?: boolean;
}
const PAGE = 20;

export default function InvoicesPage() {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (status) qs.set("status", status);
  if (search) qs.set("search", search);
  const { data, loading, error } = useApi<{ items: Row[]; total: number }>(`/invoices?${qs}`);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));

  return (
    <>
      <PageHeader title="Invoices" subtitle="Billed from what the customer actually received, at the booked price. The unpaid balance is the customer's receivable." />
      <div className="mb-4 flex flex-wrap gap-3">
        <Input className="max-w-xs" placeholder="Search invoice, booking or customer" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} aria-label="Search invoices" />
        <Select className="max-w-[13rem]" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Filter by status">
          <option value="">All statuses</option><option value="OPEN">Open</option><option value="PARTIAL">Partly paid</option><option value="PAID">Paid</option><option value="CREDITED">Credited</option><option value="VOID">Void</option>
        </Select>
      </div>
      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div>
          : loading && !data ? <Skeleton />
          : !data?.items.length ? <Empty title="No invoices yet" hint="An invoice is created when a delivery is confirmed." />
          : (
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Invoice</th><th className="th">Customer</th><th className="th">Status</th><th className="th">Due</th><th className="th text-right">Total</th><th className="th text-right">Balance</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.items.map((i) => (
                  <tr key={i.id} className="hover:bg-paper/60">
                    <td className="td"><Link href={`/invoices/${i.id}`} className="font-bold text-teal-700 hover:underline">{i.invoice_no}</Link>
                      <div className="text-xs text-ink-soft">{i.van_sale ? "Van sale" : `${i.so_no} · ${i.trip_no}`} · {dt(i.issued_at)}</div></td>
                    <td className="td">{i.customer_name}</td>
                    <td className="td"><InvBadge status={i.status} /></td>
                    <td className="td text-sm text-ink-soft">{i.due_date ? day(i.due_date) : "On receipt"}</td>
                    <td className="td text-right tabular-nums">{peso(i.total)}</td>
                    <td className="td text-right font-bold tabular-nums">{peso(Math.round((i.total - i.paid - i.credited) * 100) / 100)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {data && data.total > PAGE && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-ink-soft">Page {page + 1} of {pages}</span>
          <div className="flex gap-2">
            <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      )}
    </>
  );
}
