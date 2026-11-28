"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Disposition, DispositionBadge, ReturnKind, ReturnKindBadge } from "@/components/StatusBadges";
import { Button, ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt, nf, peso } from "@/lib/units";

interface Detail {
  return: {
    id: string; return_no: string; kind: ReturnKind; reason: string; notes: string | null; created_at: string; created_by_name: string;
    trip_id: string | null; trip_no: string | null; invoice_id: string | null; invoice_no: string | null; customer_id: string | null; customer_name: string | null;
  };
  lines: { id: string; sku: string; name: string; disposition: Disposition; entered_unit: string; entered_qty: number; qty_pcs: number; from_name: string | null; to_name: string | null }[];
  creditNotes: { id: string; credit_no: string; amount: number; status: string }[];
}

export default function ReturnDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data, loading, error } = useApi<Detail>(`/returns/${id}`);
  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Skeleton rows={6} />;
  if (!data) return null;
  const { return: r, lines, creditNotes } = data;

  return (
    <>
      <Link href="/returns" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All returns</Link>
      <PageHeader title={r.return_no} subtitle={`${dt(r.created_at)} · recorded by ${r.created_by_name}`}
        actions={r.kind === "CUSTOMER_RETURN" && r.invoice_id && can("finance")
          ? <Link href={`/credit-notes/new?invoice=${r.invoice_id}`}><Button>Issue credit note</Button></Link> : undefined} />
      <div className="panel mb-6 grid gap-4 p-5 sm:grid-cols-4">
        {[
          ["Type", <ReturnKindBadge key="k" kind={r.kind} />],
          ["Trip", r.trip_id ? <Link key="t" href={`/reconciliation/${r.trip_id}`} className="text-teal-700 hover:underline">{r.trip_no}</Link> : "—"],
          ["Invoice", r.invoice_id ? <Link key="i" href={`/invoices/${r.invoice_id}`} className="text-teal-700 hover:underline">{r.invoice_no}</Link> : "—"],
          ["Customer", r.customer_name ?? "—"],
        ].map(([k, v]) => <div key={String(k)}><div className="mb-1 text-sm text-ink-soft">{k}</div><div className="text-sm font-bold">{v}</div></div>)}
        <div className="sm:col-span-4"><div className="mb-1 text-sm text-ink-soft">Reason</div><div className="text-sm font-bold">{r.reason}</div>
          {r.notes && <p className="mt-1 text-sm text-ink-soft">{r.notes}</p>}</div>
      </div>

      <section className="panel mb-6 overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead className="border-b border-line"><tr>
            <th className="th">Product</th><th className="th">Condition</th><th className="th">Moved</th><th className="th text-right">Quantity</th>
          </tr></thead>
          <tbody className="divide-y divide-line">
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="td"><div className="font-bold">{l.name}</div><div className="text-xs text-ink-soft">{l.sku}</div></td>
                <td className="td"><DispositionBadge value={l.disposition} /></td>
                <td className="td text-sm">{l.from_name ?? "Customer"} → {l.to_name ?? "Written off"}</td>
                <td className="td text-right"><b className="tabular-nums">{nf.format(l.entered_qty)} {l.entered_unit}</b><div className="text-xs text-ink-soft tabular-nums">{nf.format(l.qty_pcs)} PCS</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {!!creditNotes.length && (
        <section className="panel">
          <h2 className="border-b border-line px-5 py-4 font-serif text-lg font-bold">Credit notes</h2>
          <ul className="divide-y divide-line">
            {creditNotes.map((n) => (
              <li key={n.id} className="flex items-center justify-between px-5 py-3 text-sm">
                <Link href={`/credit-notes/${n.id}`} className="font-bold text-teal-700 hover:underline">{n.credit_no}</Link>
                <b className="tabular-nums">{peso(n.amount)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
