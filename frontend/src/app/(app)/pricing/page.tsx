"use client";
import { useEffect, useState } from "react";
import { Button, ErrorNote, Empty, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { nf, peso } from "@/lib/units";

interface Level { id: string; code: string; name: string; is_default: boolean; is_active: boolean }
interface Row { product_id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; cost_price: number; box_price: number | null }

function LevelModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try { await api("/sales/price-levels", { method: "POST", body: { code, name } }); onDone(); }
    catch (err) { const e = err as ApiError; setError(e.fields ? "Please fix the highlighted fields" : e.message); setFields(e.fields ?? {}); setBusy(false); }
  }
  return (
    <Modal title="New price level" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <Field label="Code" error={fields.code}><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="DEALER" /></Field>
        <Field label="Name" error={fields.name}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Dealer" /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Create price level</Button>
        </div>
      </form>
    </Modal>
  );
}

function PriceTable({ level, canEdit }: { level: Level; canEdit: boolean }) {
  const { data, loading, error, reload } = useApi<{ items: Row[] }>(`/sales/prices?priceLevelId=${level.id}`);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => { setDraft({}); setSaved(false); }, [level.id, data]);

  const dirty = Object.keys(draft);
  async function save() {
    setBusy(true); setSaveError(null); setSaved(false);
    try {
      await api("/sales/prices", {
        method: "PUT",
        body: { priceLevelId: level.id, prices: dirty.map((id) => ({ productId: id, boxPrice: draft[id] === "" ? null : Number(draft[id]) })) },
      });
      reload(); setSaved(true);
    } catch (err) { setSaveError((err as ApiError).message); }
    setBusy(false);
  }

  if (error) return <div className="p-4"><ErrorNote message={error} /></div>;
  if (loading && !data) return <Skeleton />;
  if (!data?.items.length) return <Empty title="No products yet" hint="Create products first, then set their prices." />;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead className="border-b border-line"><tr>
            <th className="th">Product</th><th className="th">PCS per box</th><th className="th text-right">Cost per BOX</th><th className="th text-right">Price per BOX</th><th className="th text-right">Margin</th>
          </tr></thead>
          <tbody className="divide-y divide-line">
            {data.items.map((r) => {
              const raw = draft[r.product_id] ?? (r.box_price != null ? String(r.box_price) : "");
              const price = raw === "" ? null : Number(raw);
              const margin = price != null && price > 0 ? Math.round(((price - r.cost_price) / price) * 100) : null;
              return (
                <tr key={r.product_id}>
                  <td className="td"><div className="font-bold">{r.name}</div><div className="text-xs text-ink-soft">{r.sku}</div></td>
                  <td className="td tabular-nums">{nf.format(r.pcs_per_pack * r.packs_per_box)}</td>
                  <td className="td text-right tabular-nums text-ink-soft">{peso(r.cost_price)}</td>
                  <td className="td w-44 text-right">
                    {canEdit
                      ? <Input aria-label={`Price per BOX for ${r.name}`} className="text-right tabular-nums" inputMode="decimal" placeholder="Not priced" value={raw}
                          onChange={(e) => setDraft({ ...draft, [r.product_id]: e.target.value.replace(/[^\d.]/g, "") })} />
                      : <span className="tabular-nums">{r.box_price != null ? peso(r.box_price) : "Not priced"}</span>}
                  </td>
                  <td className={`td text-right text-sm tabular-nums ${margin != null && margin < 0 ? "font-bold text-red-600" : "text-ink-soft"}`}>{margin != null ? `${margin}%` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
        <p className="text-xs text-ink-soft">PACK and PCS prices are worked out from the BOX price. A product with no price can't be booked at this level.</p>
        {canEdit && <div className="flex items-center gap-3">
          {saveError && <span className="text-sm text-red-600">{saveError}</span>}
          {saved && !dirty.length && <span className="text-sm text-logistics">Prices saved</span>}
          <Button disabled={!dirty.length} loading={busy} onClick={save}>Save {dirty.length || ""} {dirty.length === 1 ? "price" : "prices"}</Button>
        </div>}
      </div>
    </>
  );
}

export default function PricingPage() {
  const { can } = useAuth();
  const levels = useApi<{ items: Level[] }>("/sales/price-levels");
  const [levelId, setLevelId] = useState("");
  const [modal, setModal] = useState(false);
  const canEdit = can("management");
  const active = levels.data?.items.filter((l) => l.is_active) ?? [];
  const level = active.find((l) => l.id === levelId) ?? active[0];

  return (
    <>
      <PageHeader title="Pricing" subtitle="Selling price per BOX for each price level. Customers get the price of the level they are assigned."
        actions={canEdit && <Button variant="ghost" onClick={() => setModal(true)}>New price level</Button>} />
      {levels.error ? <ErrorNote message={levels.error} />
        : !levels.data ? <div className="panel"><Skeleton /></div>
        : !level ? <div className="panel"><Empty title="No price levels yet" hint={canEdit ? "Create one, for example Wholesale or Dealer." : undefined} /></div>
        : (
          <>
            <Select className="mb-4 max-w-[14rem]" value={level.id} onChange={(e) => setLevelId(e.target.value)} aria-label="Price level">
              {active.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
            <div className="panel"><PriceTable level={level} canEdit={canEdit} /></div>
          </>
        )}
      {modal && <LevelModal onClose={() => setModal(false)} onDone={() => { setModal(false); levels.reload(); }} />}
    </>
  );
}
