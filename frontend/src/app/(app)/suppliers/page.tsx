"use client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Supplier {
  id: string; code: string; name: string; contact_name: string | null; phone: string | null; email: string | null;
  address: string | null; payment_terms: string | null; is_active: boolean; open_orders: number; tin: string | null; vat_type: string; default_atc: string | null;
}

function SupplierModal({ supplier, onClose, onDone }: { supplier?: Supplier; onClose: () => void; onDone: () => void }) {
  const atc = useApi<{ items: { code: string; description: string; rate: number; is_active: boolean }[] }>("/accounting/atc");
  const [f, setF] = useState({
    code: supplier?.code ?? "", name: supplier?.name ?? "", contact_name: supplier?.contact_name ?? "", phone: supplier?.phone ?? "",
    email: supplier?.email ?? "", address: supplier?.address ?? "", payment_terms: supplier?.payment_terms ?? "", tin: supplier?.tin ?? "", vat_type: supplier?.vat_type ?? "VATABLE", default_atc: supplier?.default_atc ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try {
      await api(supplier ? `/suppliers/${supplier.id}` : "/suppliers", { method: supplier ? "PATCH" : "POST", body: f });
      onDone();
    } catch (err) {
      const e = err as ApiError;
      setError(e.fields ? "Please fix the highlighted fields" : e.message); setFields(e.fields ?? {}); setBusy(false);
    }
  }

  return (
    <Modal title={supplier ? "Edit supplier" : "New supplier"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
          <Field label="Code" error={fields.code}><Input value={f.code} onChange={set("code")} placeholder="SUP-X" /></Field>
          <Field label="Name" error={fields.name}><Input value={f.name} onChange={set("name")} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Contact person" error={fields.contact_name}><Input value={f.contact_name} onChange={set("contact_name")} /></Field>
          <Field label="Phone" error={fields.phone}><Input value={f.phone} onChange={set("phone")} /></Field>
          <Field label="Email" error={fields.email}><Input type="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="TIN" hint="e.g. 123-456-789-000" error={fields.tin}><Input value={f.tin} onChange={set("tin")} /></Field>
          <Field label="VAT status" hint="Input VAT can only be claimed from VAT-registered suppliers" error={fields.vat_type}>
            <Select value={f.vat_type} onChange={set("vat_type")}><option value="VATABLE">VAT-registered</option><option value="NON_VAT">Non-VAT</option><option value="VAT_EXEMPT">VAT-exempt</option></Select></Field>
          <Field label="Default withholding ATC" hint="Pre-filled when you pay this supplier. Leave empty if you don't withhold" error={fields.default_atc}>
            <Select value={f.default_atc} onChange={set("default_atc")}><option value="">None</option>{(atc.data?.items ?? []).filter((a) => a.is_active).map((a) => <option key={a.code} value={a.code}>{a.code} · {a.rate}% · {a.description.slice(0, 40)}</option>)}</Select></Field>
          <Field label="Payment terms" hint="For example, 30 days" error={fields.payment_terms}><Input value={f.payment_terms} onChange={set("payment_terms")} /></Field>
        </div>
        <Field label="Address" error={fields.address}><Input value={f.address} onChange={set("address")} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{supplier ? "Save changes" : "Create supplier"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function SuppliersPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<{ supplier?: Supplier } | null>(null);
  const suppliers = useApi<{ items: Supplier[] }>(`/suppliers${search ? `?search=${encodeURIComponent(search)}` : ""}`);
  const canEdit = can("procurement");

  async function toggle(s: Supplier) {
    await api(`/suppliers/${s.id}`, { method: "PATCH", body: { is_active: !s.is_active } });
    suppliers.reload();
  }

  return (
    <>
      <PageHeader title="Suppliers" subtitle="The companies you buy from, and the terms you agreed."
        actions={canEdit && <Button onClick={() => setModal({})}><Plus className="h-4 w-4" />New supplier</Button>} />
      <Input className="mb-4 max-w-xs" placeholder="Search by name or code" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search suppliers" />
      <div className="panel overflow-x-auto">
        {suppliers.error ? <div className="p-4"><ErrorNote message={suppliers.error} /></div>
          : suppliers.loading && !suppliers.data ? <Skeleton />
          : !suppliers.data?.items.length ? <Empty title="No suppliers yet" hint={canEdit ? "Add a supplier before raising a purchase order." : undefined} />
          : (
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Supplier</th><th className="th">Contact</th><th className="th">Terms</th><th className="th">Open orders</th><th className="th">Status</th>
                {canEdit && <th className="th"><span className="sr-only">Actions</span></th>}
              </tr></thead>
              <tbody className="divide-y divide-line">
                {suppliers.data.items.map((s) => (
                  <tr key={s.id} className={s.is_active ? "hover:bg-paper/60" : "bg-paper/50 text-ink-soft"}>
                    <td className="td"><div className="font-bold">{s.name}</div><div className="text-xs text-ink-soft">{s.code}</div></td>
                    <td className="td text-sm">{s.contact_name ?? "—"}<div className="text-xs text-ink-soft">{[s.phone, s.email].filter(Boolean).join(" · ")}</div></td>
                    <td className="td text-sm">{s.payment_terms ?? "—"}</td>
                    <td className="td tabular-nums">{s.open_orders}</td>
                    <td className="td">{s.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</td>
                    {canEdit && <td className="td whitespace-nowrap text-right">
                      <button className="mr-4 text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ supplier: s })}>Edit</button>
                      <button className="text-sm font-bold text-ink-soft hover:underline" onClick={() => toggle(s)}>{s.is_active ? "Deactivate" : "Reactivate"}</button>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {modal && <SupplierModal supplier={modal.supplier} onClose={() => setModal(null)} onDone={() => { setModal(null); suppliers.reload(); }} />}
    </>
  );
}
