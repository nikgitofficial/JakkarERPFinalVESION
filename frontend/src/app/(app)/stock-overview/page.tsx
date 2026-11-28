"use client";
import { AlertTriangle, Truck, Warehouse } from "lucide-react";
import Link from "next/link";
import { Empty, ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { peso } from "@/lib/units";

interface Ops { id: string; rec_process: number; rec_waiting: number; rec_late: number; rec_back: number; del_process: number; del_waiting: number; del_late: number; del_back: number; counts_open: number; scrap_draft: number }
interface Ov { id: string; code: string; name: string; type: "WAREHOUSE" | "VEHICLE"; products: number; qty_pcs: number; low: number; value: number }

export default function StockOverviewPage() {
  const { data, loading, error } = useApi<{ items: Ov[] }>("/stock/overview");
  const ops = useApi<{ items: (Ops & { name: string })[] }>("/stock/overview-operations");
  return (
    <>
      <PageHeader title="Inventory Overview" subtitle="Where your stock sits right now. Open a card for the full count."
        actions={<Link href="/reports?report=forecast" className="text-sm font-bold text-teal-700 hover:underline">Forecasted inventory</Link>} />
      {error && <ErrorNote message={error} />}
      {ops.data?.items.length ? (
        <section aria-label="Operations" className="mb-8 space-y-4">
          {ops.data.items.map((o) => (
            <div key={o.id} className="panel p-5">
              <h2 className="font-bold">{o.name}</h2>
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                <OpCard title="Receipts" href="/purchasing?view=po" cells={[["To process", o.rec_process, ""], ["Waiting", o.rec_waiting, "text-ink-soft"], ["Late", o.rec_late, "text-van"], ["Back orders", o.rec_back, "text-warehouse"]]} />
                <OpCard title="Deliveries" href="/picklist" cells={[["To process", o.del_process, ""], ["Waiting", o.del_waiting, "text-ink-soft"], ["Late", o.del_late, "text-van"], ["Back orders", o.del_back, "text-warehouse"]]} />
              </div>
              {(o.counts_open > 0 || o.scrap_draft > 0) && <p className="mt-3 text-sm text-ink-soft">
                {o.counts_open > 0 && <Link href="/counts" className="mr-4 font-bold text-teal-700 hover:underline">{o.counts_open} count{o.counts_open > 1 ? "s" : ""} in progress</Link>}
                {o.scrap_draft > 0 && <Link href="/scrap" className="font-bold text-teal-700 hover:underline">{o.scrap_draft} scrap draft{o.scrap_draft > 1 ? "s" : ""}</Link>}</p>}
            </div>))}
        </section>) : null}
      {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No warehouses or trucks yet" /> : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.items.map((l) => { const Icon = l.type === "WAREHOUSE" ? Warehouse : Truck; return (
            <li key={l.id}><Link href={`/reports?report=inventory&location=${l.id}`} className="panel block p-5 hover:border-teal-300">
              <div className="flex items-center gap-3"><Icon className="h-6 w-6 text-warehouse" aria-hidden /><div><div className="font-bold">{l.name}</div><div className="text-xs text-ink-soft">{l.code} · {l.type === "WAREHOUSE" ? "Warehouse" : "Truck"}</div></div></div>
              <dl className="mt-4 grid grid-cols-3 gap-2 text-sm">
                <div><dt className="text-ink-soft">Items</dt><dd className="text-lg font-bold tabular-nums">{l.products}</dd></div>
                <div><dt className="text-ink-soft">PCS</dt><dd className="text-lg font-bold tabular-nums">{l.qty_pcs.toLocaleString()}</dd></div>
                <div><dt className="text-ink-soft">Value</dt><dd className="text-lg font-bold tabular-nums">{peso(l.value)}</dd></div>
              </dl>
              {l.low > 0 && <div className="mt-3 flex items-center gap-2 text-sm font-bold text-van"><AlertTriangle className="h-4 w-4" aria-hidden />{l.low} at or below reorder level</div>}
            </Link></li>); })}
        </ul>
      )}
    </>
  );
}

function OpCard({ title, href, cells }: { title: string; href: string; cells: [string, number, string][] }) {
  return (
    <Link href={href} className="block rounded-md border border-line p-4 hover:border-teal-300">
      <div className="text-sm font-bold text-ink-soft">{title}</div>
      <dl className="mt-2 grid grid-cols-4 gap-2 text-sm">
        {cells.map(([k, n, c]) => <div key={k}><dt className="text-xs text-ink-soft">{k}</dt><dd className={`text-xl font-bold tabular-nums ${n > 0 ? c : "text-ink-soft"}`}>{n}</dd></div>)}
      </dl>
    </Link>
  );
}
