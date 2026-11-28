"use client";
import { Download, Printer } from "lucide-react";
import { useState } from "react";
import { Button, ErrorNote, Field, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useCompany } from "@/lib/company";
import { downloadCsv } from "@/lib/csv";
import { printHtml, printSheet, render2307 } from "@/lib/print";
import { peso } from "@/lib/units";

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const now = new Date();
const q0 = Math.floor(now.getMonth() / 3);
const qStart = ymd(new Date(now.getFullYear(), q0 * 3, 1)); const qEnd = ymd(new Date(now.getFullYear(), q0 * 3 + 3, 0));

function Row({ label, value, bold, hint }: { label: string; value: number; bold?: boolean; hint?: string }) {
  return <tr className={bold ? "bg-teal-50" : ""}><td className={`td ${bold ? "font-bold" : ""}`}>{label}{hint && <div className="text-xs font-normal text-ink-soft">{hint}</div>}</td><td className={`td text-right tabular-nums ${bold ? "font-bold" : ""}`}>{peso(value)}</td></tr>;
}

function Vat({ from, to, co }: { from: string; to: string; co: ReturnType<typeof useCompany> }) {
  const { data: d, loading, error } = useApi<any>(`/accounting/vat-summary?from=${from}&to=${to}`);
  const pt = useApi<any>(`/accounting/percentage-tax?from=${from}&to=${to}`);
  if (error) return <ErrorNote message={error} />;
  if (loading || !d) return <Skeleton rows={6} />;
  if (d.tax_type === "NON_VAT") return (
    <section className="panel p-5"><h2 className="font-serif text-lg font-bold">Percentage tax (BIR Form 2551Q)</h2>
      <p className="mt-1 text-sm text-ink-soft">The company is registered as non-VAT, so no VAT is charged. Percentage tax is due on gross sales.</p>
      {pt.data && <table className="mt-3 w-full"><tbody className="divide-y divide-line"><Row label="Gross sales (net of credit notes)" value={pt.data.gross_sales} /><Row label={`Percentage tax at ${pt.data.rate}%`} value={pt.data.tax_due} bold /></tbody></table>}</section>);
  const S = d.sales, P = d.purchases;
  const lines: [string, number][] = [["VATable sales", S.vatable], ["VAT-exempt sales", S.exempt], ["Zero-rated sales", S.zero], ["Output VAT", S.output_vat], ["Input VAT (purchases)", P.input_vat], ["VAT payable / (overpayment)", d.vat_payable]];
  return (
    <section className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-serif text-lg font-bold">VAT summary (BIR Forms 2550M / 2550Q)</h2><p className="text-sm text-ink-soft">Figures to transcribe to the return. {d.vat_rate}% VAT; sales are net of credit notes.</p></div>
        <div className="flex gap-2"><Button variant="ghost" onClick={() => downloadCsv(`vat-summary-${from}-${to}.csv`, ["Line", "Amount"], lines)}><Download className="h-4 w-4" />CSV</Button>
          <Button variant="ghost" onClick={() => printSheet({ company: co, title: "VAT summary", meta: [["Period", `${from} to ${to}`]], head: ["Line", "Amount"], rows: lines.map(([a, b]) => [a, peso(b)]), numeric: [1] })}><Printer className="h-4 w-4" />Print</Button></div></div>
      <table className="mt-3 w-full"><tbody className="divide-y divide-line">
        <Row label="VATable sales" value={S.vatable} hint="Net of VAT" /><Row label="VAT-exempt sales" value={S.exempt} /><Row label="Zero-rated sales" value={S.zero} />
        <Row label="Output VAT" value={S.output_vat} bold />
        <Row label="Purchases subject to VAT" value={P.vatable_purchases} hint="Net of VAT" /><Row label="Input VAT" value={P.input_vat} bold />
        <tr className="border-t-2 border-ink"><td className="td font-serif text-lg font-bold">{d.vat_payable >= 0 ? "VAT payable" : "Excess input VAT"}</td><td className="td text-right font-serif text-lg font-bold tabular-nums">{peso(Math.abs(d.vat_payable))}</td></tr></tbody></table>
    </section>
  );
}

