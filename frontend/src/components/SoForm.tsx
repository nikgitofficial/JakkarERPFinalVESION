"use client";
import { Plus, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button, ErrorNote, Field, Input, Select } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { Unit, nf, peso, pcsPerUnit } from "@/lib/units";

interface Customer { id: string; code: string; name: string; price_level_id: string; price_level_name: string; payment_terms: string | null }
interface PriceRow { product_id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; box_price: number | null }
interface Line { productId: string; unit: Unit; qty: string; discount: string }
interface Salesman {
  id: string; code: string; name: string; route_code: string | null; route_name: string | null; warehouse_name: string | null;
  truck_name: string | null; truck_model: string | null; truck_plate: string | null; driver_name: string | null; helper_name: string | null;
}
export interface SoInitial {
  id: string; customer_id: string; salesman_id?: string | null; requested_date: string | null; notes: string | null;
  lines: { product_id: string; unit: Unit; qty: number; discount_pct: number }[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
// Same rule as the server: PACK and PCS prices come from the BOX price.
const listPrice = (r: PriceRow, u: Unit) =>
  r.box_price == null ? null : round2((r.box_price * pcsPerUnit(r, u)) / (r.pcs_per_pack * r.packs_per_box));
const blank = (): Line => ({ productId: "", unit: "BOX", qty: "", discount: "" });

export function SoForm({ so }: { so?: SoInitial }) {
  const router = useRouter();
  const sp = useSearchParams();
  const customers = useApi<{ items: Customer[] }>("/customers");
  const salesmen = useApi<{ items: Salesman[] }>("/crew/salesmen");

  const [customerId, setCustomerId] = useState(so?.customer_id ?? sp.get("customer") ?? "");
  const [salesmanId, setSalesmanId] = useState(so?.salesman_id ?? "");
  const [requested, setRequested] = useState(so?.requested_date?.slice(0, 10) ?? "");
  const [notes, setNotes] = useState(so?.notes ?? "");
  const [lines, setLines] = useState<Line[]>(() =>
    so ? so.lines.map((l) => ({ productId: l.product_id, unit: l.unit, qty: String(l.qty), discount: l.discount_pct ? String(l.discount_pct) : "" })) : [blank()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const salesman = salesmen.data?.items.find((x) => x.id === salesmanId);
  const customer = customers.data?.items.find((c) => c.id === customerId);
  const prices = useApi<{ items: PriceRow[] }>(customer ? `/sales/prices?priceLevelId=${customer.price_level_id}` : null);
  const priced = prices.data?.items.filter((p) => p.box_price != null) ?? [];
  const byId = (id: string) => prices.data?.items.find((p) => p.product_id === id);

  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const net = (l: Line) => {
    const p = byId(l.productId); const list = p ? listPrice(p, l.unit) : null;
    return list == null ? null : round2(list * (1 - (Number(l.discount) || 0) / 100));
  };
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (net(l) ?? 0), 0);

  async function save() {
    setBusy(true); setError(null); setFields({});
    try {
      const body = {
        customerId, salesmanId: salesmanId || null, requestedDate: requested || null, notes,
        lines: lines.map((l) => ({ productId: l.productId, unit: l.unit, qty: Number(l.qty), discountPct: Number(l.discount || 0) })),
      };
      const r = await api<{ id: string }>(so ? `/sales/orders/${so.id}` : "/sales/orders", { method: so ? "PUT" : "POST", body });
      router.replace(`/sales/${r.id}`);
    } catch (err) {
      const e = err as ApiError;
      setError(e.fields ? "Please fix the highlighted fields" : e.message); setFields(e.fields ?? {}); setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-6" noValidate>
      {error && <ErrorNote message={error} />}
      <section className="panel grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Salesman" hint="Brings the route, truck, driver and helper" error={fields.salesmanId}>
          <Select value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)}>
            <option value="">Choose a salesman</option>
            {salesmen.data?.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select>
        </Field>
        <Field label="Customer" hint={customer ? `${customer.price_level_name} prices${customer.payment_terms ? ` · ${customer.payment_terms}` : ""}` : undefined} error={fields.customerId}>
          <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Choose a customer</option>
            {customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Delivery date" error={fields.requestedDate}>
          <Input type="date" value={requested} onChange={(e) => setRequested(e.target.value)} />
        </Field>
        <Field label="Notes" hint="Optional" error={fields.notes}><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {salesman && (
          <dl className="grid gap-x-6 gap-y-2 rounded-lg bg-paper p-4 text-sm sm:col-span-2 sm:grid-cols-2 lg:col-span-4 lg:grid-cols-5" aria-label="Crew of the selected salesman">
            {([["Route", salesman.route_name ? `${salesman.route_code} · ${salesman.route_name}` : null],
              ["Truck", salesman.truck_name],
              ["Model · Plate", [salesman.truck_model, salesman.truck_plate].filter(Boolean).join(" · ") || null],
              ["Driver", salesman.driver_name], ["Helper", salesman.helper_name]] as const).map(([k, v]) => (
              <div key={k}><dt className="text-xs font-bold uppercase tracking-wide text-ink-soft">{k}</dt><dd className="font-bold">{v ?? <span className="font-normal text-red-600">Not set</span>}</dd></div>
            ))}
          </dl>
        )}
      </section>

      <section className="panel">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="font-serif text-lg font-bold">Items</h2>
          <Button type="button" variant="ghost" disabled={!customer} onClick={() => setLines([...lines, blank()])}><Plus className="h-4 w-4" />Add product</Button>
        </div>
        {!customer && <p className="px-5 py-8 text-sm text-ink-soft">Choose a customer first. Their price level decides which products and prices you can use.</p>}
        {customer && prices.data && !priced.length && <div className="p-4"><ErrorNote message={`No products are priced for ${customer.price_level_name} yet. Set prices on the Pricing page first.`} /></div>}
        {fields.lines && <div className="p-4 pb-0"><ErrorNote message={fields.lines} /></div>}
        {customer && (
          <div className="divide-y divide-line">
            {lines.map((l, i) => {
              const p = byId(l.productId); const n = net(l); const q = Number(l.qty) || 0;
              return (
                <div key={i} className="grid items-start gap-3 p-4 sm:grid-cols-[1fr_6rem_7rem_6rem_2.5rem]">
                  <div>
                    <Select aria-label="Product" value={l.productId} onChange={(e) => setLine(i, { productId: e.target.value })}>
                      <option value="">Choose a product</option>
                      {priced.map((x) => <option key={x.product_id} value={x.product_id}>{x.sku} · {x.name}</option>)}
                    </Select>
                    {p && n != null && q > 0 && (
                      <p className="mt-1 text-xs text-ink-soft tabular-nums">
                        {nf.format(q * pcsPerUnit(p, l.unit))} PCS · {peso(n)} per {l.unit} · line total <b className="text-ink">{peso(q * n)}</b>
                      </p>
                    )}
                    {fields[`lines.${i}.qty`] && <p className="mt-1 text-xs text-red-600">{fields[`lines.${i}.qty`]}</p>}
                    {fields[`lines.${i}.discountPct`] && <p className="mt-1 text-xs text-red-600">{fields[`lines.${i}.discountPct`]}</p>}
                  </div>
                  <Input aria-label="Quantity" inputMode="numeric" placeholder="Qty" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value.replace(/\D/g, "") })} />
                  <Select aria-label="Unit" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value as Unit })}>
                    <option>BOX</option><option>PACK</option><option>PCS</option>
                  </Select>
                  <Input aria-label="Discount percent" inputMode="decimal" placeholder="Disc %" value={l.discount} onChange={(e) => setLine(i, { discount: e.target.value.replace(/[^\d.]/g, "") })} />
                  <button type="button" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, k) => k !== i))}
                    className="grid h-10 place-items-center rounded-lg text-ink-soft hover:bg-paper disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
                </div>
              );
            })}
          </div>
        )}
        <div className="flex justify-end border-t border-line px-5 py-4 text-sm">
          <span className="text-ink-soft">Booking total&nbsp;</span><b className="font-serif text-xl tabular-nums">{peso(total)}</b>
        </div>
      </section>

      <p className="text-sm text-ink-soft">Save as draft, then a manager approves it and it goes onto the picklist. Stock moves and the invoice is issued only when the picklist is marked DR (delivered).</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => router.back()}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={!customer || !salesman || !requested}>{so ? "Save changes" : "Save draft"}</Button>
      </div>
    </form>
  );
}
