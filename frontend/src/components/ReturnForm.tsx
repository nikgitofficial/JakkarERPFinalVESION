"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/Toast";
import { Button, ErrorNote, Field, Input, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { Packaging, Unit, nf, pcsPerUnit } from "@/lib/units";

export type ReturnMode = "truck" | "customer" | "write-off";
const QUARANTINE = "QUARANTINE";

interface SourceRow { key: string; sku: string; name: string; packaging: Packaging; maxPcs: number }
interface Entry { unit: Unit; good: string; damaged: string; expired: string; qty: string }
const blank: Entry = { unit: "PCS", good: "", damaged: "", expired: "", qty: "" };
const whole = (v: string) => (v.trim() === "" ? 0 : Number(v));
const valid = (v: string) => v.trim() === "" || (Number.isInteger(Number(v)) && Number(v) >= 0);

const copy = {
  truck: {
    title: "Goods back on the truck",
    intro: "Record what came back from the road. Good stock returns to the warehouse; damaged or expired stock goes to quarantine.",
    source: "Trip on the road", reason: "Why is it coming back?", reasonHint: "For example: customer closed, unsold, refused at the door.",
  },
  customer: {
    title: "Customer return",
    intro: "A customer sends goods back after an invoice was issued. Good stock returns to the warehouse; damaged or expired stock goes to quarantine. Issue a credit note separately to reduce what they owe.",
    source: "Invoice", reason: "Why is the customer returning it?", reasonHint: "For example: wrong item, damaged on arrival, near expiry.",
  },
  "write-off": {
    title: "Write off stock",
    intro: "Removes stock for good. Write off from quarantine once damaged or expired goods are inspected, or straight from a truck on the road.",
    source: "Write off from", reason: "Why is it being written off?", reasonHint: "For example: destroyed after inspection, expired, lost.",
  },
} as const;

export function ReturnForm({ mode }: { mode: ReturnMode }) {
  const router = useRouter();
  const sp = useSearchParams();
  const toast = useToast();
  const c = copy[mode];

  const trips = useApi<{ items: { id: string; trip_no: string; route_code: string; route_name: string }[] }>(mode !== "customer" ? "/delivery/trips" : null);
  const invoices = useApi<{ items: { id: string; invoice_no: string; customer_name: string; status: string }[] }>(mode === "customer" ? "/invoices?limit=100" : null);
  const locations = useApi<{ items: { id: string; code: string }[] }>(mode === "write-off" ? "/locations" : null);

  const [source, setSource] = useState(mode === "truck" ? sp.get("trip") ?? "" : mode === "customer" ? sp.get("invoice") ?? "" : sp.get("trip") ?? QUARANTINE);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const quarantineId = locations.data?.items.find((l) => l.code === "QUAR")?.id ?? null;
  const path = !source ? null
    : mode === "truck" ? `/returns/trip-stock/${source}`
    : mode === "customer" ? `/returns/invoice-lines/${source}`
    : source === QUARANTINE ? (quarantineId ? `/inventory/balances?locationId=${quarantineId}` : null)
    : `/returns/trip-stock/${source}`;
  const sourceData = useApi<any>(path);
  useEffect(() => { setEntries({}); setError(null); setFields({}); }, [source]);

  const rows: SourceRow[] = useMemo(() => {
    const d = sourceData.data;
    if (!d || !path) return [];
    if (mode === "customer") {
      return d.items.map((i: any) => ({ key: i.invoice_line_id, sku: i.sku, name: i.name, packaging: i, maxPcs: i.returnable_pcs }));
    }
    if (mode === "write-off" && source === QUARANTINE) {
      return d.items.filter((i: any) => i.qty_pcs > 0).map((i: any) => ({ key: i.product_id, sku: i.sku, name: i.name, packaging: i, maxPcs: i.qty_pcs }));
    }
    return d.items.map((i: any) => ({ key: i.product_id, sku: i.sku, name: i.name, packaging: i, maxPcs: i.left_pcs }));
  }, [sourceData.data, path, mode, source]);

  const entry = (k: string) => entries[k] ?? blank;
  const set = (k: string, patch: Partial<Entry>) => setEntries((e) => ({ ...e, [k]: { ...(e[k] ?? blank), ...patch } }));

  const calc = rows.map((r) => {
    const e = entry(r.key);
    const per = pcsPerUnit(r.packaging, e.unit);
    const parts = mode === "write-off" ? { qty: whole(e.qty) } : { good: whole(e.good), damaged: whole(e.damaged), expired: whole(e.expired) };
    const total = Object.values(parts).reduce((s, n) => s + n, 0) * per;
    const inputsOk = mode === "write-off" ? valid(e.qty) : valid(e.good) && valid(e.damaged) && valid(e.expired);
    return { r, e, per, parts, total, over: total > r.maxPcs, inputsOk };
  });
  const entered = calc.filter((x) => x.total > 0);
  const blocked = !entered.length || calc.some((x) => x.over || !x.inputsOk) || reason.trim().length < 3 || (mode !== "write-off" && !source);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true); setError(null); setFields({});
    try {
      let body: Record<string, unknown>;
      let url: string;
      if (mode === "truck") {
        url = "/returns/truck";
        body = { tripId: source, reason, notes, lines: entered.flatMap(({ r, e, parts }) =>
          (["good", "damaged", "expired"] as const).filter((k) => (parts as any)[k] > 0)
            .map((k) => ({ productId: r.key, disposition: k.toUpperCase(), unit: e.unit, qty: (parts as any)[k] }))) };
      } else if (mode === "customer") {
        url = "/returns/customer";
        body = { invoiceId: source, reason, notes, lines: entered.flatMap(({ r, e, parts }) =>
          (["good", "damaged", "expired"] as const).filter((k) => (parts as any)[k] > 0)
            .map((k) => ({ invoiceLineId: r.key, disposition: k.toUpperCase(), unit: e.unit, qty: (parts as any)[k] }))) };
      } else {
        url = "/returns/write-off";
        body = { tripId: source === QUARANTINE ? null : source, reason, notes,
          lines: entered.map(({ r, e, parts }) => ({ productId: r.key, unit: e.unit, qty: (parts as any).qty })) };
      }
      const out = await api<{ id: string; return_no: string }>(url, { method: "POST", body });
      toast(`${out.return_no} recorded`);
      router.replace(`/returns/${out.id}`);
    } catch (err) {
      const e = err as ApiError;
      setError(e.message); setFields(e.fields ?? {}); setBusy(false);
    }
  }

  const sourceLoading = !!path && sourceData.loading && !sourceData.data;
  const sourceChosen = mode === "write-off" ? !!source : !!source;

  return (
    <form onSubmit={submit} className="space-y-6">
      <p className="max-w-2xl text-sm text-ink-soft">{c.intro}</p>

      <section className="panel space-y-4 p-5">
        <Field label={c.source} error={fields.tripId ?? fields.invoiceId}>
          <Select value={source} onChange={(e) => setSource(e.target.value)} required aria-label={c.source}>
            {mode === "write-off"
              ? <>
                  <option value={QUARANTINE}>Quarantine (damaged and expired stock)</option>
                  {trips.data?.items.map((t) => <option key={t.id} value={t.id}>Truck on {t.trip_no} · {t.route_code}</option>)}
                </>
              : <>
                  <option value="">{mode === "truck" ? "Choose a trip" : "Choose an invoice"}</option>
                  {mode === "truck" && trips.data?.items.map((t) => <option key={t.id} value={t.id}>{t.trip_no} · {t.route_code} · {t.route_name}</option>)}
                  {mode === "customer" && invoices.data?.items.filter((i) => i.status !== "VOID").map((i) => <option key={i.id} value={i.id}>{i.invoice_no} · {i.customer_name}</option>)}
                </>}
          </Select>
        </Field>
        {mode === "truck" && trips.data && !trips.data.items.length &&
          <p className="text-sm text-ink-soft">No trip is on the road. Goods can only come back from a dispatched trip.</p>}
      </section>

      {sourceChosen && (
        <section className="panel overflow-x-auto">
          <div className="border-b border-line px-5 py-4">
            <h2 className="font-serif text-lg font-bold">Quantities</h2>
            <p className="text-sm text-ink-soft">
              {mode === "write-off" ? "Enter how much to write off. Leave a product blank to leave it alone."
                : "Split each product by condition. Leave a box blank for none."}
            </p>
          </div>
          {sourceData.error ? <div className="p-4"><ErrorNote message={sourceData.error} /></div>
            : sourceLoading ? <Skeleton rows={3} />
            : !rows.length ? <p className="px-5 py-8 text-sm text-ink-soft">
                {mode === "customer" ? "Nothing on this invoice can still be returned."
                  : source === QUARANTINE ? "Quarantine is empty."
                  : "Nothing from this trip is still on the truck."}</p>
            : (
              <table className="w-full min-w-[760px]">
                <thead className="border-b border-line"><tr>
                  <th className="th">Product</th><th className="th">Can return</th><th className="th">Unit</th>
                  {mode === "write-off" ? <th className="th">Quantity</th> : <><th className="th">Good</th><th className="th">Damaged</th><th className="th">Expired</th></>}
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {calc.map(({ r, e, total, over, inputsOk }) => (
                    <tr key={r.key} className={over ? "bg-red-50/60" : undefined}>
                      <td className="td"><div className="font-bold">{r.name}</div><div className="text-xs text-ink-soft">{r.sku}</div></td>
                      <td className="td tabular-nums">{nf.format(r.maxPcs)} PCS
                        {(over || !inputsOk) && <div className="text-xs font-bold text-red-600">{over ? `${nf.format(total)} PCS entered is too many` : "Whole numbers only"}</div>}</td>
                      <td className="td w-28">
                        <Select value={e.unit} onChange={(ev) => set(r.key, { unit: ev.target.value as Unit })} aria-label={`Unit for ${r.name}`}>
                          <option value="BOX">BOX</option><option value="PACK">PACK</option><option value="PCS">PCS</option>
                        </Select>
                      </td>
                      {mode === "write-off"
                        ? <td className="td w-32"><Input inputMode="numeric" value={e.qty} onChange={(ev) => set(r.key, { qty: ev.target.value })} aria-label={`Quantity of ${r.name}`} /></td>
                        : (["good", "damaged", "expired"] as const).map((k) => (
                            <td key={k} className="td w-28"><Input inputMode="numeric" value={e[k]} onChange={(ev) => set(r.key, { [k]: ev.target.value })} aria-label={`${k} quantity of ${r.name}`} /></td>
                          ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </section>
      )}

      <section className="panel space-y-4 p-5">
        <Field label={c.reason} hint={c.reasonHint} error={fields.reason}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} required />
        </Field>
        <Field label="Notes (optional)" error={fields.notes}>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} />
        </Field>
      </section>

      {error && <ErrorNote message={error} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Link href="/returns"><Button type="button" variant="ghost">Cancel</Button></Link>
        <Button type="submit" loading={busy} disabled={blocked}>{mode === "write-off" ? "Write off stock" : "Record return"}</Button>
      </div>
    </form>
  );
}
