"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { InvBadge, InvStatus } from "@/components/StatusBadges";
import { PayBadge, PayMethod, PayStatus, methodLabel } from "@/components/StatusBadges";
import { Button, ErrorNote, Field, Input, Modal, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";
import { dt, peso } from "@/lib/units";

interface Detail {
  payment: {
    id: string; receipt_no: string; method: PayMethod; amount: number; status: PayStatus; received_date: string; reference_no: string | null;
    notes: string | null; created_at: string; void_reason: string | null; voided_at: string | null; customer_id: string; customer_name: string;
    trip_id: string | null; trip_no: string | null; received_by_name: string; voided_by_name: string | null;
  };
  allocations: { id: string; amount: number; invoice_id: string; invoice_no: string; invoice_status: InvStatus; invoice_total: number }[];
}

function VoidModal({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try { await api(`/collections/payments/${id}/void`, { method: "POST", body: { reason } }); onDone(); }
    catch (err) { const e = err as ApiError; setError(e.fields ? null : e.message); setFields(e.fields ?? {}); setBusy(false); }
  }
  return (
    <Modal title="Void this payment" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <p className="text-sm text-ink-soft">The payment stays on record, marked void. The invoices it settled go back to owing that amount.</p>
        <Field label="Reason" hint="For example, cheque bounced or wrong customer" error={fields.reason}>
          <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Keep payment</Button>
          <Button type="submit" variant="danger" loading={busy}>Void payment</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function PaymentDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<Detail>(`/collections/payments/${id}`);
  const [voiding, setVoiding] = useState(false);
  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Skeleton rows={6} />;
  if (!data) return null;
  const { payment: p, allocations } = data;

  return (
    <>
      <Link href="/payments" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All payments</Link>
      <PageHeader title={p.receipt_no} subtitle={`${p.customer_name} · ${peso(p.amount)}`}
        actions={<>
          <Link href={`/receivables/${p.customer_id}`}><Button variant="ghost">Customer balance</Button></Link>
          {p.status === "POSTED" && can("finance") && <Button variant="ghost" onClick={() => setVoiding(true)}>Void payment</Button>}
        </>} />

      {p.status === "VOID" && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">
          <b>Void</b> by {p.voided_by_name} on {p.voided_at && dt(p.voided_at)}. Reason: {p.void_reason}
        </div>
      )}

      <div className="panel mb-6 grid gap-4 p-5 sm:grid-cols-4">
        {[
          ["Status", <PayBadge key="s" status={p.status} />],
          ["Method", methodLabel[p.method]],
          ["Reference", p.reference_no ?? "—"],
          ["Date received", day(p.received_date)],
          ["Collected by", p.received_by_name],
          ["Collected on trip", p.trip_id ? <span key="t">{p.trip_no}</span> : "Not on a trip"],
          ["Recorded", dt(p.created_at)],
          ["Amount", <b key="a" className="font-serif text-xl tabular-nums">{peso(p.amount)}</b>],
        ].map(([k, v]) => <div key={String(k)}><div className="mb-1 text-sm text-ink-soft">{k}</div><div className="text-sm font-bold">{v}</div></div>)}
        {p.notes && <p className="text-sm text-ink-soft sm:col-span-4">Note: {p.notes}</p>}
      </div>

      <section className="panel overflow-x-auto">
        <h2 className="border-b border-line px-5 py-4 font-serif text-lg font-bold">Applied to</h2>
        <table className="w-full min-w-[560px]">
          <thead className="border-b border-line"><tr>
            <th className="th">Invoice</th><th className="th">Invoice status now</th><th className="th text-right">Invoice total</th><th className="th text-right">Applied</th>
          </tr></thead>
          <tbody className="divide-y divide-line">
            {allocations.map((a) => (
              <tr key={a.id}>
                <td className="td"><Link href={`/invoices/${a.invoice_id}`} className="font-bold text-teal-700 hover:underline">{a.invoice_no}</Link></td>
                <td className="td"><InvBadge status={a.invoice_status} /></td>
                <td className="td text-right tabular-nums text-ink-soft">{peso(a.invoice_total)}</td>
                <td className="td text-right font-bold tabular-nums">{peso(a.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {voiding && <VoidModal id={id} onClose={() => setVoiding(false)} onDone={() => { setVoiding(false); reload(); }} />}
    </>
  );
}
