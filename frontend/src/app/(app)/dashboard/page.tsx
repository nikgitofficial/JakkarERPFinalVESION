"use client";
import Link from "next/link";
import { SalesOverview } from "@/components/SalesOverview";
import { Badge, ErrorNote, PageHeader, Qty, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt, nf, peso } from "@/lib/units";

interface Summary {
  active_products: number; total_pcs: number; movements_today: number; low_stock_count: number;
  low_stock: { id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; reorder_level_pcs: number; on_hand_pcs: number }[];
  recent: { id: string; movement_type: string; direction: "IN" | "OUT"; entered_unit: string; entered_qty: number; created_at: string; sku: string; product_name: string; location_name: string }[];
}

interface Kpis {
  sales: { invoiced_mtd: number; credited_mtd: number; net_invoiced_mtd: number; collected_mtd: number; receivable: number; overdue: number };
  aging: Record<"current" | "d1_30" | "d31_60" | "d61_90" | "d90_plus", { amount: number; invoices: number }>;
  trips_today: Record<string, number>;
  orders: { drafts: number; awaiting_trip: number; awaiting_reconciliation: number };
  stock: { warehouse_value: number; quarantine_value: number; low_stock: number };
  fulfilment: { ordered_pcs: number; delivered_pcs: number; rate: number | null };
  returns: { returns_30d: number; credit_notes_30d: number };
  top_customers: { id: string; name: string; amount: number }[];
}

const agingLabels = [["current", "Not yet due"], ["d1_30", "1–30 days"], ["d31_60", "31–60 days"], ["d61_90", "61–90 days"], ["d90_plus", "Over 90 days"]] as const;

