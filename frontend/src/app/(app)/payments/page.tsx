"use client";
import Link from "next/link";
import { useState } from "react";
import { PayBadge, PayMethod, PayStatus, methodLabel } from "@/components/StatusBadges";
import { Button, Empty, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";
import { peso } from "@/lib/units";

interface Row {
  id: string; receipt_no: string; method: PayMethod; amount: number; status: PayStatus; received_date: string; reference_no: string | null;
  customer_name: string; trip_no: string | null; received_by_name: string; invoice_count: number;
}
const PAGE = 20;

export default function PaymentsPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const [method, setMethod] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (status) qs.set("status", status);
  if (method) qs.set("method", method);
  if (search) qs.set("search", search);
  const { data, loading, error } = useApi<{ items: Row[]; total: number }>(`/collections/payments?${qs}`);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));

  return (
    <>
      <PageHeader title="Payments" subtitle="Every payment received, with who collected it and which invoices it settled."
        actions={can("finance", "logistics") && <Link href="/payments/new"><Button>Record payment</Button></Link>} />
      <div className="mb-4 flex flex-wrap gap-3">
        <Input className="max-w-xs" placeholder="Search receipt, customer or reference" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} aria-label="Search payments" />
        <Select className="max-w-[12rem]" value={method} onChange={(e) => { setMethod(e.target.value); setPage(0); }} aria-label="Filter by method">
          <option value="">All methods</option><option value="CASH">Cash</option><option value="CHEQUE">Cheque</option><option value="BANK_TRANSFER">Bank transfer</option>
        </Select>
        <Select className="max-w-[12rem]" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Filter by status">
          <option value="">All statuses</option><option value="POSTED">Posted</option><option value="VOID">Void</option>
        </Select>
      </div>
      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div>
          : loading && !data ? <Skeleton />
          : !data?.items.length ? <Empty title="No payments yet" hint="Payments appear here once they are recorded." />
          : (
            <table className="w-full min-w-[860px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Receipt</th><th className="th">Customer</th><th className="th">Method</th><th className="th">Collected by</th>
                <th className="th">Status</th><th className="th text-right">Amount</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.items.map((p) => (
                  <tr key={p.id} className={p.status === "VOID" ? "bg-paper/50 text-ink-soft" : "hover:bg-paper/60"}>
                    <td className="td"><Link href={`/payments/${p.id}`} className="font-bold text-teal-700 hover:underline">{p.receipt_no}</Link>
                      <div className="text-xs text-ink-soft">{day(p.received_date)} · {p.invoice_count} {p.invoice_count === 1 ? "invoice" : "invoices"}</div></td>
                    <td className="td">{p.customer_name}</td>
                    <td className="td text-sm">{methodLabel[p.method]}{p.reference_no && <div className="text-xs text-ink-soft">{p.reference_no}</div>}</td>
                    <td className="td text-sm">{p.received_by_name}{p.trip_no && <div className="text-xs text-ink-soft">on {p.trip_no}</div>}</td>
                    <td className="td"><PayBadge status={p.status} /></td>
                    <td className="td text-right font-bold tabular-nums">{peso(p.amount)}</td>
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
