"use client";
import Link from "next/link";
import { useState } from "react";
import { Empty, ErrorNote, Input, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { dt, peso } from "@/lib/units";

interface Row { id: string; return_no: string; reason: string; created_at: string; credit_amount: number; po_id: string; po_no: string; supplier_name: string; created_by_name: string; lines: { sku: string; name: string; unit: string; qty: number }[] }

export default function PurchaseReturnsPage() {
  const [search, setSearch] = useState("");
  const { data, loading, error } = useApi<{ items: Row[] }>(`/purchasing/returns${search ? `?search=${encodeURIComponent(search)}` : ""}`);
  return (
    <>
      <PageHeader title="Purchase returns" subtitle="Goods sent back to vendors, each tied to its purchase order. To start one, open the purchase order and press Return goods." />
      <Input className="mb-4 max-w-xs" placeholder="Search return, PO or vendor" aria-label="Search returns" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div> : loading && !data ? <Skeleton />
          : !data?.items.length ? <Empty title="No purchase returns yet" /> : (
          <table className="w-full min-w-[760px]">
            <thead className="border-b border-line"><tr><th className="th">Return</th><th className="th">Purchase order</th><th className="th">Vendor</th><th className="th">Items</th><th className="th">Reason</th><th className="th text-right">Vendor credit</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((r) => (
                <tr key={r.id} className="hover:bg-paper/60">
                  <td className="td font-bold">{r.return_no}<div className="text-xs font-normal text-ink-soft">{dt(r.created_at)} · {r.created_by_name}</div></td>
                  <td className="td"><Link href={`/purchasing/${r.po_id}`} className="font-bold text-teal-700 hover:underline">{r.po_no}</Link></td>
                  <td className="td text-sm">{r.supplier_name}</td>
                  <td className="td text-sm">{r.lines.map((l) => `${l.qty} ${l.unit} ${l.name}`).join(", ")}</td>
                  <td className="td text-sm text-ink-soft">{r.reason}</td>
                  <td className="td text-right tabular-nums">{r.credit_amount > 0 ? peso(r.credit_amount) : "Not billed yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
