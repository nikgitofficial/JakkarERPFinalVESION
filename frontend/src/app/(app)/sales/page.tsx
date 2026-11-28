"use client";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useState } from "react";
import { SoBadge, SoStatus } from "@/components/SoBadge";
import { Button, Empty, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt, peso } from "@/lib/units";

interface Order {
  id: string; so_no: string; status: SoStatus; customer_name: string; area: string | null;
  requested_date: string | null; created_at: string; line_count: number; total: number;
}
const PAGE = 20;

export default function SalesPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (status) qs.set("status", status);
  if (search) qs.set("search", search);
  const orders = useApi<{ items: Order[]; total: number }>(`/sales/orders?${qs}`);
  const pages = Math.max(1, Math.ceil((orders.data?.total ?? 0) / PAGE));

  return (
    <>
      <PageHeader title="Bookings" subtitle="Customer orders from first draft to approval. Approved bookings are released to route planning."
        actions={can("sales") && <Link href="/sales/new"><Button><Plus className="h-4 w-4" />New booking</Button></Link>} />
      <div className="mb-4 flex flex-wrap gap-3">
        <Input className="max-w-xs" placeholder="Search booking number or customer" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} aria-label="Search bookings" />
        <Select className="max-w-[13rem]" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Filter by status">
          <option value="">All statuses</option>
          <option value="DRAFT">Draft</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option>
        </Select>
      </div>
      <div className="panel overflow-x-auto">
        {orders.error ? <div className="p-4"><ErrorNote message={orders.error} /></div>
          : orders.loading && !orders.data ? <Skeleton />
          : !orders.data?.items.length ? <Empty title="No bookings yet" hint={can("sales") ? "Start a booking when a customer places an order." : undefined} />
          : (
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Booking</th><th className="th">Customer</th><th className="th">Status</th><th className="th">Requested for</th><th className="th text-right">Total</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {orders.data.items.map((o) => (
                  <tr key={o.id} className="hover:bg-paper/60">
                    <td className="td"><Link href={`/sales/${o.id}`} className="font-bold text-teal-700 hover:underline">{o.so_no}</Link>
                      <div className="text-xs text-ink-soft">{o.line_count} {o.line_count === 1 ? "item" : "items"} · {dt(o.created_at)}</div></td>
                    <td className="td">{o.customer_name}{o.area && <div className="text-xs text-ink-soft">{o.area}</div>}</td>
                    <td className="td"><SoBadge status={o.status} /></td>
                    <td className="td text-sm text-ink-soft">{o.requested_date ? new Date(o.requested_date).toLocaleDateString("en-PH", { dateStyle: "medium" }) : "Not set"}</td>
                    <td className="td text-right font-bold tabular-nums">{peso(o.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {orders.data && orders.data.total > PAGE && (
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
