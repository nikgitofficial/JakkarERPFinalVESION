"use client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { peso } from "@/lib/units";

interface Customer {
  id: string; code: string; name: string; contact_name: string | null; phone: string | null; email: string | null;
  address: string | null; area: string | null; price_level_id: string; price_level_name: string;
  credit_limit: number | null; payment_terms: string | null; is_active: boolean; tin: string | null; vat_type: string;
}
interface Level { id: string; name: string; is_active: boolean }

function CustomerModal({ customer, levels, onClose, onDone }:
  { customer?: Customer; levels: Level[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    code: customer?.code ?? "", name: customer?.name ?? "", contact_name: customer?.contact_name ?? "", phone: customer?.phone ?? "",
    email: customer?.email ?? "", address: customer?.address ?? "", area: customer?.area ?? "",
    price_level_id: customer?.price_level_id ?? levels.find((l) => l.is_active)?.id ?? "",
    credit_limit: customer?.credit_limit != null ? String(customer.credit_limit) : "", payment_terms: customer?.payment_terms ?? "",
    tin: customer?.tin ?? "", vat_type: customer?.vat_type ?? "VATABLE",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try {
      await api(customer ? `/customers/${customer.id}` : "/customers", { method: customer ? "PATCH" : "POST", body: f });
      onDone();
    } catch (err) {
      const e = err as ApiError;
      setError(e.fields ? "Please fix the highlighted fields" : e.message); setFields(e.fields ?? {}); setBusy(false);
    }
  }

  return (
    <Modal title={customer ? "Edit customer" : "New customer"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
          <Field label="Code" error={fields.code}><Input value={f.code} onChange={set("code")} placeholder="CUS-002" /></Field>
          <Field label="Name" error={fields.name}><Input value={f.name} onChange={set("name")} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Price level" hint="Applied automatically to every booking" error={fields.price_level_id}>
            <Select value={f.price_level_id} onChange={set("price_level_id")}>
              <option value="">Choose a price level</option>
              {levels.filter((l) => l.is_active || l.id === customer?.price_level_id).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label="Delivery area" hint="Used to group deliveries into routes" error={fields.area}><Input value={f.area} onChange={set("area")} placeholder="North" /></Field>
          <Field label="Credit limit (₱)" hint="Optional. Leave empty for no limit" error={fields.credit_limit}><Input inputMode="decimal" value={f.credit_limit} onChange={(e) => setF({ ...f, credit_limit: e.target.value.replace(/[^\d.]/g, "") })} /></Field>
          <Field label="Payment terms" hint="For example, 15 days" error={fields.payment_terms}><Input value={f.payment_terms} onChange={set("payment_terms")} /></Field>
          <Field label="TIN" hint="Tax Identification Number, e.g. 123-456-789-000" error={fields.tin}><Input value={f.tin} onChange={set("tin")} placeholder="123-456-789-000" /></Field>
          <Field label="VAT status" hint="How sales to this customer are taxed" error={fields.vat_type}>
            <Select value={f.vat_type} onChange={set("vat_type")}><option value="VATABLE">VATable (12%)</option><option value="VAT_EXEMPT">VAT-exempt</option><option value="ZERO_RATED">Zero-rated</option></Select></Field>
          <Field label="Contact person" error={fields.contact_name}><Input value={f.contact_name} onChange={set("contact_name")} /></Field>
          <Field label="Phone" error={fields.phone}><Input value={f.phone} onChange={set("phone")} /></Field>
        </div>
        <Field label="Email" error={fields.email}><Input type="email" value={f.email} onChange={set("email")} /></Field>
        <Field label="Address" error={fields.address}><Input value={f.address} onChange={set("address")} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{customer ? "Save changes" : "Create customer"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function CustomersPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<{ customer?: Customer } | null>(null);
  const customers = useApi<{ items: Customer[] }>(`/customers?includeInactive=true${search ? `&search=${encodeURIComponent(search)}` : ""}`);
  const levels = useApi<{ items: Level[] }>("/sales/price-levels");
  const canEdit = can("sales");

  async function toggle(c: Customer) {
    await api(`/customers/${c.id}`, { method: "PATCH", body: { is_active: !c.is_active } });
    customers.reload();
  }

  return (
    <>
      <PageHeader title="Customers" subtitle="Each customer has a price level, a delivery area and, if you grant credit, a limit."
        actions={canEdit && levels.data && <Button onClick={() => setModal({})}><Plus className="h-4 w-4" />New customer</Button>} />
      <Input className="mb-4 max-w-xs" placeholder="Search by name, code or area" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search customers" />
      <div className="panel overflow-x-auto">
        {customers.error ? <div className="p-4"><ErrorNote message={customers.error} /></div>
          : customers.loading && !customers.data ? <Skeleton />
          : !customers.data?.items.length ? <Empty title="No customers yet" hint={canEdit ? "Add a customer before taking a booking." : undefined} />
          : (
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Customer</th><th className="th">Area</th><th className="th">Price level</th><th className="th">Credit</th><th className="th">Status</th>
                {canEdit && <th className="th"><span className="sr-only">Actions</span></th>}
              </tr></thead>
              <tbody className="divide-y divide-line">
                {customers.data.items.map((c) => (
                  <tr key={c.id} className={c.is_active ? "hover:bg-paper/60" : "bg-paper/50 text-ink-soft"}>
                    <td className="td"><div className="font-bold">{c.name}</div><div className="text-xs text-ink-soft">{[c.code, c.contact_name, c.phone].filter(Boolean).join(" · ")}</div></td>
                    <td className="td text-sm">{c.area ?? "—"}</td>
                    <td className="td text-sm">{c.price_level_name}</td>
                    <td className="td text-sm tabular-nums">{c.credit_limit != null ? peso(c.credit_limit) : "No limit"}<div className="text-xs text-ink-soft">{c.payment_terms ?? ""}</div></td>
                    <td className="td">{c.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</td>
                    {canEdit && <td className="td whitespace-nowrap text-right">
                      <button className="mr-4 text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ customer: c })}>Edit</button>
                      <button className="text-sm font-bold text-ink-soft hover:underline" onClick={() => toggle(c)}>{c.is_active ? "Deactivate" : "Reactivate"}</button>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {modal && levels.data && <CustomerModal customer={modal.customer} levels={levels.data.items} onClose={() => setModal(null)} onDone={() => { setModal(null); customers.reload(); }} />}
    </>
  );
}
