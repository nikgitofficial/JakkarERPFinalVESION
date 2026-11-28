"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { Suspense, useState } from "react";
import { BillingBadge, BillingStatus, Button, Empty, ErrorNote, Input, PageHeader, PoBadge, PoStatus, Qty, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt, nf, peso } from "@/lib/units";

interface Order {
  id: string; po_no: string; status: PoStatus; supplier_name: string; location_name: string; expected_date: string | null;
  created_at: string; line_count: number; total: number; ordered_pcs: number; received_pcs: number;
  order_deadline: string | null; vendor_ref: string | null; ordered_at: string | null; buyer_name: string; billing_status: BillingStatus;
}
interface Stats { to_send: number; waiting: number; late: number; purchased_7d: number; sent_7d: number; avg_order_value: number; lead_days: number }
interface Req {
  product_id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; reorder_level_pcs: number;
  on_hand_pcs: number; on_order_pcs: number; suggested_box: number; cost_price: number;
  supplier_id: string | null; supplier_name: string | null; last_box_price: number | null;
}
const PAGE = 20;

function Requirements() {
  const router = useRouter();
  const { can } = useAuth();
  const { data, loading, error } = useApi<{ items: Req[] }>("/purchasing/requirements");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const items = data?.items ?? [];
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  function createPo() {
    const sel = items.filter((i) => picked.has(i.product_id));
    const supplier = sel.find((i) => i.supplier_id)?.supplier_id ?? "";
    const itemsParam = sel.map((i) => [i.product_id, "BOX", Math.max(i.suggested_box, 1), i.last_box_price ?? i.cost_price].join("~")).join(",");
    router.push(`/purchasing/new?${new URLSearchParams({ supplier, items: itemsParam })}`);
  }

  return (
    <section className="panel mb-8">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 className="font-serif text-lg font-bold">Purchase requirements</h2>
          <p className="text-sm text-ink-soft">Products at or below their reorder level, counting stock already on order.</p>
        </div>
        {can("procurement") && <Button disabled={!picked.size} onClick={createPo}>Create RFQ from {picked.size || "selected"} {picked.size === 1 ? "product" : "products"}</Button>}
      </div>
      {error ? <div className="p-4"><ErrorNote message={error} /></div>
        : loading && !data ? <Skeleton rows={3} />
        : !items.length ? <p className="px-5 py-8 text-sm text-ink-soft">Nothing needs reordering right now.</p>
        : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-line"><tr>
                {can("procurement") && <th className="th w-10"><span className="sr-only">Select</span></th>}
                <th className="th">Product</th><th className="th">On hand</th><th className="th">On order</th><th className="th">Suggested</th><th className="th">Last supplier</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {items.map((r) => (
                  <tr key={r.product_id} className="hover:bg-paper/60">
                    {can("procurement") && <td className="td"><input type="checkbox" className="h-4 w-4 accent-teal" aria-label={`Select ${r.name}`} checked={picked.has(r.product_id)} onChange={() => toggle(r.product_id)} /></td>}
                    <td className="td"><div className="font-bold">{r.name}</div><div className="text-xs text-ink-soft">{r.sku} · reorder at {nf.format(r.reorder_level_pcs)} PCS</div></td>
                    <td className="td"><Qty pcs={r.on_hand_pcs} packaging={r} tone={r.on_hand_pcs === 0 ? "out" : "low"} /></td>
                    <td className="td text-sm tabular-nums">{r.on_order_pcs ? `${nf.format(r.on_order_pcs)} PCS` : "None"}</td>
                    <td className="td font-bold tabular-nums">{r.suggested_box} BOX</td>
                    <td className="td text-sm">{r.supplier_name ? <>{r.supplier_name}<div className="text-xs text-ink-soft">{peso(r.last_box_price ?? 0)} per BOX</div></> : <span className="text-ink-soft">No order history</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      <p className="border-t border-line px-5 py-3 text-xs text-ink-soft">Suggested quantity restocks to twice the reorder level, rounded up to whole boxes.</p>
    </section>
  );
}

function PurchasingInner() {
  const { can } = useAuth();
  const router = useRouter();
  const view = useSearchParams().get("view") === "po" ? "po" : "rfq";
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE), view });
  if (status) qs.set("status", status);
  if (search) qs.set("search", search);
  const orders = useApi<{ items: Order[]; total: number }>(`/purchasing/orders?${qs}`);
  const stats = useApi<Stats>("/purchasing/rfq-stats");
  const pages = Math.max(1, Math.ceil((orders.data?.total ?? 0) / PAGE));
  const go = (v: string) => { setStatus(""); setPage(0); router.replace(`/purchasing?view=${v}`); };
  const isRfq = view === "rfq";
  const st = stats.data;

  return (
    <>
      <PageHeader title={isRfq ? "Requests for quotation" : "Purchase orders"}
        subtitle={isRfq ? "Ask the vendor for a price, send it, then confirm it to make it a purchase order." : "Confirmed orders: receive the goods, then create the vendor bill."}
        actions={can("procurement") && <Link href="/purchasing/new"><Button><Plus className="h-4 w-4" />New RFQ</Button></Link>} />

      <div className="mb-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {([["To send", st?.to_send, "RFQs not sent yet"], ["Waiting", st?.waiting, "Sent, no reply yet"], ["Late", st?.late, "Past the order deadline"],
          ["Purchased, 7 days", st ? peso(st.purchased_7d) : undefined, "Confirmed orders"], ["RFQs sent, 7 days", st?.sent_7d, ""],
          ["Avg order value", st ? peso(st.avg_order_value) : undefined, st ? `${st.lead_days.toFixed(1)} days RFQ to order` : ""]] as const).map(([k, v, hint]) => (
          <div key={k} className="panel px-4 py-3">
            <div className="text-xs font-bold uppercase tracking-wide text-ink-soft">{k}</div>
            <div className="font-serif text-xl font-bold tabular-nums">{v ?? "—"}</div>
            {hint && <div className="text-xs text-ink-soft">{hint}</div>}
          </div>
        ))}
      </div>

      <div className="mb-4 flex gap-1 border-b border-line" role="tablist">
        {([["rfq", "Requests for quotation"], ["po", "Purchase orders"]] as const).map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => go(v)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-bold ${view === v ? "border-teal-700 text-teal-700" : "border-transparent text-ink-soft hover:text-ink"}`}>{label}</button>
        ))}
      </div>

      {isRfq && <Requirements />}

      <div className="mb-4 flex flex-wrap gap-3">
        <Input className="max-w-xs" placeholder="Search reference, vendor or vendor ref." value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} aria-label="Search" />
        <Select className="max-w-[13rem]" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Filter by status">
          <option value="">All statuses</option>
          {isRfq ? <><option value="DRAFT">RFQ (to send)</option><option value="SENT">RFQ sent</option></>
            : <><option value="ORDERED">Purchase order</option><option value="PARTIAL">Partly received</option><option value="RECEIVED">Received</option><option value="CLOSED">Closed short</option><option value="CANCELLED">Cancelled</option></>}
        </Select>
      </div>
      <div className="panel overflow-x-auto">
        {orders.error ? <div className="p-4"><ErrorNote message={orders.error} /></div>
          : orders.loading && !orders.data ? <Skeleton />
          : !orders.data?.items.length ? <Empty title={isRfq ? "No requests for quotation" : "No purchase orders yet"} hint={isRfq && can("procurement") ? "Create one from the requirements above or start a new RFQ." : undefined} />
          : (
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Reference</th><th className="th">Vendor</th><th className="th">Status</th>
                {isRfq ? <th className="th">Order deadline</th> : <><th className="th">Confirmed</th><th className="th">Received</th><th className="th">Billing</th></>}
                <th className="th">Receipt date</th><th className="th">Buyer</th><th className="th text-right">Total</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {orders.data.items.map((o) => {
                  const pct = o.ordered_pcs ? Math.round((o.received_pcs / o.ordered_pcs) * 100) : 0;
                  const late = isRfq && o.order_deadline && o.order_deadline < new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
                  return (
                    <tr key={o.id} className="hover:bg-paper/60">
                      <td className="td"><Link href={`/purchasing/${o.id}`} className="font-bold text-teal-700 hover:underline">{o.po_no}</Link>
                        <div className="text-xs text-ink-soft">{o.vendor_ref ? `${o.vendor_ref} · ` : ""}{o.line_count} {o.line_count === 1 ? "item" : "items"}</div></td>
                      <td className="td">{o.supplier_name}<div className="text-xs text-ink-soft">to {o.location_name}</div></td>
                      <td className="td"><PoBadge status={o.status} /></td>
                      {isRfq ? <td className={`td text-sm ${late ? "font-bold text-red-600" : "text-ink-soft"}`}>{o.order_deadline ? new Date(o.order_deadline).toLocaleDateString("en-PH", { dateStyle: "medium" }) : "Not set"}{late && " · late"}</td> : <>
                        <td className="td text-sm text-ink-soft">{o.ordered_at ? dt(o.ordered_at) : "—"}</td>
                        <td className="td w-36">
                          <div className="h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full bg-logistics" style={{ width: `${pct}%` }} /></div>
                          <div className="mt-1 text-xs text-ink-soft tabular-nums">{pct}%</div>
                        </td>
                        <td className="td"><BillingBadge status={o.billing_status} /></td>
                      </>}
                      <td className="td text-sm text-ink-soft">{o.expected_date ? new Date(o.expected_date).toLocaleDateString("en-PH", { dateStyle: "medium" }) : "Not set"}</td>
                      <td className="td text-sm">{o.buyer_name}</td>
                      <td className="td text-right font-bold tabular-nums">{peso(o.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </div>
      {orders.data && orders.data.total > PAGE && (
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

export default function PurchasingPage() {
  return <Suspense><PurchasingInner /></Suspense>;
}
