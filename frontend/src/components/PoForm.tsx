"use client";
import { Plus, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button, ErrorNote, Field, Input, Select } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { Unit, nf, peso, pcsPerUnit } from "@/lib/units";

interface Product { id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; cost_price: number; is_active: boolean }
interface Line { productId: string; unit: Unit; qty: string; unitPrice: string }
export interface PoInitial {
  id: string; supplier_id: string; location_id: string; expected_date: string | null; notes: string | null; vendor_ref?: string | null; order_deadline?: string | null; status?: string;
  lines: { product_id: string; unit: Unit; qty: number; unit_price: number }[];
}

export function PoForm({ po }: { po?: PoInitial }) {
  const router = useRouter();
  const sp = useSearchParams();
  const suppliers = useApi<{ items: { id: string; name: string; is_active: boolean }[] }>("/suppliers");
  const locations = useApi<{ items: { id: string; name: string; type: string }[] }>("/locations");
  const products = useApi<{ items: Product[] }>("/products");

  const [supplierId, setSupplierId] = useState(po?.supplier_id ?? sp.get("supplier") ?? "");
  const [locationId, setLocationId] = useState(po?.location_id ?? "");
  const [expected, setExpected] = useState(po?.expected_date?.slice(0, 10) ?? "");
  const [notes, setNotes] = useState(po?.notes ?? "");
  const [vendorRef, setVendorRef] = useState(po?.vendor_ref ?? "");
  const [deadline, setDeadline] = useState(po?.order_deadline?.slice(0, 10) ?? "");
  const [lines, setLines] = useState<Line[]>(() => {
    if (po) return po.lines.map((l) => ({ productId: l.product_id, unit: l.unit, qty: String(l.qty), unitPrice: String(l.unit_price) }));
    // Prefilled from reorder suggestions: items=productId~unit~qty~price,...
    const items = sp.get("items")?.split(",").filter(Boolean).map((s) => {
      const [productId, unit, qty, price] = s.split("~");
      return { productId, unit: (unit as Unit) || "BOX", qty: qty || "", unitPrice: price || "" };
    });
    return items?.length ? items : [{ productId: "", unit: "BOX", qty: "", unitPrice: "" }];
  });
  const [busy, setBusy] = useState<"draft" | "order" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const warehouses = useMemo(() => locations.data?.items.filter((l) => l.type === "WAREHOUSE") ?? [], [locations.data]);
  useEffect(() => { if (!locationId && warehouses.length === 1) setLocationId(warehouses[0].id); }, [warehouses, locationId]);

  const byId = (id: string) => products.data?.items.find((p) => p.id === id);
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0);

  function pickProduct(i: number, productId: string) {
    const p = byId(productId);
    // Suggest the product's cost per BOX as the starting price.
    setLine(i, { productId, unit: "BOX", unitPrice: p && !lines[i].unitPrice ? String(p.cost_price) : lines[i].unitPrice });
  }

  async function save(placeOrder: boolean) {
    setBusy(placeOrder ? "order" : "draft"); setError(null); setFields({});
    try {
      const body = {
        supplierId, locationId, expectedDate: expected || null, vendorRef: vendorRef || null, orderDeadline: deadline || null, notes, placeOrder,
        lines: lines.map((l) => ({ productId: l.productId, unit: l.unit, qty: Number(l.qty), unitPrice: Number(l.unitPrice || 0) })),
      };
      const r = await api<{ id: string }>(po ? `/purchasing/orders/${po.id}` : "/purchasing/orders", { method: po ? "PUT" : "POST", body });
      router.replace(`/purchasing/${r.id}`);
    } catch (err) {
      const e = err as ApiError;
      setError(e.fields ? "Please fix the highlighted fields" : e.message);
      setFields(e.fields ?? {});
      setBusy(null);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); save(true); }} className="space-y-6" noValidate>
      {error && <ErrorNote message={error} />}
      <section className="panel grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Supplier" error={fields.supplierId}>
          <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Choose a supplier</option>
            {suppliers.data?.items.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="Deliver to" error={fields.locationId}>
          <Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">Choose a warehouse</option>
            {warehouses.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label="Vendor reference" hint="Optional. The vendor's quote or order number" error={fields.vendorRef}>
          <Input value={vendorRef} onChange={(e) => setVendorRef(e.target.value)} />
        </Field>
        <Field label="Order deadline" hint="Optional. Reply by this date or the RFQ is late" error={fields.orderDeadline}>
          <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </Field>
        <Field label="Receipt date" hint="Optional. When the goods should arrive" error={fields.expectedDate}>
          <Input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} />
        </Field>
      </section>

      <section className="panel">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="font-serif text-lg font-bold">Items</h2>
          <Button type="button" variant="ghost" onClick={() => setLines([...lines, { productId: "", unit: "BOX", qty: "", unitPrice: "" }])}>
            <Plus className="h-4 w-4" />Add product
          </Button>
        </div>
        {fields.lines && <div className="p-4 pb-0"><ErrorNote message={fields.lines} /></div>}
        <div className="divide-y divide-line">
          {lines.map((l, i) => {
            const p = byId(l.productId);
            const pcs = p && Number(l.qty) > 0 ? Number(l.qty) * pcsPerUnit(p, l.unit) : null;
            return (
              <div key={i} className="grid items-start gap-3 p-4 sm:grid-cols-[1fr_6rem_7rem_8rem_2.5rem]">
                <div>
                  <Select aria-label="Product" value={l.productId} onChange={(e) => pickProduct(i, e.target.value)}>
                    <option value="">Choose a product</option>
                    {products.data?.items.filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.sku} · {x.name}</option>)}
                  </Select>
                  {pcs !== null && <p className="mt-1 text-xs text-ink-soft tabular-nums">{nf.format(pcs)} PCS · line total {peso(Number(l.qty) * Number(l.unitPrice || 0))}</p>}
                  {fields[`lines.${i}.qty`] && <p className="mt-1 text-xs text-red-600">{fields[`lines.${i}.qty`]}</p>}
                </div>
                <Input aria-label="Quantity" inputMode="numeric" placeholder="Qty" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value.replace(/\D/g, "") })} />
                <Select aria-label="Unit" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value as Unit })}>
                  <option>BOX</option><option>PACK</option><option>PCS</option>
                </Select>
                <Input aria-label={`Price per ${l.unit}`} inputMode="decimal" placeholder={`₱ per ${l.unit}`} value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value.replace(/[^\d.]/g, "") })} />
                <button type="button" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, k) => k !== i))}
                  className="grid h-10 place-items-center rounded-lg text-ink-soft hover:bg-paper disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
              </div>
            );
          })}
        </div>
        <div className="flex justify-end border-t border-line px-5 py-4 text-sm">
          <span className="text-ink-soft">Order total&nbsp;</span><b className="font-serif text-xl tabular-nums">{peso(total)}</b>
        </div>
      </section>

      <Field label="Terms and notes to supplier" hint="Optional"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => router.back()}>Cancel</Button>
        <Button type="button" variant="ghost" loading={busy === "draft"} disabled={busy !== null} onClick={() => save(false)}>Save RFQ</Button>
        <Button type="submit" loading={busy === "order"} disabled={busy !== null}>Confirm order</Button>
      </div>
    </form>
  );
}
