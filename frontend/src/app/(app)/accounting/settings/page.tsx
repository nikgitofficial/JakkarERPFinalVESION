"use client";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, ErrorNote, Field, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { CompanySettings } from "@/lib/company";
import { peso } from "@/lib/units";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
type Form = Record<keyof CompanySettings, string>;
const blank = (c: CompanySettings): Form => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v == null ? "" : String(v)])) as Form;

function CompanyForm({ company, canEdit, onSaved }: { company: CompanySettings; canEdit: boolean; onSaved: () => void }) {
  const [f, setF] = useState<Form>(blank(company));
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [errs, setErrs] = useState<Record<string, string>>({}); const [ok, setOk] = useState(false);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setF({ ...f, [k]: e.target.value }); setOk(false); };
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setErrs({}); setOk(false);
    try { await api("/accounting/company", { method: "PUT", body: f }); setOk(true); onSaved(); }
    catch (err) { const x = err as ApiError; setError(x.fields ? "Please fix the highlighted fields" : x.message); setErrs(x.fields ?? {}); }
    setBusy(false);
  }
  const d = !canEdit;
  return (
    <form onSubmit={save} className="panel space-y-5 p-5" noValidate>
      <h2 className="font-serif text-lg font-bold">Company and BIR registration</h2>
      {error && <ErrorNote message={error} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Registered business name" error={errs.legal_name}><Input disabled={d} value={f.legal_name} onChange={set("legal_name")} /></Field>
        <Field label="Trade name" hint="Optional" error={errs.trade_name}><Input disabled={d} value={f.trade_name} onChange={set("trade_name")} /></Field>
        <Field label="TIN" hint="9 digits plus branch code" error={errs.tin}><Input disabled={d} value={f.tin} onChange={set("tin")} placeholder="123-456-789-000" /></Field>
        <Field label="Branch code" error={errs.branch_code}><Input disabled={d} value={f.branch_code} onChange={set("branch_code")} /></Field>
        <Field label="RDO code" hint="Revenue District Office" error={errs.rdo_code}><Input disabled={d} value={f.rdo_code} onChange={set("rdo_code")} /></Field>
        <Field label="Phone" error={errs.phone}><Input disabled={d} value={f.phone} onChange={set("phone")} /></Field>
        <Field label="Registered address" error={errs.address}><Input disabled={d} value={f.address} onChange={set("address")} /></Field>
        <Field label="Email" error={errs.email}><Input disabled={d} value={f.email} onChange={set("email")} /></Field>
      </div>
      <h3 className="font-bold">Taxes</h3>
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Registration" hint="VAT if sales exceed ₱3M a year, or by choice" error={errs.tax_type}>
          <Select disabled={d} value={f.tax_type} onChange={set("tax_type")}><option value="VAT">VAT-registered</option><option value="NON_VAT">Non-VAT (percentage tax)</option></Select></Field>
        <Field label="VAT rate (%)" error={errs.vat_rate}><Input disabled={d} inputMode="decimal" value={f.vat_rate} onChange={set("vat_rate")} /></Field>
        <Field label="Percentage tax (%)" hint="Non-VAT only" error={errs.percentage_tax_rate}><Input disabled={d} inputMode="decimal" value={f.percentage_tax_rate} onChange={set("percentage_tax_rate")} /></Field>
        <Field label="Income tax rate (%)" hint="Used for the estimate" error={errs.income_tax_rate}><Input disabled={d} inputMode="decimal" value={f.income_tax_rate} onChange={set("income_tax_rate")} /></Field>
      </div>
      <h3 className="font-bold">Invoice authority</h3>
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Authority to Print no." error={errs.atp_no}><Input disabled={d} value={f.atp_no} onChange={set("atp_no")} /></Field>
        <Field label="ATP date" error={errs.atp_date}><Input disabled={d} type="date" value={f.atp_date} onChange={set("atp_date")} /></Field>
        <Field label="Series from" error={errs.series_from}><Input disabled={d} value={f.series_from} onChange={set("series_from")} /></Field>
        <Field label="Series to" error={errs.series_to}><Input disabled={d} value={f.series_to} onChange={set("series_to")} /></Field>
      </div>
      <Field label="Invoice footer note" error={errs.invoice_footer}><Input disabled={d} value={f.invoice_footer} onChange={set("invoice_footer")} /></Field>
      <p className="text-xs text-ink-soft">Prices in this system are VAT-inclusive: the VAT shown on an invoice is the part of the price that is tax. Rates are configurable because the BIR revises them; confirm current rates and your registration details with your accountant.</p>
      {canEdit && <div className="flex items-center gap-3"><Button type="submit" loading={busy}>Save</Button>{ok && <span className="text-sm font-bold text-logistics">Saved</span>}</div>}
    </form>
  );
}

