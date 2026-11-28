"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { CreditBadge, CreditStatus } from "@/components/StatusBadges";
import { useToast } from "@/components/Toast";
import { Button, ErrorNote, Field, Input, Modal, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt, nf, peso } from "@/lib/units";

interface Detail {
  note: {
    id: string; credit_no: string; status: CreditStatus; amount: number; reason: string; issued_at: string; void_reason: string | null; voided_at: string | null;
    invoice_id: string; invoice_no: string; invoice_total: number; customer_name: string; issued_by_name: string; voided_by_name: string | null; return_id: string | null; return_no: string | null;
  };
  lines: { sku: string; name: string; unit: string; qty: number; qty_pcs: number; amount: number }[];
}

function VoidModal({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await api(`/credit-notes/${id}/void`, { method: "POST", body: { reason } }); onDone(); }
    catch (err) { setError((err as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title="Void this credit note" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-ink-soft">The customer's balance on the invoice goes back up. The credit note stays on record as void.</p>
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required autoFocus /></Field>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Keep it</Button>
          <Button type="submit" variant="danger" loading={busy} disabled={reason.trim().length < 3}>Void credit note</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function CreditNoteDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useApi<Detail>(`/credit-notes/${id}`);
  const [voiding, setVoiding] = useState(false);
  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Skeleton rows={6} />;
  if (!data) return null;
  const { note: n, lines } = data;

  return (
    <>
      <Link href="/credit-notes" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All credit notes</Link>
      <PageHeader title={n.credit_no} subtitle={`${n.customer_name} · issued ${dt(n.issued_at)} by ${n.issued_by_name}`}
        actions={n.status === "POSTED" && can("finance") ? <Button variant="danger" onClick={() => setVoiding(true)}>Void</Button> : undefined} />
      <div className="panel mb-6 grid gap-4 p-5 sm:grid-cols-4">
        {[
          ["Status", <CreditBadge key="s" status={n.status} />],
          ["Invoice", <Link key="i" href={`/invoices/${n.invoice_id}`} className="text-teal-700 hover:underline">{n.invoice_no}</Link>],
          ["Customer return", n.return_id ? <Link key="r" href={`/returns/${n.return_id}`} className="text-teal-700 hover:underline">{n.return_no}</Link> : "Not linked"],
          ["Amount", <b key="a" className="font-serif text-xl tabular-nums">{peso(n.amount)}</b>],
        ].map(([k, v]) => <div key={String(k)}><div className="mb-1 text-sm text-ink-soft">{k}</div><div className="text-sm font-bold">{v}</div></div>)}
        <div className="sm:col-span-4"><div className="mb-1 text-sm text-ink-soft">Reason</div><div className="text-sm font-bold">{n.reason}</div></div>
        {n.status === "VOID" && <div className="sm:col-span-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          Voided {n.voided_at && dt(n.voided_at)} by {n.voided_by_name}: {n.void_reason}</div>}
      </div>

      {lines.length > 0 ? (
        <section className="panel overflow-x-auto">
          <table className="w-full min-w-[560px]">
            <thead className="border-b border-line"><tr><th className="th">Product</th><th className="th">Credited</th><th className="th text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-line">
              {lines.map((l) => (
                <tr key={l.sku}>
                  <td className="td"><div className="font-bold">{l.name}</div><div className="text-xs text-ink-soft">{l.sku}</div></td>
                  <td className="td"><b className="tabular-nums">{nf.format(l.qty)} {l.unit}</b><div className="text-xs text-ink-soft tabular-nums">{nf.format(l.qty_pcs)} PCS</div></td>
                  <td className="td text-right font-bold tabular-nums">{peso(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : <p className="panel p-5 text-sm text-ink-soft">This credit is a fixed amount, not tied to specific goods.</p>}

      {voiding && <VoidModal id={id} onClose={() => setVoiding(false)} onDone={() => { setVoiding(false); toast("Credit note voided"); reload(); }} />}
    </>
  );
}
