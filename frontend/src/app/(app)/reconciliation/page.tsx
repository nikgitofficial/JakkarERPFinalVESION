"use client";
import Link from "next/link";
import { useState } from "react";
import { TripBadge, TripStatus } from "@/components/TripBadge";
import { Empty, ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { day } from "@/lib/dates";
import { dt } from "@/lib/units";

interface Row {
  id: string; trip_no: string; trip_date: string; status: TripStatus; route_name: string; vehicle_name: string | null;
  driver_name: string | null; bookings: number; delivered: number; closed_at: string | null;
}

export default function ReconciliationPage() {
  const [tab, setTab] = useState<"OPEN" | "CLOSED">("OPEN");
  const { data, loading, error } = useApi<{ items: Row[] }>(`/reconciliation/trips?status=${tab}`);
  return (
    <>
      <PageHeader title="Trip reconciliation" subtitle="When a trip comes back, check that every piece and every peso is accounted for before it is closed." />
      <div role="tablist" aria-label="Trips" className="mb-4 flex gap-2">
        {([["OPEN", "On the road or to reconcile"], ["CLOSED", "Closed"]] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`rounded-lg px-4 py-2 text-sm font-bold ${tab === k ? "bg-navy text-white" : "border border-line bg-white hover:bg-paper"}`}>{label}</button>
        ))}
      </div>
      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div>
          : loading && !data ? <Skeleton />
          : !data?.items.length ? <Empty title={tab === "OPEN" ? "No trips waiting" : "No closed trips yet"} hint={tab === "OPEN" ? "A trip appears here once it is dispatched." : undefined} />
          : (
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Trip</th><th className="th">Route</th><th className="th">Vehicle</th><th className="th">Deliveries</th><th className="th">{tab === "OPEN" ? "Status" : "Closed"}</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.items.map((t) => (
                  <tr key={t.id} className="hover:bg-paper/60">
                    <td className="td"><Link href={`/reconciliation/${t.id}`} className="font-bold text-teal-700 hover:underline">{t.trip_no}</Link>
                      <div className="text-xs text-ink-soft">{day(t.trip_date)}</div></td>
                    <td className="td">{t.route_name}</td>
                    <td className="td text-sm">{t.vehicle_name ?? "—"}{t.driver_name && <div className="text-xs text-ink-soft">{t.driver_name}</div>}</td>
                    <td className="td tabular-nums">{t.delivered} of {t.bookings}</td>
                    <td className="td">{tab === "OPEN" ? <TripBadge status={t.status} /> : <span className="text-sm">{t.closed_at ? dt(t.closed_at) : "—"}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
    </>
  );
}
