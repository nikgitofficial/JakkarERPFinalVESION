"use client";
import Link from "next/link";
import { useState } from "react";
import { ReturnKind, ReturnKindBadge } from "@/components/StatusBadges";
import { Button, Empty, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt, nf } from "@/lib/units";

interface Row {
  id: string; return_no: string; kind: ReturnKind; reason: string; created_at: string; trip_no: string | null; invoice_no: string | null;
  customer_name: string | null; created_by_name: string; total_pcs: number; loss_pcs: number;
}
const PAGE = 20;

export default function ReturnsPage() {
  const { can } = useAuth();
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (kind) qs.set("kind", kind);
  if (search) qs.set("search", search);
  const { data, loading, error } = useApi<{ items: Row[]; total: number }>(`/returns?${qs}`);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));

  return (
    <>
      <PageHeader title="Returns" subtitle="Goods that come back from the road or from customers, and stock that is written off. Every one is a permanent record."
        actions={<>
          {can("warehouse", "logistics") && <>
            <Link href="/returns/new?kind=truck"><Button>Goods back on truck</Button></Link>
            <Link href="/returns/new?kind=customer"><Button variant="ghost">Customer return</Button></Link>
          </>}
          {can("warehouse", "management") && <Link href="/returns/new?kind=write-off"><Button variant="ghost">Write off stock</Button></Link>}
        </>} />
      <div className="mb-4 flex flex-wrap gap-3">
        <Input className="max-w-xs" placeholder="Search return, trip, invoice or customer" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} aria-label="Search returns" />
        <Select className="max-w-[14rem]" value={kind} onChange={(e) => { setKind(e.target.value); setPage(0); }} aria-label="Filter by type">
          <option value="">All types</option><option value="TRUCK_RETURN">Back on the truck</option>
          <option value="CUSTOMER_RETURN">Customer returns</option><option value="WRITE_OFF">Write-offs</option>
        </Select>
      </div>
      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div>
          : loading && !data ? <Skeleton />
          : !data?.items.length ? <Empty title="No returns recorded" hint="Returns appear here once goods come back or stock is written off." />
          : (
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Return</th><th className="th">Type</th><th className="th">Linked to</th><th className="th">Reason</th><th className="th text-right">Quantity</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.items.map((r) => (
                  <tr key={r.id} className="hover:bg-paper/60">
                    <td className="td"><Link href={`/returns/${r.id}`} className="font-bold text-teal-700 hover:underline">{r.return_no}</Link>
                      <div className="text-xs text-ink-soft">{dt(r.created_at)} · {r.created_by_name}</div></td>
                    <td className="td"><ReturnKindBadge kind={r.kind} /></td>
                    <td className="td text-sm">{r.trip_no ?? r.invoice_no ?? "Quarantine"}{r.customer_name && <div className="text-xs text-ink-soft">{r.customer_name}</div>}</td>
                    <td className="td max-w-xs truncate text-sm">{r.reason}</td>
                    <td className="td text-right tabular-nums">{nf.format(r.total_pcs)} PCS
                      {r.loss_pcs > 0 && <div className="text-xs font-bold text-red-600">{nf.format(r.loss_pcs)} not resaleable</div>}</td>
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