function Withholding({ direction, title, note, from, to, co }: { direction: string; title: string; note: string; from: string; to: string; co: ReturnType<typeof useCompany> }) {
  const { data, loading, error } = useApi<{ rows: any[] }>(`/accounting/withholding?direction=${direction}&from=${from}&to=${to}`);
  if (error) return <ErrorNote message={error} />;
  if (loading || !data) return <Skeleton rows={4} />;
  const head = ["Party", "TIN", "ATC", "Rate %", "Income payment", "Tax withheld"];
  const rows = data.rows.map((r) => [r.party, r.tin ?? "", r.atc, r.rate, r.income_payment, r.tax]);
  const tot = data.rows.reduce((s, r) => s + r.tax, 0);
  return (
    <section className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-serif text-lg font-bold">{title}</h2><p className="text-sm text-ink-soft">{note}</p></div>
        <div className="flex gap-2"><Button variant="ghost" onClick={() => downloadCsv(`${direction.toLowerCase()}-${from}-${to}.csv`, head, rows)}><Download className="h-4 w-4" />CSV</Button>
          <Button variant="ghost" onClick={() => printSheet({ company: co, title, meta: [["Period", `${from} to ${to}`]], head, rows: rows.map((r) => [r[0], r[1], r[2], r[3], peso(r[4] as number), peso(r[5] as number)]), numeric: [3, 4, 5], totalLabel: "Total tax withheld", total: peso(tot) })}><Printer className="h-4 w-4" />Print</Button></div></div>
      {!data.rows.length ? <p className="mt-3 text-sm text-ink-soft">Nothing withheld in this period.</p> : (
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[620px]"><thead className="border-b border-line"><tr><th className="th">Party</th><th className="th">TIN</th><th className="th">ATC</th><th className="th text-right">Rate</th><th className="th text-right">Income payment</th><th className="th text-right">Tax withheld</th></tr></thead>
          <tbody className="divide-y divide-line">{data.rows.map((r, i) => <tr key={i}><td className="td">{r.party}</td><td className="td">{r.tin ?? "—"}</td><td className="td">{r.atc}</td><td className="td text-right">{r.rate}%</td><td className="td text-right tabular-nums">{peso(r.income_payment)}</td><td className="td text-right tabular-nums">{peso(r.tax)}</td></tr>)}</tbody>
          <tfoot><tr className="border-t-2 border-ink font-bold"><td className="td" colSpan={5}>Total</td><td className="td text-right tabular-nums">{peso(tot)}</td></tr></tfoot></table></div>)}
    </section>
  );
}

function Cert({ co }: { co: ReturnType<typeof useCompany> }) {
  const sups = useApi<{ items: { id: string; name: string }[] }>("/suppliers");
  const [supplierId, setSupplierId] = useState(""); const [year, setYear] = useState(String(now.getFullYear())); const [quarter, setQuarter] = useState(String(q0 + 1));
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function go() {
    setError(null); setBusy(true);
    try {
      const { api } = await import("@/lib/api");
      const d = await api<any>(`/accounting/certificate-2307?supplierId=${supplierId}&year=${year}&quarter=${quarter}`);
      if (!d.rows.length) setError("No tax was withheld from this supplier in that quarter.");
      else printHtml(render2307({ company: { legal_name: co.settings?.legal_name ?? co.name, tin: co.tin, address: co.address }, supplier: d.supplier, year: d.year, quarter: d.quarter, rows: d.rows }));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <section className="panel p-5"><h2 className="font-serif text-lg font-bold">Certificate of creditable tax withheld (BIR Form 2307)</h2>
      <p className="text-sm text-ink-soft">Give this to a supplier whose tax you withheld. Print one per supplier per quarter.</p>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      <div className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_6rem_6rem_auto]">
        <Field label="Supplier"><Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">Choose…</option>{sups.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Year"><Input inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))} /></Field>
        <Field label="Quarter"><Select value={quarter} onChange={(e) => setQuarter(e.target.value)}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>Q{n}</option>)}</Select></Field>
        <Button onClick={go} loading={busy} disabled={!supplierId || year.length !== 4}><Printer className="h-4 w-4" />Print 2307</Button></div>
    </section>
  );
}

export default function TaxPage() {
  const co = useCompany(); const [from, setFrom] = useState(qStart); const [to, setTo] = useState(qEnd);
  return (
    <>
      <PageHeader title="Tax reports" subtitle="The BIR figures for the period: VAT, withholding tax and certificates. Reports are working papers; confirm rates and filing with your accountant." />
      <div className="mb-4 flex flex-wrap items-center gap-3"><Input aria-label="From" type="date" className="!w-40" value={from} onChange={(e) => setFrom(e.target.value)} /><Input aria-label="To" type="date" className="!w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      <div className="space-y-6">
        <Vat from={from} to={to} co={co} />
        <Withholding direction="WITHHELD_BY_US" title="Tax we withheld from suppliers (QAP)" note="Expanded withholding tax you remit with BIR Form 0619-E / 1601-EQ." from={from} to={to} co={co} />
        <Withholding direction="WITHHELD_FROM_US" title="Tax customers withheld from us (SAWT)" note="Creditable withholding tax supported by the 2307s customers gave you. Claimed against income tax." from={from} to={to} co={co} />
        <Cert co={co} />
      </div></>
  );
}
