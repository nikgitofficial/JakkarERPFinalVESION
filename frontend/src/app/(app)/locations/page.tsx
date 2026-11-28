"use client";
import Link from "next/link";
import { Badge, Empty, ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";

interface Ov { id: string; code: string; name: string; type: "WAREHOUSE" | "VEHICLE"; qty_pcs: number; products: number }

export default function LocationsPage() {
  const { data, loading, error } = useApi<{ items: Ov[] }>("/stock/overview");
  return (
    <>
      <PageHeader title="Locations" subtitle="Every warehouse and truck that holds stock."
        actions={<span className="flex gap-4 text-sm font-bold text-teal-700"><Link href="/setup/warehouse" className="hover:underline">Manage warehouses</Link><Link href="/setup/truck-profile" className="hover:underline">Manage trucks</Link></span>} />
      {error && <ErrorNote message={error} />}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No locations yet" hint="Add a warehouse under Setup." /> : (
          <table className="w-full min-w-[520px]"><thead className="border-b border-line"><tr><th className="th">Code</th><th className="th">Name</th><th className="th">Type</th><th className="th">Items in stock</th><th className="th">Total PCS</th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((l) => (
              <tr key={l.id}><td className="td font-bold">{l.code}</td><td className="td">{l.name}</td>
                <td className="td"><Badge tone={l.type === "WAREHOUSE" ? "info" : "warn"}>{l.type === "WAREHOUSE" ? "Warehouse" : "Truck"}</Badge></td>
                <td className="td tabular-nums">{l.products}</td><td className="td tabular-nums">{l.qty_pcs.toLocaleString()}</td></tr>))}</tbody></table>
        )}
      </div>
    </>
  );
}
