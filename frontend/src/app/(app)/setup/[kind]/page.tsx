"use client";
import { Plus } from "lucide-react";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface SetupField { key: string; label: string; type?: "text" | "number"; max?: number }
interface Item { id: string; code: string; name: string; details: Record<string, string | number | null>; is_active: boolean }
interface List { kind: string; label: string; blurb: string; codeLabel: string; nameLabel: string; fields: SetupField[]; items: Item[] }
interface Loc { id: string; code: string; name: string; type: "WAREHOUSE" | "VEHICLE"; is_active: boolean; stock_pcs: number; model?: string | null; plate_no?: string | null }

/** Shared add/edit dialog: a code (fixed once created), a name, and whatever extra fields the list needs. */
function EntryModal({ title, codeLabel, nameLabel, fields, item, onSave, onClose }: {
  title: string; codeLabel: string; nameLabel: string; fields: SetupField[];
  item?: { code: string; name: string; details: Record<string, string | number | null> };
  onSave: (v: { code: string; name: string; details: Record<string, string> }) => Promise<void>; onClose: () => void;
}) {
  const [f, setF] = useState({ code: item?.code ?? "", name: item?.name ?? "" });
  const [d, setD] = useState<Record<string, string>>(Object.fromEntries(fields.map((x) => [x.key, String(item?.details?.[x.key] ?? "")])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setErrs({});
    try { await onSave({ ...f, details: d }); }
    catch (err) {
      const x = err as ApiError;
      setError(x.fields ? "Please fix the highlighted fields" : x.message); setErrs(x.fields ?? {}); setBusy(false);
    }
  }
  return (
    <Modal title={title} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field label={codeLabel} hint={item ? "Can't be changed" : undefined} error={errs.code}>
            <Input autoFocus={!item} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} disabled={!!item} />
          </Field>
          <Field label={nameLabel} error={errs.name}><Input autoFocus={!!item} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        </div>
        {fields.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            {fields.map((x) => (
              <Field key={x.key} label={x.label} error={errs[`details.${x.key}`] ?? errs[x.key]}>
                <Input type={x.type === "number" ? "number" : "text"} step="any" value={d[x.key]} onChange={(e) => setD({ ...d, [x.key]: e.target.value })} />
              </Field>
            ))}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{item ? "Save changes" : "Add"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function SetupList({ kind }: { kind: string }) {
  const { can } = useAuth();
  const canEdit = can("management");
  const { data, loading, error, reload } = useApi<List>(`/setup/${kind}`);
  const [modal, setModal] = useState<{ item?: Item } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function toggle(i: Item) {
    setActionError(null);
    try { await api(`/setup/${kind}/${i.id}`, { method: "PATCH", body: { is_active: !i.is_active } }); reload(); }
    catch (e) { setActionError((e as ApiError).message); }
  }
  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <div className="panel"><Skeleton /></div>;
  if (!data) return null;

  return (
    <>
      <PageHeader title={data.label} subtitle={data.blurb}
        actions={canEdit && <Button onClick={() => setModal({})}><Plus className="h-4 w-4" />Add</Button>} />
      {actionError && <div className="mb-4"><ErrorNote message={actionError} /></div>}
      <div className="panel overflow-x-auto">
        {!data.items.length ? <Empty title={`No ${data.label.toLowerCase()} entries yet`} hint={canEdit ? "Use Add to create the first one." : "Management maintains this list."} /> : (
          <table className="w-full min-w-[640px]">
            <thead className="border-b border-line"><tr>
              <th className="th">{data.codeLabel}</th><th className="th">{data.nameLabel}</th>
              {data.fields.map((f) => <th key={f.key} className="th">{f.label}</th>)}
              <th className="th">Status</th>{canEdit && <th className="th"><span className="sr-only">Actions</span></th>}
            </tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((i) => (
                <tr key={i.id} className={i.is_active ? "hover:bg-paper/60" : "bg-paper/50 text-ink-soft"}>
                  <td className="td font-bold">{i.code}</td><td className="td">{i.name}</td>
                  {data.fields.map((f) => <td key={f.key} className="td text-sm">{i.details?.[f.key] ?? "—"}</td>)}
                  <td className="td">{i.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</td>
                  {canEdit && <td className="td whitespace-nowrap text-right">
                    <button className="mr-4 text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ item: i })}>Edit</button>
                    <button className="text-sm font-bold text-ink-soft hover:underline" onClick={() => toggle(i)}>{i.is_active ? "Deactivate" : "Reactivate"}</button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {modal && <EntryModal title={`${modal.item ? "Edit" : "Add"} ${data.label.toLowerCase()}`} codeLabel={data.codeLabel} nameLabel={data.nameLabel} fields={data.fields} item={modal.item}
        onClose={() => setModal(null)}
        onSave={async (v) => {
          if (modal.item) await api(`/setup/${kind}/${modal.item.id}`, { method: "PATCH", body: { name: v.name, details: v.details } });
          else await api(`/setup/${kind}`, { method: "POST", body: v });
          setModal(null); reload();
        }} />}
    </>
  );
}

/** Warehouse and Truck Profile are the stock locations the rest of the system already uses. */
function LocationList({ type }: { type: "WAREHOUSE" | "VEHICLE" }) {
  const { can } = useAuth();
  const canEdit = can("warehouse", "logistics");
  const word = type === "WAREHOUSE" ? "warehouse" : "truck";
  const { data, loading, error, reload } = useApi<{ items: Loc[] }>(`/locations/manage?type=${type}`);
  const [modal, setModal] = useState<{ item?: Loc } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function toggle(l: Loc) {
    setActionError(null);
    try { await api(`/locations/${l.id}`, { method: "PATCH", body: { is_active: !l.is_active } }); reload(); }
    catch (e) { setActionError((e as ApiError).message); }
  }
  return (
    <>
      <PageHeader title={type === "WAREHOUSE" ? "Warehouse" : "Truck Profile"}
        subtitle={type === "WAREHOUSE" ? "Places where stock is kept. Purchases are received into a warehouse and routes load from one." : "Trucks and vans used by the salesmen. Record the model and plate number here; they show on bookings and the picklist."}
        actions={canEdit && <Button onClick={() => setModal({})}><Plus className="h-4 w-4" />Add {word}</Button>} />
      {(error || actionError) && <div className="mb-4"><ErrorNote message={(error || actionError)!} /></div>}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton />
          : !data?.items.length ? <Empty title={`No ${word}s yet`} hint={canEdit ? `Use Add ${word} to create one.` : undefined} /> : (
          <table className="w-full min-w-[560px]">
            <thead className="border-b border-line"><tr>
              <th className="th">{type === "WAREHOUSE" ? "Code" : "Truck code"}</th><th className="th">Name</th>{type === "VEHICLE" && <><th className="th">Model</th><th className="th">Plate no.</th></>}<th className="th">Stock (PCS)</th><th className="th">Status</th>
              {canEdit && <th className="th"><span className="sr-only">Actions</span></th>}
            </tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((l) => (
                <tr key={l.id} className={l.is_active ? "hover:bg-paper/60" : "bg-paper/50 text-ink-soft"}>
                  <td className="td font-bold">{l.code}</td><td className="td">{l.name}</td>{type === "VEHICLE" && <><td className="td text-sm">{l.model ?? "—"}</td><td className="td text-sm">{l.plate_no ?? "—"}</td></>}<td className="td tabular-nums">{l.stock_pcs.toLocaleString()}</td>
                  <td className="td">{l.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</td>
                  {canEdit && <td className="td whitespace-nowrap text-right">
                    <button className="mr-4 text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ item: l })}>Edit</button>
                    <button className="text-sm font-bold text-ink-soft hover:underline" onClick={() => toggle(l)}>{l.is_active ? "Deactivate" : "Reactivate"}</button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {modal && <EntryModal title={`${modal.item ? "Edit" : "Add"} ${word}`} codeLabel={type === "WAREHOUSE" ? "Code" : "Truck code"} nameLabel="Name" fields={type === "VEHICLE" ? [{ key: "model", label: "Model" }, { key: "plateNo", label: "Plate number" }] : []}
        item={modal.item ? { code: modal.item.code, name: modal.item.name, details: { model: modal.item.model ?? null, plateNo: modal.item.plate_no ?? null } } : undefined}
        onClose={() => setModal(null)}
        onSave={async (v) => {
          if (modal.item) await api(`/locations/${modal.item.id}`, { method: "PATCH", body: { name: v.name, ...(type === "VEHICLE" ? { model: v.details.model || null, plateNo: v.details.plateNo || null } : {}) } });
          else await api("/locations", { method: "POST", body: { code: v.code, name: v.name, type, ...(type === "VEHICLE" ? { model: v.details.model || null, plateNo: v.details.plateNo || null } : {}) } });
          setModal(null); reload();
        }} />}
    </>
  );
}

export default function SetupPage() {
  const { kind } = useParams<{ kind: string }>();
  if (kind === "warehouse") return <LocationList type="WAREHOUSE" />;
  if (kind === "truck-profile") return <LocationList type="VEHICLE" />;
  return <SetupList key={kind} kind={kind} />;
}
