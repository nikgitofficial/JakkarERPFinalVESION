"use client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt } from "@/lib/units";

interface Scrap {
  id: string; scrap_no: string; status: "DRAFT" | "DONE" | "CANCELLED"; unit: string; qty: number; reason: string; source_ref: string | null;
  created_at: string; validated_at: string | null; sku: string; product_name: string; location_name: string; created_by_name: string; validated_by_name: string | null;
}
interface Product { id: string; sku: string; name: string }
interface Loc { id: string; name: string; type: string }
const tone = { DRAFT: "neutral", DONE: "good", CANCELLED: "bad" } as const;

function NewScrap({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const products = useApi<{ items: Product[] }>("/products");
  const locations = useApi<{ items: Loc[] }>("/locations");
  const [f, setF] = useState({ productId: "", locationId: "", unit: "PCS", qty: "", reason: "", sourceRef: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setErrs({});
    try { await api("/scrap", { method: "POST", body: { ...f, qty: Number(f.qty || 0), sourceRef: f.sourceRef || null } }); onDone(); }
    catch (err) { const x = err as ApiError; setError(x.fields ? "Please fix the highlighted fields" : x.message); setErrs(x.fields ?? {}); setBusy(false); }
  }
  return (
    <Modal title="New scrap order" onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Product" error={errs.productId}>
            <Select value={f.productId} onChange={set("productId")}><option value="">Choose a product</option>{products.data?.items.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</Select>
          </Field>
          <Field label="Source location" error={errs.locationId}>
            <Select value={f.locationId} onChange={set("locationId")}><option value="">Choose a location</option>{locations.data?.items.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
          </Field>
          <Field label="Quantity" error={errs.qty}><Input inputMode="numeric" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value.replace(/\D/g, "") })} /></Field>
          <Field label="Unit"><Select value={f.unit} onChange={set("unit")}><option>BOX</option><option>PACK</option><option>PCS</option></Select></Field>
        </div>
        <Field label="Reason" error={errs.reason}><Input value={f.reason} onChange={set("reason")} placeholder="Damaged, expired, spoiled..." /></Field>
        <Field label="Source document" hint="Optional. For example the delivery or receipt it came from"><Input value={f.sourceRef} onChange={set("sourceRef")} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Save draft</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function ScrapPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const { data, loading, error, reload } = useApi<{ items: Scrap[] }>(`/scrap${status ? `?status=${status}` : ""}`);
  const [adding, setAdding] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  async function act(id: string, what: "validate" | "cancel") {
    setActionError(null);
    try { await api(`/scrap/${id}/${what}`, { method: "POST", body: {} }); reload(); } catch (e) { setActionError((e as ApiError).message); }
  }
  return (
    <>
      <PageHeader title="Scrap orders" subtitle="Damaged or spoiled stock. Draft the order, then validate it: the stock leaves the location and the loss is posted to the journal."
        actions={can("warehouse") && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New scrap order</Button>} />
      {(error || actionError) && <div className="mb-4"><ErrorNote message={(error || actionError)!} /></div>}
      <Select className="mb-4 max-w-[12rem]" aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All statuses</option><option value="DRAFT">Draft</option><option value="DONE">Done</option><option value="CANCELLED">Cancelled</option>
      </Select>
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No scrap orders" /> : (
          <table className="w-full min-w-[780px]">
            <thead className="border-b border-line"><tr><th className="th">Scrap order</th><th className="th">Product</th><th className="th">Quantity</th><th className="th">Location</th><th className="th">Reason</th><th className="th">Status</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((s) => (
                <tr key={s.id} className="hover:bg-paper/60">
                  <td className="td font-bold">{s.scrap_no}<div className="text-xs font-normal text-ink-soft">{dt(s.created_at)} · {s.created_by_name}</div></td>
                  <td className="td text-sm">{s.product_name}<div className="text-xs text-ink-soft">{s.sku}</div></td>
                  <td className="td tabular-nums">{s.qty} {s.unit}</td>
                  <td className="td text-sm">{s.location_name}</td>
                  <td className="td text-sm text-ink-soft">{s.reason}{s.source_ref && ` · ${s.source_ref}`}</td>
                  <td className="td"><Badge tone={tone[s.status]}>{s.status[0] + s.status.slice(1).toLowerCase()}</Badge></td>
                  <td className="td whitespace-nowrap text-right">
                    {s.status === "DRAFT" && can("warehouse", "management") && <button className="mr-4 text-sm font-bold text-teal-700 hover:underline" onClick={() => act(s.id, "validate")}>Validate</button>}
                    {s.status === "DRAFT" && can("warehouse") && <button className="text-sm font-bold text-ink-soft hover:underline" onClick={() => act(s.id, "cancel")}>Cancel</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {adding && <NewScrap onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
    </>
  );
}
