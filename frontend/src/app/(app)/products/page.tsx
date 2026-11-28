"use client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Qty, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { nf, peso } from "@/lib/units";

interface Product {
  id: string; sku: string; name: string; category: string | null; pcs_per_pack: number; packs_per_box: number;
  reorder_level_pcs: number; cost_price: number; is_active: boolean; on_hand_pcs: number;
}

function ProductModal({ product, onClose, onDone }: { product?: Product; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    sku: product?.sku ?? "", name: product?.name ?? "", category: product?.category ?? "",
    pcs_per_pack: String(product?.pcs_per_pack ?? 1), packs_per_box: String(product?.packs_per_box ?? 1),
    reorder_level_pcs: String(product?.reorder_level_pcs ?? 0), cost_price: String(product?.cost_price ?? 0),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const perBox = (Number(f.pcs_per_pack) || 0) * (Number(f.packs_per_box) || 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try {
      await api(product ? `/products/${product.id}` : "/products", { method: product ? "PATCH" : "POST", body: f });
      onDone();
    } catch (err) {
      const e = err as ApiError;
      setError(e.fields ? "Please fix the highlighted fields" : e.message);
      setFields(e.fields ?? {});
      setBusy(false);
    }
  }

  return (
    <Modal title={product ? "Edit product" : "New product"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field label="SKU" error={fields.sku}><Input value={f.sku} onChange={set("sku")} placeholder="PRD-A" /></Field>
          <Field label="Name" error={fields.name}><Input value={f.name} onChange={set("name")} /></Field>
        </div>
        <Field label="Category" hint="Optional" error={fields.category}><Input value={f.category} onChange={set("category")} /></Field>

        <fieldset className="rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-bold">Packaging</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Pieces in 1 PACK" error={fields.pcs_per_pack}><Input inputMode="numeric" value={f.pcs_per_pack} onChange={set("pcs_per_pack")} /></Field>
            <Field label="Packs in 1 BOX" error={fields.packs_per_box}><Input inputMode="numeric" value={f.packs_per_box} onChange={set("packs_per_box")} /></Field>
          </div>
          <p className="mt-3 text-sm text-warehouse">
            1 BOX = {f.packs_per_box || 0} × {f.pcs_per_pack || 0} = <b className="tabular-nums">{nf.format(perBox)} PCS</b>.
            Changing this later only affects new movements; past records keep the conversion they used.
          </p>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Reorder level (PCS)" hint="Flag as low at or below this" error={fields.reorder_level_pcs}><Input inputMode="numeric" value={f.reorder_level_pcs} onChange={set("reorder_level_pcs")} /></Field>
          <Field label="Cost per BOX (₱)" error={fields.cost_price}><Input inputMode="decimal" value={f.cost_price} onChange={set("cost_price")} /></Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{product ? "Save changes" : "Create product"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function ProductsPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<{ product?: Product } | null>(null);
  const products = useApi<{ items: Product[] }>(`/products?includeInactive=true${search ? `&search=${encodeURIComponent(search)}` : ""}`);
  const canEdit = can("warehouse");

  async function toggle(p: Product) {
    await api(`/products/${p.id}`, { method: "PATCH", body: { is_active: !p.is_active } });
    products.reload();
  }

  return (
    <>
      <PageHeader title="Products" subtitle="Each product defines how many pieces make a pack and a box."
        actions={canEdit && <Button onClick={() => setModal({})}><Plus className="h-4 w-4" />New product</Button>} />
      <Input className="mb-4 max-w-xs" placeholder="Search by SKU, name or category" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search products" />

      <div className="panel overflow-x-auto">
        {products.error ? <div className="p-4"><ErrorNote message={products.error} /></div>
          : products.loading && !products.data ? <Skeleton />
          : !products.data?.items.length ? <Empty title="No products yet" hint={canEdit ? "Create a product to start tracking stock." : undefined} />
          : (
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Product</th><th className="th">Packaging</th><th className="th">Cost per BOX</th><th className="th">On hand</th><th className="th">Status</th>
                {canEdit && <th className="th"><span className="sr-only">Actions</span></th>}
              </tr></thead>
              <tbody className="divide-y divide-line">
                {products.data.items.map((p) => (
                  <tr key={p.id} className={p.is_active ? "hover:bg-paper/60" : "bg-paper/50 text-ink-soft"}>
                    <td className="td"><div className="font-bold">{p.name}</div><div className="text-xs text-ink-soft">{p.sku}{p.category ? ` · ${p.category}` : ""}</div></td>
                    <td className="td text-sm">{p.pcs_per_pack} PCS per pack<br /><span className="text-xs text-ink-soft">{nf.format(p.pcs_per_pack * p.packs_per_box)} PCS per box</span></td>
                    <td className="td tabular-nums">{peso(p.cost_price)}</td>
                    <td className="td"><Qty pcs={p.on_hand_pcs} packaging={p} /></td>
                    <td className="td">{p.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</td>
                    {canEdit && <td className="td whitespace-nowrap text-right">
                      <button className="mr-4 text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ product: p })}>Edit</button>
                      <button className="text-sm font-bold text-ink-soft hover:underline" onClick={() => toggle(p)}>{p.is_active ? "Deactivate" : "Reactivate"}</button>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {modal && <ProductModal product={modal.product} onClose={() => setModal(null)} onDone={() => { setModal(null); products.reload(); }} />}
    </>
  );
}
