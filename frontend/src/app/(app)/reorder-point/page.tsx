"use client";
import Link from "next/link";
import { Empty, ErrorNote, PageHeader, Qty, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { nf } from "@/lib/units";

interface Low { id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; reorder_level_pcs: number; on_hand_pcs: number }

export default function ReorderPoint() {
  const { data, loading, error } = useApi<{ low_stock_count: number; low_stock: Low[] }>("/inventory/summary");
  return (
    <>
      <PageHeader title="Reorder Point" subtitle="Products at or below their reorder level. Set the level on each product, then raise a purchase request."
        actions={<Link href="/docs/purchase-request" className="rounded-lg border border-line bg-white px-4 py-2 text-sm font-bold hover:bg-paper">Purchase Request</Link>} />
      {error && <ErrorNote message={error} />}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.low_stock.length ? <Empty title="Nothing is below its reorder level" /> : (
          <table className="w-full min-w-[560px]">
            <thead className="border-b border-line"><tr><th className="th">Product</th><th className="th">Reorder at</th><th className="th">On hand</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.low_stock.map((p) => (
                <tr key={p.id}><td className="td"><div className="font-bold">{p.name}</div><div className="text-xs text-ink-soft">{p.sku}</div></td>
                  <td className="td tabular-nums">{nf.format(p.reorder_level_pcs)} PCS</td>
                  <td className="td"><Qty pcs={p.on_hand_pcs} packaging={p} tone={p.on_hand_pcs === 0 ? "out" : "low"} /></td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && data.low_stock_count > data.low_stock.length && <p className="mt-3 text-xs text-ink-soft">Showing {data.low_stock.length} of {data.low_stock_count}. Open Physical Onhand for the full list.</p>}
    </>
  );
}