function AtcTable({ canEdit }: { canEdit: boolean }) {
  const { data, reload } = useApi<{ items: { code: string; description: string; rate: number; payee_type: string; is_active: boolean }[] }>("/accounting/atc");
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  async function save(a: { code: string; description: string; is_active: boolean }, rate: string, active = a.is_active) {
    setError(null);
    try { await api(`/accounting/atc/${a.code}`, { method: "PUT", body: { rate, is_active: active, description: a.description } }); setEdit((e) => { const n = { ...e }; delete n[a.code]; return n; }); reload(); }
    catch (err) { setError((err as ApiError).message); }
  }
  return (
    <section className="panel">
      <div className="border-b border-line px-5 py-4"><h2 className="font-serif text-lg font-bold">Withholding tax codes (ATC)</h2>
        <p className="text-sm text-ink-soft">Rates used when you withhold tax from suppliers or customers withhold from you. Edit a rate if the BIR changes it.</p></div>
      {error && <div className="p-4"><ErrorNote message={error} /></div>}
      <div className="overflow-x-auto"><table className="w-full min-w-[640px]"><thead className="border-b border-line"><tr><th className="th">ATC</th><th className="th">Description</th><th className="th text-right">Rate %</th><th className="th">Active</th></tr></thead>
        <tbody className="divide-y divide-line">{data?.items.map((a) => (
          <tr key={a.code}><td className="td font-bold">{a.code}</td><td className="td text-sm">{a.description}</td>
            <td className="td text-right">{canEdit ? <span className="inline-flex gap-2"><Input aria-label={`Rate for ${a.code}`} className="!w-20 text-right" value={edit[a.code] ?? String(a.rate)} onChange={(e) => setEdit({ ...edit, [a.code]: e.target.value })} />
              {edit[a.code] !== undefined && edit[a.code] !== String(a.rate) && <Button type="button" onClick={() => save(a, edit[a.code])}>Save</Button>}</span> : `${a.rate}`}</td>
            <td className="td">{canEdit ? <input type="checkbox" aria-label={`${a.code} active`} checked={a.is_active} onChange={(e) => save(a, String(a.rate), e.target.checked)} /> : a.is_active ? "Yes" : "No"}</td></tr>))}</tbody></table></div>
    </section>
  );
}