function Management({ k }: { k: Kpis }) {
  const maxAging = Math.max(1, ...agingLabels.map(([key]) => k.aging[key].amount));
  const tiles: [string, string, string, string?][] = [
    ["Invoiced this month", peso(k.sales.net_invoiced_mtd), "text-ink", k.sales.credited_mtd ? `after ${peso(k.sales.credited_mtd)} credited` : undefined],
    ["Collected this month", peso(k.sales.collected_mtd), "text-logistics"],
    ["Owed by customers", peso(k.sales.receivable), "text-warehouse", k.sales.overdue ? `${peso(k.sales.overdue)} overdue` : "Nothing overdue"],
    ["Delivered vs ordered (30 days)", k.fulfilment.rate == null ? "—" : `${Math.round(k.fulfilment.rate * 1000) / 10}%`, "text-ink", `${nf.format(k.fulfilment.delivered_pcs)} of ${nf.format(k.fulfilment.ordered_pcs)} PCS`],
  ];
  return (
    <div className="mb-6 space-y-6">
      <div className="panel grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4">
        {tiles.map(([label, value, tone, sub]) => (
          <div key={label} className="p-5">
            <div className="text-sm text-ink-soft">{label}</div>
            <div className={`mt-1 font-serif text-3xl font-bold tabular-nums ${tone}`}>{value}</div>
            {sub && <div className="mt-1 text-xs text-ink-soft">{sub}</div>}
          </div>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel p-5">
          <h2 className="font-serif text-lg font-bold">What customers owe, by age</h2>
          <ul className="mt-4 space-y-3">
            {agingLabels.map(([key, label]) => {
              const b = k.aging[key];
              return (
                <li key={key} className="text-sm">
                  <div className="mb-1 flex justify-between"><span>{label} <span className="text-ink-soft">· {b.invoices} {b.invoices === 1 ? "invoice" : "invoices"}</span></span><b className="tabular-nums">{peso(b.amount)}</b></div>
                  <div className="h-2 rounded-full bg-paper" aria-hidden><div className={`h-2 rounded-full ${key === "current" ? "bg-logistics" : key === "d1_30" ? "bg-van" : "bg-red-500"}`} style={{ width: `${(b.amount / maxAging) * 100}%` }} /></div>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="panel p-5">
          <h2 className="font-serif text-lg font-bold">Needs attention</h2>
          <ul className="mt-4 divide-y divide-line text-sm">
            {([
              ["Trips waiting to be reconciled", k.orders.awaiting_reconciliation, "/reconciliation"],
              ["Bookings approved, not on a trip", k.orders.awaiting_trip, "/sales"],
              ["Bookings waiting for approval", k.orders.drafts, "/sales"],
              ["Products below reorder level", k.stock.low_stock, "/inventory"],
              ["Returns in the last 30 days", k.returns.returns_30d, "/returns"],
              ["Credit notes in the last 30 days", k.returns.credit_notes_30d, "/credit-notes"],
            ] as const).map(([label, n, href]) => (
              <li key={label} className="flex items-center justify-between py-2.5">
                <Link href={href} className="hover:underline">{label}</Link>
                <Badge tone={n > 0 && label !== "Returns in the last 30 days" && label !== "Credit notes in the last 30 days" ? "warn" : "neutral"}>{n}</Badge>
              </li>
            ))}
            <li className="flex items-center justify-between py-2.5"><span>Stock value at warehouses</span><b className="tabular-nums">{peso(k.stock.warehouse_value)}</b></li>
            <li className="flex items-center justify-between py-2.5"><span>Stock held in quarantine</span><b className="tabular-nums">{peso(k.stock.quarantine_value)}</b></li>
          </ul>
        </section>
      </div>
      {k.top_customers.length > 0 && (
        <section className="panel">
          <h2 className="border-b border-line px-5 py-4 font-serif text-lg font-bold">Top customers this month</h2>
          <ul className="divide-y divide-line">
            {k.top_customers.map((c) => <li key={c.id} className="flex justify-between px-5 py-3 text-sm"><span className="font-bold">{c.name}</span><b className="tabular-nums">{peso(c.amount)}</b></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

const phases = [
  { code: "D1", name: "Multi-unit inventory", state: "Done", tone: "good" as const },
  { code: "D2", name: "Booking and sales order", state: "Done", tone: "good" as const },
  { code: "D3", name: "Route and trip", state: "Done", tone: "good" as const },
  { code: "D4", name: "Loading and truck inventory", state: "Done", tone: "good" as const },
  { code: "D5", name: "Delivery and invoice", state: "Done", tone: "good" as const },
  { code: "D6", name: "Collection and receivables", state: "Done", tone: "good" as const },
  { code: "D7", name: "Returns and reconciliation", state: "Done", tone: "good" as const },
];

export default function Dashboard() {
  const { user, can } = useAuth();
  const { data, loading, error } = useApi<Summary>("/inventory/summary");
  const showKpis = can("management", "finance");
  const kpis = useApi<Kpis>(showKpis ? "/reports/dashboard" : null);

  return (
    <>
      <PageHeader title={`Good day, ${user.name.split(" ")[0]}`} subtitle="Here is where your stock stands right now." />
      {can("management", "finance", "sales") && <SalesOverview />}
      {error && <ErrorNote message={error} />}
      {showKpis && (kpis.error ? <div className="mb-6"><ErrorNote message={kpis.error} /></div>
        : kpis.loading && !kpis.data ? <div className="panel mb-6"><Skeleton rows={3} /></div>
        : kpis.data ? <Management k={kpis.data} /> : null)}
      {loading && !data ? <div className="panel"><Skeleton rows={4} /></div> : data && (
        <div className="grid gap-6 xl:grid-cols-[1fr_22rem]">
          <div className="space-y-6">
            <div className="panel grid divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              {[
                ["Active products", nf.format(data.active_products), "text-ink"],
                ["Pieces in stock", nf.format(data.total_pcs), "text-warehouse"],
                ["Running low", nf.format(data.low_stock_count), data.low_stock_count ? "text-van" : "text-logistics"],
              ].map(([k, v, c]) => (
                <div key={k} className="p-5">
                  <div className="text-sm text-ink-soft">{k}</div>
                  <div className={`mt-1 font-serif text-4xl font-bold tabular-nums ${c}`}>{v}</div>
                </div>
              ))}
            </div>

            <section className="panel">
              <div className="flex items-center justify-between border-b border-line px-5 py-4">
                <h2 className="font-serif text-lg font-bold">Needs reordering</h2>
                <Link href="/inventory" className="text-sm font-bold text-teal-700 hover:underline">View all stock</Link>
              </div>
              {data.low_stock.length === 0
                ? <p className="px-5 py-8 text-sm text-ink-soft">Nothing is below its reorder level.</p>
                : <ul className="divide-y divide-line">
                    {data.low_stock.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                        <div><div className="font-bold">{p.name}</div><div className="text-xs text-ink-soft">{p.sku} · reorder at {nf.format(p.reorder_level_pcs)} PCS</div></div>
                        <Qty pcs={p.on_hand_pcs} packaging={p} tone={p.on_hand_pcs === 0 ? "out" : "low"} />
                      </li>
                    ))}
                  </ul>}
            </section>

            <section className="panel">
              <div className="flex items-center justify-between border-b border-line px-5 py-4">
                <h2 className="font-serif text-lg font-bold">Latest movements</h2>
                <span className="text-sm text-ink-soft">{data.movements_today} today</span>
              </div>
              {data.recent.length === 0
                ? <p className="px-5 py-8 text-sm text-ink-soft">No stock has moved yet.</p>
                : <ul className="divide-y divide-line">
                    {data.recent.map((m) => (
                      <li key={m.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                        <div className="min-w-0"><div className="truncate font-bold">{m.product_name}</div><div className="text-xs text-ink-soft">{m.location_name} · {dt(m.created_at)}</div></div>
                        <span className={`shrink-0 font-bold tabular-nums ${m.direction === "IN" ? "text-logistics" : "text-red-600"}`}>
                          {m.direction === "IN" ? "+" : "−"}{nf.format(m.entered_qty)} {m.entered_unit}
                        </span>
                      </li>
                    ))}
                  </ul>}
            </section>
          </div>

          <aside className="panel h-fit p-5">
            <h2 className="font-serif text-lg font-bold">Build progress</h2>
            <p className="mt-1 text-sm text-ink-soft">Every phase builds on the same stock records.</p>
            <ul className="mt-4 space-y-3">
              {phases.map((p) => (
                <li key={p.code} className="flex items-center justify-between gap-3 text-sm">
                  <span><b>{p.code}</b> {p.name}</span><Badge tone={p.tone}>{p.state}</Badge>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      )}
    </>
  );
}
