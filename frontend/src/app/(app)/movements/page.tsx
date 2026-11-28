"use client";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { dt, nf } from "@/lib/units";

interface Movement {
  id: string; movement_type: "RECEIPT" | "ADJUSTMENT" | "TRANSFER" | "DELIVERY" | "RETURN" | "WRITE_OFF"; direction: "IN" | "OUT";
  entered_unit: string; entered_qty: number; pcs_per_unit: number; qty_pcs: number; balance_after: number;
  reference_no: string | null; reason: string | null; created_at: string;
  sku: string; product_name: string; location_name: string; user_name: string;
}
const PAGE = 25;
const label = { RECEIPT: "Receipt", ADJUSTMENT: "Adjustment", TRANSFER: "Transfer", DELIVERY: "Delivery", RETURN: "Return", WRITE_OFF: "Write-off" } as const;

export default function MovementsPage() {
  const [type, setType] = useState("");
  const [page, setPage] = useState(0);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (type) qs.set("type", type);
  const { data, loading, error } = useApi<{ items: Movement[]; total: number }>(`/inventory/movements?${qs}`);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));

  return (
    <>
      <PageHeader title="Stock movements" subtitle="A permanent record of every change. Mistakes are fixed with a new adjustment, never by editing history." />
      <Select className="mb-4 max-w-[14rem]" value={type} onChange={(e) => { setType(e.target.value); setPage(0); }} aria-label="Filter by type">
        <option value="">All movement types</option>
        <option value="RECEIPT">Receipts</option>
        <option value="ADJUSTMENT">Adjustments</option>
        <option value="TRANSFER">Transfers</option>
        <option value="DELIVERY">Deliveries</option>
        <option value="RETURN">Returns</option>
        <option value="WRITE_OFF">Write-offs</option>
      </Select>

      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div>
          : loading && !data ? <Skeleton rows={8} />
          : !data?.items.length ? <Empty title="No movements yet" hint="Receipts, adjustments and transfers will appear here." />
          : (
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-line"><tr>
                <th className="th">When</th><th className="th">Product</th><th className="th">Type</th><th className="th">Location</th>
                <th className="th text-right">Change</th><th className="th text-right">Balance after</th><th className="th">By</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.items.map((m) => {
                  const inn = m.direction === "IN";
                  return (
                    <tr key={m.id} className="hover:bg-paper/60">
                      <td className="td whitespace-nowrap text-ink-soft">{dt(m.created_at)}</td>
                      <td className="td"><div className="font-bold">{m.product_name}</div><div className="text-xs text-ink-soft">{m.sku}</div></td>
                      <td className="td">
                        <Badge tone={m.movement_type === "RECEIPT" ? "info" : m.movement_type === "TRANSFER" ? "neutral" : "warn"}>{label[m.movement_type]}</Badge>
                        {(m.reference_no || m.reason) && <div className="mt-1 max-w-[16rem] truncate text-xs text-ink-soft">{[m.reference_no, m.reason].filter(Boolean).join(" · ")}</div>}
                      </td>
                      <td className="td">{m.location_name}</td>
                      <td className="td text-right">
                        <span className={`inline-flex items-center gap-1 font-bold tabular-nums ${inn ? "text-logistics" : "text-red-600"}`}>
                          {inn ? <ArrowDownLeft className="h-4 w-4" aria-hidden /> : <ArrowUpRight className="h-4 w-4" aria-hidden />}
                          {inn ? "+" : "−"}{nf.format(m.entered_qty)} {m.entered_unit}
                        </span>
                        <div className="text-xs text-ink-soft tabular-nums">{nf.format(m.qty_pcs)} PCS</div>
                      </td>
                      <td className="td text-right tabular-nums">{nf.format(m.balance_after)} PCS</td>
                      <td className="td text-ink-soft">{m.user_name}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </div>

      {data && data.total > PAGE && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-ink-soft">Page {page + 1} of {pages} ({nf.format(data.total)} movements)</span>
          <div className="flex gap-2">
            <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      )}
    </>
  );
}
