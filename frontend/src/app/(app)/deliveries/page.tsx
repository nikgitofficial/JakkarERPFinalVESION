"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge, Empty, ErrorNote, Input, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { dt, peso } from "@/lib/units";

interface Row {
  id: string; delivery_no: string; status: "COMPLETE" | "PARTIAL" | "UNDELIVERED"; confirmed_at: string; received_by_name: string | null;
  so_id: string; so_no: string; customer_name: string; salesman_name: string | null; invoice_id: string | null; invoice_no: string | null; invoice_total: number | null;
}
const tone = { COMPLETE: "good", PARTIAL: "warn", UNDELIVERED: "bad" } as const;

export default function DeliveriesPage() {
  const [search, setSearch] = useState("");
  const { data, loading, error } = useApi<{ items: Row[] }>(`/delivery/history${search ? `?search=${encodeURIComponent(search)}` : ""}`);
  return (
    <>
      <PageHeader title="Deliveries" subtitle="Bookings marked DR on the picklist. Each delivered booking has its invoice, already posted to the journal." />
      <Input className="mb-4 max-w-xs" placeholder="Search DR, booking or customer" aria-label="Search deliveries" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div> : loading && !data ? <Skeleton />
          : !data?.items.length ? <Empty title="No deliveries yet" hint="Press DR on a picklist to record one." /> : (
          <table className="w-full min-w-[760px]">
            <thead className="border-b border-line"><tr><th className="th">DR no.</th><th className="th">Booking</th><th className="th">Customer</th><th className="th">Salesman</th><th className="th">Delivered</th><th className="th">Invoice</th><th className="th">Status</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((d) => (
                <tr key={d.id} className="hover:bg-paper/60">
                  <td className="td font-bold">{d.delivery_no}</td>
                  <td className="td"><Link href={`/sales/${d.so_id}`} className="text-teal-700 hover:underline">{d.so_no}</Link></td>
                  <td className="td text-sm">{d.customer_name}<div className="text-xs text-ink-soft">Received by {d.received_by_name ?? "—"}</div></td>
                  <td className="td text-sm">{d.salesman_name ?? "—"}</td>
                  <td className="td text-sm">{dt(d.confirmed_at)}</td>
                  <td className="td text-sm">{d.invoice_id ? <Link href={`/invoices/${d.invoice_id}`} className="font-bold text-teal-700 hover:underline">{d.invoice_no}</Link> : "—"}{d.invoice_total != null && <div className="text-xs text-ink-soft tabular-nums">{peso(d.invoice_total)}</div>}</td>
                  <td className="td"><Badge tone={tone[d.status]}>{d.status[0] + d.status.slice(1).toLowerCase()}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
