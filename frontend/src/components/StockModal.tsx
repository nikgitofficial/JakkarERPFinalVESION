"use client";
import { useState } from "react";
import { Button, ErrorNote, Field, Input, Modal, Select } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { Unit, nf, pcsPerUnit } from "@/lib/units";

export type StockMode = "receive" | "adjust" | "transfer";
interface Product { id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number }
interface Location { id: string; code: string; name: string }

const copy: Record<StockMode, { title: string; cta: string }> = {
  receive: { title: "Receive stock", cta: "Receive stock" },
  adjust: { title: "Adjust stock", cta: "Post adjustment" },
  transfer: { title: "Transfer stock", cta: "Transfer stock" },
};

export function StockModal({ mode, productId, locationId, onClose, onDone }:
  { mode: StockMode; productId?: string; locationId?: string; onClose: () => void; onDone: () => void }) {
  const products = useApi<{ items: Product[] }>("/products");
  const locations = useApi<{ items: Location[] }>("/locations");

  const [pid, setPid] = useState(productId ?? "");
  const [loc, setLoc] = useState(locationId ?? "");
  const [toLoc, setToLoc] = useState("");
  const [unit, setUnit] = useState<Unit>("BOX");
  const [qty, setQty] = useState("");
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [ref, setRef] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const product = products.data?.items.find((p) => p.id === pid);
  const n = Number(qty);
  const preview = product && n > 0 && Number.isInteger(n) ? n * pcsPerUnit(product, unit) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    const common = { productId: pid, unit, qty: n };
    try {
      if (mode === "receive") await api("/inventory/receive", { method: "POST", body: { ...common, locationId: loc, referenceNo: ref, reason } });
      if (mode === "adjust") await api("/inventory/adjust", { method: "POST", body: { ...common, locationId: loc, direction, referenceNo: ref, reason } });
      if (mode === "transfer") await api("/inventory/transfer", { method: "POST", body: { ...common, fromLocationId: loc, toLocationId: toLoc, reason } });
      onDone();
    } catch (err) {
      const e = err as ApiError;
      setError(e.fields ? "Please fix the highlighted fields" : e.message);
      setFields(e.fields ?? {});
      setBusy(false);
    }
  }

  const locOptions = locations.data?.items ?? [];
  return (
    <Modal title={copy[mode].title} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}

        <Field label="Product" error={fields.productId}>
          <Select value={pid} onChange={(e) => setPid(e.target.value)} required>
            <option value="">Choose a product</option>
            {products.data?.items.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
          </Select>
        </Field>

        <div className={mode === "transfer" ? "grid gap-4 sm:grid-cols-2" : ""}>
          <Field label={mode === "transfer" ? "From" : "Location"} error={fields.locationId ?? fields.fromLocationId}>
            <Select value={loc} onChange={(e) => setLoc(e.target.value)} required>
              <option value="">Choose a location</option>
              {locOptions.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          {mode === "transfer" && (
            <Field label="To" error={fields.toLocationId}>
              <Select value={toLoc} onChange={(e) => setToLoc(e.target.value)} required>
                <option value="">Choose a location</option>
                {locOptions.filter((l) => l.id !== loc).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
          )}
        </div>

        {mode === "adjust" && (
          <Field label="Direction">
            <Select value={direction} onChange={(e) => setDirection(e.target.value as "IN" | "OUT")}>
              <option value="IN">Add stock (count was higher)</option>
              <option value="OUT">Remove stock (count was lower, damaged, missing)</option>
            </Select>
          </Field>
        )}

        <div className="grid grid-cols-[1fr_8rem] gap-3">
          <Field label="Quantity" error={fields.qty}>
            <Input inputMode="numeric" placeholder="0" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))} required />
          </Field>
          <Field label="Unit">
            <Select value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
              <option>BOX</option><option>PACK</option><option>PCS</option>
            </Select>
          </Field>
        </div>

        {product && (
          <p className="rounded-lg bg-warehouse-50 px-3 py-2 text-sm text-warehouse">
            {preview !== null
              ? <>The system will record <b className="tabular-nums">{nf.format(preview)} PCS</b> ({qty} {unit} × {nf.format(pcsPerUnit(product, unit))}).</>
              : <>1 PACK = {product.pcs_per_pack} PCS and 1 BOX = {nf.format(pcsPerUnit(product, "BOX"))} PCS for this product.</>}
          </p>
        )}

        {mode !== "transfer" && (
          <Field label={mode === "receive" ? "Purchase order or delivery number" : "Count sheet number"} hint="Optional" error={fields.referenceNo}>
            <Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder={mode === "receive" ? "PO-0231" : ""} />
          </Field>
        )}
        <Field label={mode === "adjust" ? "Reason" : "Note"} hint={mode === "adjust" ? "Required, so every difference can be explained" : "Optional"} error={fields.reason}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{copy[mode].cta}</Button>
        </div>
      </form>
    </Modal>
  );
}
