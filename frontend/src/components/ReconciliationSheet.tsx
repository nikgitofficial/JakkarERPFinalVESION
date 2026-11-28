"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { TripBadge, TripStatus } from "@/components/TripBadge";
import { useToast } from "@/components/Toast";
import { Badge, Button, ErrorNote, Field, Input, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";
import { dt, nf, peso } from "@/lib/units";

interface Line {
  product_id: string; sku: string; name: string; loaded_pcs: number; delivered_pcs: number; returned_good_pcs: number;
  returned_damaged_pcs: number; written_off_pcs: number; variance_pcs: number; explanation: string | null;
}
interface Sheet {
  trip: { id: string; trip_no: string; trip_date: string; status: TripStatus; driver_name: string | null; route_code: string; route_name: string; vehicle_name: string | null };
  status: "OPEN" | "CLOSED"; notes: string | null; closed_at: string | null; closed_by_name: string | null;
  bookings: number; deliveries_recorded: number; lines: Line[]; blockers: string[]; can_close: boolean;
  cash: { expected: number; cheque: number; bank_transfer: number; remitted: number | null; difference: number | null; explanation: string | null; recorded_by_name: string | null; recorded_at: string | null };
}

const num = (n: number, bad = false) => <span className={`tabular-nums ${bad ? "font-bold text-red-600" : ""}`}>{nf.format(n)}</span>;

export function ReconciliationSheet({ tripId }: { tripId: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, loading, error, reload } = useApi<Sheet>(`/reconciliation/trips/${tripId}`);

  const [why, setWhy] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [remitted, setRemitted] = useState("");
  const [cashWhy, setCashWhy] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "cash" | "close">("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<string[] | null>(null);

  useEffect(() => {
    if (!data) return;
    setWhy(Object.fromEntries(data.lines.map((l) => [l.product_id, l.explanation ?? ""])));
    setNotes(data.notes ?? "");
    setRemitted(data.cash.remitted == null ? "" : String(data.cash.remitted));
    setCashWhy(data.cash.explanation ?? "");
  }, [data]);

  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Skeleton rows={8} />;
  if (!data) return null;

  const { trip, cash } = data;
  const editable = data.status === "OPEN" && trip.status === "DISPATCHED";
  const canExplain = editable && can("logistics", "warehouse", "finance");
  const canCash = editable && can("finance");
  const canClose = editable && can("finance", "logistics");
  const open = data.lines.filter((l) => l.variance_pcs !== 0);
  const expectedC = Math.round(cash.expected * 100);
  const remittedC = remitted.trim() === "" ? null : Math.round(Number(remitted) * 100);
  const cashDiffC = remittedC == null ? null : remittedC - expectedC;
  const remitInvalid = remitted.trim() !== "" && (!Number.isFinite(Number(remitted)) || Number(remitted) < 0 || Math.abs(Number(remitted) * 100 - Math.round(Number(remitted) * 100)) > 1e-6);

  async function run(kind: "save" | "cash" | "close", fn: () => Promise<void>, done: string) {
    setBusy(kind); setActionError(null); setBlockers(null);
    try { await fn(); toast(done); reload(); }
    catch (e) {
      const err = e as ApiError;
      setActionError(err.message);
      if (err.details?.blockers) setBlockers(err.details.blockers);
    }
    setBusy("");
  }

  const save = () => run("save", () => api(`/reconciliation/trips/${tripId}/explanations`, { method: "PUT", body: {
    notes, lines: data!.lines.map((l) => ({ productId: l.product_id, explanation: why[l.product_id] ?? "" })) } }), "Explanations saved");
  const saveCash = () => run("cash", () => api(`/reconciliation/trips/${tripId}/cash`, { method: "PUT", body: { remitted: Number(remitted), explanation: cashWhy } }), "Cash handover recorded");
  async function close() {
    if (!(await confirm({ title: "Close this trip?", confirmLabel: "Close trip",
      message: `${trip.trip_no} will be marked completed. Its stock and cash figures are locked, and no more deliveries, returns or payments can be recorded against it.` }))) return;
    await run("close", async () => {
      await save2();
      await api(`/reconciliation/trips/${tripId}/close`, { method: "POST" });
    }, "Trip reconciled and closed");
  }
  // Save typed-but-unsaved explanations first so the close sees them.
  async function save2() {
    await api(`/reconciliation/trips/${tripId}/explanations`, { method: "PUT", body: {
      notes, lines: data!.lines.map((l) => ({ productId: l.product_id, explanation: why[l.product_id] ?? "" })) } });
  }

  return (
    <>
      <Link href="/reconciliation" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All trips to reconcile</Link>
      <PageHeader title={`Reconcile ${trip.trip_no}`} subtitle={`${trip.route_code} · ${trip.route_name} · ${day(trip.trip_date)}`}
        actions={<>
          <Link href="/deliveries"><Button variant="ghost">Deliveries</Button></Link>
          {editable && can("warehouse", "logistics") && <Link href={`/returns/new?kind=truck&trip=${tripId}`}><Button variant="ghost">Record goods back</Button></Link>}
        </>} />

      <div className="panel mb-6 grid gap-4 p-5 sm:grid-cols-4">
        {[
          ["Trip", <TripBadge key="t" status={trip.status} />],
          ["Reconciliation", data.status === "CLOSED" ? <Badge key="r" tone="good">Closed</Badge> : <Badge key="r" tone="warn">Open</Badge>],
          ["Vehicle", trip.vehicle_name ?? "Not assigned"],
          ["Driver", trip.driver_name ?? "Not assigned"],
          ["Deliveries recorded", `${data.deliveries_recorded} of ${data.bookings} bookings`],
          ["Cash expected", <b key="c" className="tabular-nums">{peso(cash.expected)}</b>],
          ["Closed", data.closed_at ? `${dt(data.closed_at)} by ${data.closed_by_name}` : "Not yet"],
        ].map(([k, v]) => <div key={String(k)}><div className="mb-1 text-sm text-ink-soft">{k}</div><div className="text-sm font-bold">{v}</div></div>)}
      </div>

      {actionError && <div className="mb-4 space-y-2"><ErrorNote message={actionError} />
        {blockers && <ul className="list-disc space-y-1 rounded-lg border border-red-200 bg-red-50 py-3 pl-8 pr-4 text-sm text-red-700">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>}</div>}

      <section className="panel mb-6 overflow-x-auto">
        <div className="border-b border-line px-5 py-4">
          <h2 className="font-serif text-lg font-bold">Stock</h2>
          <p className="text-sm text-ink-soft">Loaded, less delivered, less what came back or was written off. Anything left over must be explained before the trip can close.</p>
        </div>
        {!data.lines.length ? <p className="px-5 py-8 text-sm text-ink-soft">Nothing was loaded on this trip.</p> : (
          <table className="w-full min-w-[900px]">
            <thead className="border-b border-line"><tr>
              <th className="th">Product</th><th className="th text-right">Loaded</th><th className="th text-right">Delivered</th>
              <th className="th text-right">Back good</th><th className="th text-right">Back damaged</th><th className="th text-right">Written off</th>
              <th className="th text-right">Unaccounted</th><th className="th">Explanation</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {data.lines.map((l) => (
                <tr key={l.product_id} className={l.variance_pcs !== 0 ? "bg-van-50/50" : undefined}>
                  <td className="td"><div className="font-bold">{l.name}</div><div className="text-xs text-ink-soft">{l.sku}</div></td>
                  <td className="td text-right">{num(l.loaded_pcs)}</td>
                  <td className="td text-right">{num(l.delivered_pcs)}</td>
                  <td className="td text-right">{num(l.returned_good_pcs)}</td>
                  <td className="td text-right">{num(l.returned_damaged_pcs)}</td>
                  <td className="td text-right">{num(l.written_off_pcs)}</td>
                  <td className="td text-right">{l.variance_pcs === 0 ? <span className="text-logistics">✓ 0</span> : num(l.variance_pcs, true)}</td>
                  <td className="td min-w-[16rem]">
                    {l.variance_pcs === 0 ? <span className="text-sm text-ink-faint">Nothing to explain</span>
                      : canExplain ? <Input value={why[l.product_id] ?? ""} onChange={(e) => setWhy({ ...why, [l.product_id]: e.target.value })} maxLength={300} placeholder="Why is this unaccounted for?" aria-label={`Explanation for ${l.name}`} />
                      : <span className="text-sm">{l.explanation ?? "No explanation"}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="border-t border-line p-5">
          <Field label="Notes">
            {canExplain ? <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="Anything else worth recording about this trip" />
              : <span className="text-sm">{data.notes ?? "None"}</span>}
          </Field>
          {canExplain && <div className="mt-3 flex justify-end"><Button variant="ghost" loading={busy === "save"} onClick={save}>Save explanations</Button></div>}
        </div>
      </section>

      <section className="panel mb-6 p-5">
        <h2 className="font-serif text-lg font-bold">Cash</h2>
        <p className="mb-4 text-sm text-ink-soft">Cash collected on this trip against what the collector handed to Finance. Cheques and bank transfers are listed for reference.</p>
        <dl className="mb-4 grid gap-4 text-sm sm:grid-cols-3">
          <div><dt className="text-ink-soft">Cash collected</dt><dd className="font-serif text-xl font-bold tabular-nums">{peso(cash.expected)}</dd></div>
          <div><dt className="text-ink-soft">Cheques</dt><dd className="font-bold tabular-nums">{peso(cash.cheque)}</dd></div>
          <div><dt className="text-ink-soft">Bank transfers</dt><dd className="font-bold tabular-nums">{peso(cash.bank_transfer)}</dd></div>
        </dl>
        {canCash ? (
          <div className="grid gap-4 sm:grid-cols-[14rem_1fr_auto] sm:items-end">
            <Field label="Cash handed over (₱)" error={remitInvalid ? "Enter an amount with at most 2 decimals" : undefined}>
              <Input inputMode="decimal" value={remitted} onChange={(e) => setRemitted(e.target.value)} />
            </Field>
            <Field label="Explanation" hint={cashDiffC ? `${peso(Math.abs(cashDiffC) / 100)} ${cashDiffC < 0 ? "short" : "over"}. Required.` : "Only needed if the amount differs."}>
              <Input value={cashWhy} onChange={(e) => setCashWhy(e.target.value)} maxLength={300} disabled={!cashDiffC} />
            </Field>
            <Button loading={busy === "cash"} onClick={saveCash} disabled={remittedC == null || remitInvalid || (!!cashDiffC && cashWhy.trim().length < 3)}>Record handover</Button>
          </div>
        ) : (
          <div className="text-sm">
            {cash.remitted == null ? <span className="text-ink-soft">{cash.expected > 0 ? "The cash handover hasn't been recorded yet." : "No cash was collected."}</span> : (
              <>Handed over <b className="tabular-nums">{peso(cash.remitted)}</b>
                {cash.difference ? <> · <b className="text-red-600">{peso(Math.abs(cash.difference))} {cash.difference < 0 ? "short" : "over"}</b></> : <> · <span className="text-logistics font-bold">matches</span></>}
                {cash.recorded_by_name && <span className="text-ink-soft"> · recorded by {cash.recorded_by_name}{cash.recorded_at && ` on ${dt(cash.recorded_at)}`}</span>}
                {cash.explanation && <p className="mt-1 text-ink-soft">{cash.explanation}</p>}</>
            )}
          </div>
        )}
      </section>

      {editable && (
        <section className="panel p-5">
          <h2 className="font-serif text-lg font-bold">Close the trip</h2>
          {data.blockers.length ? (
            <>
              <p className="mt-1 text-sm text-ink-soft">Still to do before this trip can close:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-van">{data.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
              {open.length > 0 && <p className="mt-2 text-xs text-ink-soft">Typed explanations count once you save them.</p>}
            </>
          ) : <p className="mt-1 text-sm text-logistics font-bold">Everything is accounted for. This trip is ready to close.</p>}
          {canClose
            ? <div className="mt-4 flex justify-end"><Button loading={busy === "close"} onClick={close}>Close trip</Button></div>
            : <p className="mt-3 text-sm text-ink-soft">Finance or Logistics closes the trip.</p>}
        </section>
      )}
    </>
  );
}
