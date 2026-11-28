"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmDialog";
import { day } from "@/lib/dates";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { SoBadge, SoStatus } from "@/components/SoBadge";
import { Button, ErrorNote, Field, Input, Modal, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Unit, dt, nf, peso } from "@/lib/units";

interface Order {
  id: string; so_no: string; status: SoStatus; customer_id: string; customer_name: string; area: string | null;
  payment_terms: string | null; price_level_name: string; requested_date: string | null; notes: string | null;
  salesman_name: string | null; route_code: string | null; route_name: string | null; driver_name: string | null; helper_name: string | null;
  truck_name: string | null; truck_model: string | null; truck_plate: string | null;
  reject_reason: string | null; created_by_name: string; decided_by_name: string | null; decided_at: string | null; created_at: string;
}
interface Line {
  id: string; sku: string; name: string; unit: Unit; qty: number; qty_pcs: number;
  list_price: number; discount_pct: number; unit_price: number; line_total: number;
}
interface Review {
  stock: { product_id: string; sku: string; name: string; required_pcs: number; on_hand_pcs: number; committed_pcs: number; available_pcs: number; short_pcs: number }[];
  credit: { limit: number | null; committed: number; receivable: number; this_order: number; exposure: number; over: boolean };
  warnings: string[];
}
type Detail = { order: Order; lines: Line[]; review: Review | null; trip: { id: string; trip_no: string; status: string; trip_date: string } | null };

function RejectModal({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try { await api(`/sales/orders/${id}/reject`, { method: "POST", body: { reason } }); onDone(); }
    catch (err) { const e = err as ApiError; setError(e.fields ? null : e.message); setFields(e.fields ?? {}); setBusy(false); }
  }
  return (
    <Modal title="Reject this booking" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <p className="text-sm text-ink-soft">A rejected booking is final. It stays on record and can't return to draft. If the customer still wants the goods, Sales enters a new booking.</p>
        <Field label="Reason" error={fields.reason}><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Keep as draft</Button>
          <Button type="submit" variant="danger" loading={busy}>Reject booking</Button>
        </div>
      </form>
    </Modal>
  );
}

