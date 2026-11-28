"use client";
import { ArrowLeftRight, PackagePlus, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { StockMode, StockModal } from "@/components/StockModal";
import { Badge, Button, Empty, ErrorNote, PageHeader, Qty, Select, Skeleton, Input } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Row {
  product_id: string; sku: string; name: string; category: string | null; pcs_per_pack: number; packs_per_box: number;
  reorder_level_pcs: number; location_id: string; location_name: string; location_type: string; qty_pcs: number;
}

export default function InventoryPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [location, setLocation] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [modal, setModal] = useState<{ mode: StockMode; row?: Row } | null>(null);

  const qs = new URLSearchParams();
  if (search) qs.set("search", search);
  if (location) qs.set("locationId", location);
  if (lowOnly) qs.set("lowOnly", "true");
  const balances = useApi<{ items: Row[] }>(`/inventory/balances?${qs}`);
  const locations = useApi<{ items: { id: string; name: string }[] }>("/locations");
  const canPost = can("warehouse");

  return (
    <>
      <PageHeader
        title="Stock on hand"
        subtitle="Every quantity is kept in pieces, so counts agree whichever unit a department works in."
        actions={canPost && <>
          <Button onClick={() => setModal({ mode: "receive" })}><PackagePlus className="h-4 w-4" />Receive stock</Button>
          <Button variant="ghost" onClick={() => setModal({ mode: "transfer" })}><ArrowLeftRight className="h-4 w-4" />Transfer</Button>
          <Button variant="ghost" onClick={() => setModal({ mode: "adjust" })}><SlidersHorizontal className="h-4 w-4" />Adjust</Button>
        </>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input className="max-w-xs" placeholder="Search by SKU or name" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search stock" />
        <Select className="max-w-[14rem]" value={location} onChange={(e) => setLocation(e.target.value)} aria-label="Filter by location">
          <option value="">All locations</option>
          {locations.data?.items.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm font-bold">
          <input type="checkbox" className="h-4 w-4 accent-teal" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
          Only low stock
        </label>
      </div>

      <div className="panel overflow-x-auto">
        {balances.error ? <div className="p-4"><ErrorNote message={balances.error} /></div>
          : balances.loading && !balances.data ? <Skeleton />
          : !balances.data?.items.length ? <Empty title="No stock found" hint={canPost ? "Receive your first delivery to see it here." : "Adjust the filters to see more."} />
          : (
            <table className="w-full min-w-[720px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Product</th><th className="th">Location</th><th className="th">On hand</th><th className="th">Status</th>
                {canPost && <th className="th"><span className="sr-only">Actions</span></th>}
              </tr></thead>
              <tbody className="divide-y divide-line">
                {balances.data.items.map((r) => {
                  const out = r.qty_pcs === 0;
                  const low = !out && r.reorder_level_pcs > 0 && r.qty_pcs <= r.reorder_level_pcs;
                  return (
                    <tr key={r.product_id + r.location_id} className="hover:bg-paper/60">
                      <td className="td"><div className="font-bold">{r.name}</div><div className="text-xs text-ink-soft">{r.sku}</div></td>
                      <td className="td">
                        {r.location_name}
                        {r.location_type === "VEHICLE" && <span className="ml-2"><Badge tone="warn">Vehicle</Badge></span>}
                      </td>
                      <td className="td"><Qty pcs={r.qty_pcs} packaging={r} tone={out ? "out" : low ? "low" : "ink"} /></td>
                      <td className="td">{out ? <Badge tone="bad">Out of stock</Badge> : low ? <Badge tone="warn">Reorder soon</Badge> : <Badge tone="good">In stock</Badge>}</td>
                      {canPost && <td className="td text-right">
                        <button className="text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ mode: "adjust", row: r })}>Adjust</button>
                      </td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </div>

      {modal && (
        <StockModal mode={modal.mode} productId={modal.row?.product_id} locationId={modal.row?.location_id}
          onClose={() => setModal(null)} onDone={() => { setModal(null); balances.reload(); }} />
      )}
    </>
  );
}
