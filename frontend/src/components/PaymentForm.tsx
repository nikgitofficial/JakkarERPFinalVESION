"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { PayMethod } from "@/components/StatusBadges";
import { Button, ErrorNote, Field, Input, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useCompany } from "@/lib/company";
import { day } from "@/lib/dates";
import { peso } from "@/lib/units";

interface OpenInvoice {
  id: string; invoice_no: string; so_no: string; balance: number; issued_at: string; due_date: string | null; days_overdue: number;
}
interface Receivable { customer: { id: string; name: string; payment_terms: string | null }; invoices: OpenInvoice[]; balance: number }

const toC = (v: string | number) => Math.round((Number(v) || 0) * 100);
const fromC = (c: number) => (c / 100).toFixed(2);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function PaymentForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const customers = useApi<{ items: { id: string; code: string; name: string }[] }>("/customers");
  const trips = useApi<{ items: { id: string; trip_no: string; route_code: string; status: string }[] }>("/logistics/trips?limit=50");

  const [customerId, setCustomerId] = useState(sp.get("customer") ?? "");
  const ar = useApi<Receivable>(customerId ? `/collections/receivables/${customerId}` : null);
  const [method, setMethod] = useState<PayMethod>("CASH");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(today);
  const [tripId, setTripId] = useState("");
  const [notes, setNotes] = useState("");
  const { settings: co } = useCompany();
  const atcs = useApi<{ items: { code: string; description: string; rate: number; is_active: boolean }[] }>("/accounting/atc");
  const [withheld, setWithheld] = useState("");
  const [atc, setAtc] = useState("");
  const [cert, setCert] = useState("");
  const [hasWh, setHasWh] = useState(false);
  const [manual, setManual] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const data = ar.data && ar.data.customer.id === customerId ? ar.data : null;
  const invoices = data?.invoices ?? [];
  const amountC = toC(amount);

  // Suggested split: oldest invoice first. Editing any amount switches to manual until reset.
  const auto: Record<string, string> = {};
  let left = amountC;
  for (const i of invoices) {
    const take = Math.min(left, toC(i.balance));
    auto[i.id] = take > 0 ? fromC(take) : "";
    left -= take;
  }
  const alloc = manual ?? auto;
  const appliedC = invoices.reduce((s, i) => s + toC(alloc[i.id] ?? ""), 0);
  const diffC = amountC - appliedC;
  const tooMuch = (i: OpenInvoice) => toC(alloc[i.id] ?? "") > toC(i.balance);
  const needsRef = method !== "CASH" && !reference.trim();
  const whC = hasWh ? toC(withheld) : 0;
  const whBad = hasWh && (!atc || whC <= 0 || whC >= amountC);
  const ready = !!data && amountC > 0 && diffC === 0 && !invoices.some(tooMuch) && !needsRef && !whBad;
  const rate = atcs.data?.items.find((a) => a.code === atc)?.rate ?? 0;
  function suggestWh() {
    const base = amountC / 100 / (1 + (co?.tax_type === "VAT" ? co.vat_rate : 0) / 100);
    setWithheld((Math.round(base * rate) / 100).toFixed(2));
  }

  function changeCustomer(id: string) { setCustomerId(id); setManual(null); setAmount(""); }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try {
      const r = await api<{ id: string }>("/collections/payments", {
        method: "POST",
        body: {
          customerId, method, amount: Number(amount), referenceNo: reference, receivedDate: date, tripId, notes,
          withheldAmount: hasWh ? Number(withheld) : 0, withheldAtc: hasWh ? atc : "", cert2307No: hasWh ? cert : "",
          allocations: invoices.filter((i) => toC(alloc[i.id] ?? "") > 0).map((i) => ({ invoiceId: i.id, amount: Number(alloc[i.id]) })),
        },
      });
      router.replace(`/payments/${r.id}`);
    } catch (err) {
      const e = err as ApiError;
      setError(e.fields ? "Please fix the highlighted fields" : e.message); setFields(e.fields ?? {}); setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      {error && <ErrorNote message={error} />}
      <section className="panel grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Customer" error={fields.customerId}>
          <Select value={customerId} onChange={(e) => changeCustomer(e.target.value)}>
            <option value="">Choose a customer</option>
            {customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Payment method" error={fields.method}>
          <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
            <option value="CASH">Cash</option><option value="CHEQUE">Cheque</option><option value="BANK_TRANSFER">Bank transfer</option>
          </Select>
        </Field>
        <Field label="Amount settled (₱)" hint="Cash received plus any tax the customer withheld" error={fields.amount}>
          <Input inputMode="decimal" placeholder="0.00" value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
        </Field>
        {method !== "CASH" && (
          <Field label={method === "CHEQUE" ? "Cheque number" : "Transfer reference"} hint="Required" error={fields.referenceNo}>
            <Input value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        )}
        <Field label="Date received" error={fields.receivedDate}><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Collected on trip" hint="Optional. For route collections" error={fields.tripId}>
          <Select value={tripId} onChange={(e) => setTripId(e.target.value)}>
            <option value="">Not collected on a trip</option>
            {trips.data?.items.filter((t) => t.status === "DISPATCHED" || t.status === "COMPLETED")
              .map((t) => <option key={t.id} value={t.id}>{t.trip_no} · {t.route_code}</option>)}
          </Select>
        </Field>
      </section>

      <section className="panel space-y-4 p-5">
        <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={hasWh} onChange={(e) => setHasWh(e.target.checked)} />The customer withheld tax (they will give a BIR Form 2307)</label>
        {hasWh && (
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="ATC on the 2307" error={fields.withheldAtc}>
              <Select value={atc} onChange={(e) => setAtc(e.target.value)}><option value="">Choose…</option>
                {atcs.data?.items.filter((a) => a.is_active).map((a) => <option key={a.code} value={a.code}>{a.code} · {a.rate}%</option>)}</Select></Field>
            <Field label="Tax withheld (₱)" hint={atc ? <button type="button" className="font-bold text-teal-700 underline" onClick={suggestWh}>Suggest from {rate}% of the amount before VAT</button> : "Choose an ATC for a suggestion"} error={fields.withheldAmount}>
              <Input inputMode="decimal" value={withheld} onChange={(e) => setWithheld(e.target.value.replace(/[^\d.]/g, ""))} /></Field>
            <Field label="2307 number" hint="Optional" error={fields.cert2307No}><Input value={cert} onChange={(e) => setCert(e.target.value)} /></Field>
            <div className="text-sm"><div className="text-ink-soft">Cash to bank/hand</div><div className="mt-1 text-lg font-bold tabular-nums">{peso(Math.max(amountC - whC, 0) / 100)}</div></div>
          </div>
        )}
        {whBad && <p className="text-sm text-red-600">Choose the ATC and enter a withheld amount that is less than the payment.</p>}
      </section>

      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="font-serif text-lg font-bold">Apply to invoices</h2>
            <p className="text-sm text-ink-soft">Oldest invoice first. You can change how the payment is split.</p>
          </div>
          {data && invoices.length > 0 && (
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => setAmount(fromC(toC(data.balance)))}>Pay everything ({peso(data.balance)})</Button>
              {manual && <Button type="button" variant="ghost" onClick={() => setManual(null)}>Reset to oldest first</Button>}
            </div>
          )}
        </div>
        {fields.allocations && <div className="p-4 pb-0"><ErrorNote message={fields.allocations} /></div>}
        {!customerId ? <p className="px-5 py-8 text-sm text-ink-soft">Choose a customer to see what they owe.</p>
          : ar.error ? <div className="p-4"><ErrorNote message={ar.error} /></div>
          : !data ? <Skeleton rows={3} />
          : !invoices.length ? <p className="px-5 py-8 text-sm text-ink-soft">{data.customer.name} has no unpaid invoices.</p>
          : (
            <ul className="divide-y divide-line">
              {invoices.map((i) => (
                <li key={i.id} className="grid items-center gap-3 px-5 py-3 sm:grid-cols-[1fr_9rem_10rem]">
                  <div>
                    <div className="font-bold">{i.invoice_no} <span className="text-xs font-normal text-ink-soft">{i.so_no}</span></div>
                    <div className={`text-xs ${i.days_overdue > 0 ? "font-bold text-red-600" : "text-ink-soft"}`}>
                      {i.due_date ? `Due ${day(i.due_date)}` : "Due on receipt"}{i.days_overdue > 0 ? ` · ${i.days_overdue} days overdue` : ""}
                    </div>
                  </div>
                  <div className="text-sm tabular-nums sm:text-right"><span className="text-ink-soft">Balance&nbsp;</span><b>{peso(i.balance)}</b></div>
                  <div>
                    <Input aria-label={`Amount applied to ${i.invoice_no}`} className="text-right tabular-nums" inputMode="decimal" placeholder="0.00"
                      value={alloc[i.id] ?? ""} onChange={(e) => setManual({ ...alloc, [i.id]: e.target.value.replace(/[^\d.]/g, "") })} />
                    {tooMuch(i) && <p className="mt-1 text-xs text-red-600">More than the balance.</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4 text-sm">
          <span className={diffC === 0 && amountC > 0 ? "text-logistics" : "font-bold text-van"}>
            {amountC === 0 ? "Enter the amount received."
              : diffC === 0 ? "Fully applied."
              : diffC > 0 ? `${peso(diffC / 100)} still to apply, or reduce the amount.`
              : `${peso(-diffC / 100)} applied beyond the payment.`}
          </span>
          <span><span className="text-ink-soft">Applied&nbsp;</span><b className="font-serif text-xl tabular-nums">{peso(appliedC / 100)}</b></span>
        </div>
      </section>

      <Field label="Note" hint="Optional" error={fields.notes}><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => router.back()}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={!ready}>Record payment</Button>
      </div>
    </form>
  );
}