function Periods({ canClose, isAdmin }: { canClose: boolean; isAdmin: boolean }) {
  const { data, reload } = useApi<{ items: { year: number; month: number }[] }>("/accounting/periods");
  const now = new Date(); const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const [year, setYear] = useState(prev.getFullYear()); const [month, setMonth] = useState(prev.getMonth() + 1);
  const [error, setError] = useState<string | null>(null);
  async function act(path: string, y: number, m: number) { setError(null); try { await api(`/accounting/periods/${path}`, { method: "POST", body: { year: y, month: m } }); reload(); } catch (e) { setError((e as ApiError).message); } }
  return (
    <section className="panel p-5">
      <h2 className="font-serif text-lg font-bold">Closing the books</h2>
      <p className="mb-3 text-sm text-ink-soft">Once a month is filed with the BIR, close it. Nothing can be posted into a closed month, so filed numbers stay put. Only an administrator can reopen one.</p>
      {error && <div className="mb-3"><ErrorNote message={error} /></div>}
      {canClose && <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Month"><Select value={month} onChange={(e) => setMonth(Number(e.target.value))}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></Field>
        <Field label="Year"><Input className="!w-24" value={year} onChange={(e) => setYear(Number(e.target.value.replace(/\D/g, "")) || 0)} /></Field>
        <Button type="button" onClick={() => act("close", year, month)}>Close month</Button></div>}
      {!data?.items.length ? <p className="text-sm text-ink-soft">No months are closed.</p> : (
        <ul className="flex flex-wrap gap-2">{data.items.map((p) => <li key={`${p.year}-${p.month}`} className="flex items-center gap-2 rounded-full bg-paper px-3 py-1 text-sm font-bold"><Badge tone="neutral">Closed</Badge>{MONTHS[p.month - 1]} {p.year}
          {isAdmin && <button className="text-xs font-bold text-teal-700 underline" onClick={() => act("reopen", p.year, p.month)}>Reopen</button>}</li>)}</ul>)}
    </section>
  );
}

export default function AccountingSettingsPage() {
  const { can } = useAuth();
  const canEdit = can("finance");
  const { data, loading, error, reload } = useApi<CompanySettings>("/accounting/company");
  const health = useApi<{ warnings: string[]; inventory: { gl: number; stock: number } }>("/accounting/health");
  const [msg, setMsg] = useState<string | null>(null); const [syncErr, setSyncErr] = useState<string | null>(null);
  useEffect(() => { setMsg(null); }, [health.data]);
  async function sync() {
    setSyncErr(null);
    try { const r = await api<{ posted: boolean; difference: number; entry_no?: string }>("/accounting/sync-inventory", { method: "POST", body: {} }); setMsg(r.posted ? `Posted ${r.entry_no} for ${peso(r.difference)}.` : "Inventory already agrees with the stock valuation."); health.reload(); }
    catch (e) { setSyncErr((e as ApiError).message); }
  }
  return (
    <>
      <PageHeader title="Company & tax settings" subtitle="Your BIR registration, tax rates and withholding codes. These appear on invoices and drive the VAT and withholding reports." />
      {error && <ErrorNote message={error} />}
      <div className="space-y-6">
        <section className="panel p-5">
          <h2 className="mb-2 font-serif text-lg font-bold">Setup check</h2>
          {!health.data ? <Skeleton rows={2} /> : !health.data.warnings.length
            ? <p className="flex items-center gap-2 text-sm font-bold text-logistics"><CheckCircle2 className="h-4 w-4" />Everything needed for the books is in place.</p>
            : <ul className="space-y-2">{health.data.warnings.map((w) => <li key={w} className="flex gap-2 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-van" />{w}</li>)}</ul>}
          {health.data && <p className="mt-3 text-sm text-ink-soft">Inventory in the books {peso(health.data.inventory.gl)} · stock valuation {peso(health.data.inventory.stock)}</p>}
          {canEdit && <div className="mt-3 flex flex-wrap items-center gap-3"><Button type="button" variant="ghost" onClick={sync}>Sync inventory to the books</Button>{msg && <span className="text-sm font-bold text-logistics">{msg}</span>}</div>}
          {syncErr && <div className="mt-3"><ErrorNote message={syncErr} /></div>}
        </section>
        {loading && !data ? <Skeleton rows={6} /> : data && <CompanyForm key={JSON.stringify(data)} company={data} canEdit={canEdit} onSaved={() => { reload(); health.reload(); }} />}
        <AtcTable canEdit={canEdit} />
        <Periods canClose={canEdit} isAdmin={can()} />
      </div>
    </>
  );
}