function ReviewPanel({ review }: { review: Review }) {
  const ok = review.warnings.length === 0;
  return (
    <section className="panel mb-6">
      <div className="flex items-center gap-2 border-b border-line px-5 py-4">
        {ok ? <CheckCircle2 className="h-5 w-5 text-logistics" aria-hidden /> : <TriangleAlert className="h-5 w-5 text-van" aria-hidden />}
        <h2 className="font-serif text-lg font-bold">Review before approval</h2>
      </div>
      {!ok && (
        <ul className="space-y-1 border-b border-line bg-van-50 px-5 py-3 text-sm text-van">
          {review.warnings.map((w) => <li key={w} className="font-bold">{w}</li>)}
        </ul>
      )}
      <div className="grid gap-0 divide-line lg:grid-cols-[2fr_1fr] lg:divide-x">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px]">
            <thead className="border-b border-line"><tr>
              <th className="th">Stock for requested quantity</th><th className="th text-right">Needed</th><th className="th text-right">Available</th><th className="th text-right">Short</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {review.stock.map((s) => (
                <tr key={s.product_id}>
                  <td className="td"><div className="font-bold">{s.name}</div><div className="text-xs text-ink-soft">{s.sku} · {nf.format(s.on_hand_pcs)} on hand, {nf.format(s.committed_pcs)} promised to other bookings</div></td>
                  <td className="td text-right tabular-nums">{nf.format(s.required_pcs)} PCS</td>
                  <td className="td text-right tabular-nums">{nf.format(s.available_pcs)} PCS</td>
                  <td className={`td text-right tabular-nums ${s.short_pcs ? "font-bold text-red-600" : "text-logistics"}`}>{s.short_pcs ? `${nf.format(s.short_pcs)} PCS` : "None"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-2 p-5 text-sm">
          <div className="font-bold">Customer credit</div>
          <div className="flex justify-between"><span className="text-ink-soft">Limit</span><span className="tabular-nums">{review.credit.limit != null ? peso(review.credit.limit) : "No limit set"}</span></div>
          <div className="flex justify-between"><span className="text-ink-soft">Other approved bookings</span><span className="tabular-nums">{peso(review.credit.committed)}</span></div>
          <div className="flex justify-between"><span className="text-ink-soft">Unpaid invoices</span><span className="tabular-nums">{peso(review.credit.receivable)}</span></div>
          <div className="flex justify-between"><span className="text-ink-soft">This booking</span><span className="tabular-nums">{peso(review.credit.this_order)}</span></div>
          <div className={`flex justify-between border-t border-line pt-2 font-bold ${review.credit.over ? "text-red-600" : ""}`}><span>Total exposure</span><span className="tabular-nums">{peso(review.credit.exposure)}</span></div>
          <p className="text-xs text-ink-soft">Counts approved bookings not yet delivered plus invoices the customer has not fully paid.</p>
        </div>
      </div>
    </section>
  );
}

export default function BookingDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data, loading, error, reload } = useApi<Detail>(`/sales/orders/${id}`);
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function act(run: () => Promise<unknown>, after: () => void) {
    setBusy(true); setActionError(null);
    try { await run(); after(); } catch (e) { setActionError((e as ApiError).message); }
    setBusy(false);
  }

  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Skeleton rows={6} />;
  if (!data) return null;
  const { order, lines, review } = data;
  const total = lines.reduce((s, l) => s + l.line_total, 0);
  const draft = order.status === "DRAFT";

  return (
    <>
      <Link href="/sales" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All bookings</Link>
      <PageHeader title={order.so_no} subtitle={`${order.customer_name}${order.area ? ` · ${order.area}` : ""}`}
        actions={<>
          {draft && can("sales") && <>
            <Link href={`/sales/${id}/edit`}><Button variant="ghost">Edit</Button></Link>
            <Button variant="ghost" disabled={busy} onClick={async () => {
              if (await confirm({ title: "Delete this draft?", message: "The draft booking will be removed. This can't be undone.", confirmLabel: "Delete draft", danger: true })) {
                act(() => api(`/sales/orders/${id}`, { method: "DELETE" }), () => router.replace("/sales"));
              }
            }}>Delete draft</Button>
          </>}
          {draft && can("management") && <>
            <Button variant="ghost" disabled={busy} onClick={() => setRejecting(true)}>Reject</Button>
            <Button loading={busy} onClick={() => act(() => api(`/sales/orders/${id}/approve`, { method: "POST" }), reload)}>Approve booking</Button>
          </>}
          {order.status === "REJECTED" && can("sales") && <Link href={`/sales/new?customer=${order.customer_id}`}><Button>New booking for this customer</Button></Link>}
        </>} />
      {actionError && <div className="mb-4"><ErrorNote message={actionError} /></div>}

      {order.status === "REJECTED" && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">
          <b>Rejected</b> by {order.decided_by_name} on {order.decided_at && dt(order.decided_at)}. Reason: {order.reject_reason}
        </div>
      )}

      <div className="panel mb-6 grid gap-4 p-5 sm:grid-cols-4">
        {[
          ["Status", <SoBadge key="s" status={order.status} />],
          ["Price level", order.price_level_name],
          ["Salesman", order.salesman_name ?? "Not set"],
          ["Route", order.route_name ? `${order.route_code} · ${order.route_name}` : "Not set"],
          ["Truck", order.truck_name ? [order.truck_name, order.truck_model, order.truck_plate].filter(Boolean).join(" · ") : "Not set"],
          ["Driver", order.driver_name ?? "Not set"],
          ["Helper", order.helper_name ?? "Not set"],
          ["Delivery date", order.requested_date ? new Date(order.requested_date).toLocaleDateString("en-PH", { dateStyle: "medium" }) : "Not set"],
          ["Booking total", <b key="t" className="font-serif text-xl tabular-nums">{peso(total)}</b>],
          ["Entered by", order.created_by_name],
          ["Payment terms", order.payment_terms ?? "Not set"],
          ...(order.status === "APPROVED" ? [["Approved by", `${order.decided_by_name} · ${order.decided_at ? dt(order.decided_at) : ""}`]] : []),
        ].map(([k, v]) => <div key={String(k)}><div className="mb-1 text-sm text-ink-soft">{k}</div><div className="text-sm font-bold">{v}</div></div>)}
        {order.notes && <p className="text-sm text-ink-soft sm:col-span-4">Note: {order.notes}</p>}
      </div>

      {draft && review && can("management") && <ReviewPanel review={review} />}

      <section className="panel mb-6 overflow-x-auto">
        <table className="w-full min-w-[760px]">
          <thead className="border-b border-line"><tr>
            <th className="th">Product</th><th className="th">Ordered</th><th className="th text-right">List price</th><th className="th text-right">Discount</th><th className="th text-right">Price</th><th className="th text-right">Line total</th>
          </tr></thead>
          <tbody className="divide-y divide-line">
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="td"><div className="font-bold">{l.name}</div><div className="text-xs text-ink-soft">{l.sku}</div></td>
                <td className="td"><b className="tabular-nums">{nf.format(l.qty)} {l.unit}</b><div className="text-xs text-ink-soft tabular-nums">{nf.format(l.qty_pcs)} PCS</div></td>
                <td className="td text-right tabular-nums text-ink-soft">{peso(l.list_price)}<div className="text-xs">per {l.unit}</div></td>
                <td className={`td text-right tabular-nums ${l.discount_pct ? "font-bold text-van" : "text-ink-soft"}`}>{l.discount_pct ? `${l.discount_pct}%` : "—"}</td>
                <td className="td text-right tabular-nums">{peso(l.unit_price)}<div className="text-xs text-ink-soft">per {l.unit}</div></td>
                <td className="td text-right font-bold tabular-nums">{peso(l.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

            {order.status === "APPROVED" && (
        <p className="text-sm text-ink-soft">
          This booking is approved and nothing has been invoiced yet. It is on the{" "}
          <Link href={`/picklist${order.requested_date ? `?date=${String(order.requested_date).slice(0, 10)}` : ""}`} className="font-bold text-teal-700 hover:underline">picklist</Link>
          {" "}for {order.salesman_name ?? "its salesman"}. The invoice is issued when the picklist is marked DR.
        </p>
      )}
      {rejecting && <RejectModal id={id} onClose={() => setRejecting(false)} onDone={() => { setRejecting(false); reload(); }} />}
    </>
  );
}
