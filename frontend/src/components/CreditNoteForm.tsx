"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/Toast";
import { Button, ErrorNote, Field, Input, Select } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { Unit, nf, peso, pcsPerUnit } from "@/lib/units";

interface Line {
  invoice_line_id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number;
  qty_pcs: number; amount: number; creditable_pcs: number; returned_pcs: number;
}
interface Options {
  invoice: { id: string; invoice_no: string; status: string; total: number; paid: number; credited: number; balance: number; customer_name: string };
  items: Line[]; returns: { id: string; return_no: string }[];
}
const toC = (n: number) => Math.round(n * 100);

export function CreditNoteForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const toast = useToast();
  const invoices = useApi<{ items: { id: string; invoice_no: string; customer_name: string; status: string }[] }>("/invoices?limit=100");
  const [invoiceId, setInvoiceId] = useState(sp.get("invoice") ?? "");
  const opts = useApi<Options>(invoiceId ? `/credit-notes/invoice-lines/${invoiceId}` : null);
  const [kind, setKind] = useState<"goods" | "amount">("goods");
  const [rows, setRows] = useState<Record<string, { unit: Unit; qty: string }>>({});
  const [amount, setAmount] = useState("");
  const [returnId, setReturnId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  useEffect(() => { setRows({}); setAmount(""); setReturnId(""); setError(null); }, [invoiceId]);

  const data = opts.data && opts.data.invoice.id === invoiceId ? opts.data : null;
  const balanceC = data ? toC(data.invoice.balance) : 0;

  const calc = useMemo(() => (data?.items ?? []).map((l) => {
    const r = rows[l.invoice_line_id] ?? { unit: "PCS" as Unit, qty: "" };
    const q = r.qty.trim() === "" ? 0 : Number(r.qty);
    const pcs = q * pcsPerUnit(l, r.unit);
    const cents = Math.round((toC(l.amount) * pcs) / l.qty_pcs);
    return { l, r, q, pcs, cents, over: pcs > l.creditable_pcs, bad: !Number.isInteger(q) || q < 0 };
  }), [data, rows]);

  const goodsC = calc.reduce((s, x) => s + x.cents, 0);
  const amountC = toC(Number(amount) || 0);
  const totalC = kind === "goods" ? goodsC : amountC;
  const problem = kind === "goods"
    ? calc.some((x) => x.over || x.bad) : (Number(amount) || 0) <= 0 || Math.abs((Number(amount) || 0) * 100 - amountC) > 1e-6;
  const blocked = !data || totalC <= 0 || totalC > balanceC || problem || reason.trim().length < 3;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try {
      const body = kind === "goods"
        ? { invoiceId, reason, returnId: returnId || null, lines: calc.filter((x) => x.pcs > 0).map((x) => ({ invoiceLineId: x.l.invoice_line_id, unit: x.r.unit, qty: x.q })) }
        : { invoiceId, reason, returnId: returnId || null, amount: Number(amount) };
      const out = await api<{ id: string; credit_no: string }>("/credit-notes", { method: "POST", body });
      toast(`${out.credit_no} issued`);
      router.replace(`/credit-notes/${out.id}`);
    } catch (err) {
      const x = err as ApiError;
      setError(x.message); setFields(x.fields ?? {}); setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <p className="max-w-2xl text-sm text-ink-soft">A credit note reduces what a customer owes on one invoice. It can never be more than the open balance. A mistake is fixed by voiding the note, not editing it.</p>

      <section className="panel space-y-4 p-5">
        <Field label="Invoice" error={fields.invoiceId}>
          <Select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} required>
            <option value="">Choose an invoice</option>
            {invoices.data?.items.filter((i) => i.status === "OPEN" || i.status === "PARTIAL").map((i) => <option key={i.id} value={i.id}>{i.invoice_no} · {i.customer_name}</option>)}
          </Select>
        </Field>
        {data && (
          <dl className="grid gap-3 text-sm sm:grid-cols-4">
            {[["Customer", data.invoice.customer_name], ["Invoice total", peso(data.invoice.total)], ["Paid", peso(data.invoice.paid)], ["Credited so far", peso(data.invoice.credited)]]
              .map(([k, v]) => <div key={k}><dt className="text-ink-soft">{k}</dt><dd className="font-bold">{v}</dd></div>)}
            <div className="sm:col-span-4 border-t border-line pt-3"><dt className="text-ink-soft">Open balance (the most you can credit)</dt>
              <dd className="font-serif text-xl font-bold tabular-nums">{peso(data.invoice.balance)}</dd></div>
          </dl>
        )}
        {opts.error && <ErrorNote message={opts.error} />}
      </section>

      {data && (
        <>
          <div role="tablist" aria-label="What is being credited" className="flex gap-2">
            {([["goods", "Goods returned or short"], ["amount", "A fixed amount"]] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
                className={`rounded-lg px-4 py-2 text-sm font-bold ${kind === k ? "bg-navy text-white" : "border border-line bg-white text-ink hover:bg-paper"}`}>{label}</button>
            ))}
          </div>

          {kind === "goods" ? (
            <section className="panel overflow-x-auto">
              <table className="w-full min-w-[720px]">
                <thead className="border-b border-line"><tr>
                  <th className="th">Product</th><th className="th">Can still credit</th><th className="th">Returned by customer</th><th className="th">Unit</th><th className="th">Quantity</th><th className="th text-right">Credit</th>
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {calc.map(({ l, r, over, bad, cents }) => (
                    <tr key={l.invoice_line_id} className={over ? "bg-red-50/60" : undefined}>
                      <td className="td"><div className="font-bold">{l.name}</div><div className="text-xs text-ink-soft">{l.sku}</div></td>
                      <td className="td tabular-nums">{nf.format(l.creditable_pcs)} PCS
                        {(over || bad) && <div className="text-xs font-bold text-red-600">{over ? "More than can be credited" : "Whole numbers only"}</div>}</td>
                      <td className="td tabular-nums text-ink-soft">{nf.format(l.returned_pcs)} PCS</td>
                      <td className="td w-28"><Select value={r.unit} onChange={(e) => setRows((s) => ({ ...s, [l.invoice_line_id]: { ...r, unit: e.target.value as Unit } }))} aria-label={`Unit for ${l.name}`}>
                        <option value="BOX">BOX</option><option value="PACK">PACK</option><option value="PCS">PCS</option></Select></td>
                      <td className="td w-28"><Input inputMode="numeric" value={r.qty} onChange={(e) => setRows((s) => ({ ...s, [l.invoice_line_id]: { ...r, qty: e.target.value } }))} aria-label={`Quantity of ${l.name}`} /></td>
                      <td className="td text-right tabular-nums">{cents ? peso(cents / 100) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : (
            <section className="panel p-5">
              <Field label="Amount (₱)" hint="Use for a price correction or goodwill credit that isn't tied to specific goods." error={fields.amount}>
                <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="max-w-xs" />
              </Field>
            </section>
          )}

          <section className="panel space-y-4 p-5">
            <Field label="Reason" error={fields.reason}><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} required /></Field>
            {!!data.returns.length && (
              <Field label="Link to a customer return (optional)" hint="Keeps the goods and the money together on the record.">
                <Select value={returnId} onChange={(e) => setReturnId(e.target.value)}>
                  <option value="">Not linked</option>
                  {data.returns.map((r) => <option key={r.id} value={r.id}>{r.return_no}</option>)}
                </Select>
              </Field>
            )}
            <div className="flex items-baseline justify-between border-t border-line pt-4">
              <span className="font-bold">Credit total</span>
              <span className={`font-serif text-2xl font-bold tabular-nums ${totalC > balanceC ? "text-red-600" : ""}`}>{peso(totalC / 100)}</span>
            </div>
            {totalC > balanceC && <p className="text-sm font-bold text-red-600">That is more than the open balance of {peso(balanceC / 100)}.</p>}
          </section>
        </>
      )}

      {error && <ErrorNote message={error} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Link href="/credit-notes"><Button type="button" variant="ghost">Cancel</Button></Link>
        <Button type="submit" loading={busy} disabled={blocked}>Issue credit note</Button>
      </div>
    </form>
  );
}
