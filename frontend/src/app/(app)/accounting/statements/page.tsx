"use client";
import { Download, Printer } from "lucide-react";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useCompany } from "@/lib/company";
import { downloadCsv } from "@/lib/csv";
import { printSheet } from "@/lib/print";
import { peso } from "@/lib/units";

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const now = new Date();
const TABS: [string, string][] = [["tb", "Trial balance"], ["ledger", "General ledger"], ["is", "Income statement"], ["bs", "Balance sheet"]];
const blank = (n: number) => (Math.abs(n) < 0.005 ? "" : peso(n));

function Tb({ from, to, co }: { from: string; to: string; co: ReturnType<typeof useCompany> }) {
  const { data, loading, error } = useApi<{ rows: any[]; totals: any }>(`/accounting/trial-balance?from=${from}&to=${to}`);
  if (error) return <ErrorNote message={error} />;
  if (loading || !data) return <Skeleton rows={6} />;
  const head = ["Code", "Account", "Debit", "Credit", "Balance Dr", "Balance Cr"];
  const rows = data.rows.map((r) => [r.code, r.name, r.debit, r.credit, Math.max(r.closing, 0), Math.max(-r.closing, 0)]);
  const t = data.totals;
  return (
    <>
      <Actions onPrint={() => printSheet({ company: co, title: "Trial balance", meta: [["Period", `${from} to ${to}`]], head, rows: [...rows.map((r) => r.map((v, i) => (i > 1 ? blank(v as number) : v))), ["", "Total", peso(t.debit), peso(t.credit), peso(t.closingDr), peso(t.closingCr)]], numeric: [2, 3, 4, 5] })}
        onCsv={() => downloadCsv(`trial-balance-${from}-${to}.csv`, head, rows)} />
      <div className="panel overflow-x-auto"><table className="w-full min-w-[640px]"><thead className="border-b border-line"><tr><th className="th">Code</th><th className="th">Account</th><th className="th text-right">Debit</th><th className="th text-right">Credit</th><th className="th text-right">Balance Dr</th><th className="th text-right">Balance Cr</th></tr></thead>
        <tbody className="divide-y divide-line">{rows.map((r) => <tr key={r[0] as string}><td className="td font-bold">{r[0]}</td><td className="td">{r[1]}</td>{[2, 3, 4, 5].map((i) => <td key={i} className="td text-right tabular-nums">{blank(r[i] as number)}</td>)}</tr>)}</tbody>
        <tfoot><tr className="border-t-2 border-ink font-bold"><td className="td" colSpan={2}>Total</td><td className="td text-right tabular-nums">{peso(t.debit)}</td><td className="td text-right tabular-nums">{peso(t.credit)}</td><td className="td text-right tabular-nums">{peso(t.closingDr)}</td><td className="td text-right tabular-nums">{peso(t.closingCr)}</td></tr></tfoot></table></div>
    </>
  );
}

function Ledger({ from, to, co, account, setAccount }: { from: string; to: string; co: ReturnType<typeof useCompany>; account: string; setAccount: (v: string) => void }) {
  const accts = useApi<{ items: { id: string; code: string; name: string }[] }>("/accounting/accounts");
  const { data, loading, error } = useApi<{ account: any; opening: number; rows: any[] }>(account ? `/accounting/ledger?accountId=${account}&from=${from}&to=${to}` : null);
  const head = ["Date", "Entry", "Description", "Party", "Debit", "Credit", "Balance"];
  const rows = data?.rows.map((r) => [r.entry_date, r.entry_no, r.description, r.party ?? "", r.debit, r.credit, r.balance]) ?? [];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Select aria-label="Account" className="max-w-sm" value={account} onChange={(e) => setAccount(e.target.value)}><option value="">Choose an account…</option>{accts.data?.items.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</Select>
        {data && <Actions inline onPrint={() => printSheet({ company: co, title: `General ledger · ${data.account.code} ${data.account.name}`, meta: [["Period", `${from} to ${to}`], ["Opening balance", peso(data.opening)]], head, rows: rows.map((r) => r.map((v, i) => (i > 3 ? blank(v as number) : v))), numeric: [4, 5, 6] })} onCsv={() => downloadCsv(`ledger-${data.account.code}.csv`, head, rows)} />}
      </div>
      {!account ? <p className="text-sm text-ink-soft">Pick an account to see its running balance.</p> : error ? <ErrorNote message={error} /> : loading || !data ? <Skeleton rows={5} /> : (
        <div className="panel overflow-x-auto"><table className="w-full min-w-[720px]"><thead className="border-b border-line"><tr><th className="th">Date</th><th className="th">Entry</th><th className="th">Description</th><th className="th text-right">Debit</th><th className="th text-right">Credit</th><th className="th text-right">Balance</th></tr></thead>
          <tbody className="divide-y divide-line"><tr className="bg-paper/60"><td className="td" colSpan={5}>Opening balance</td><td className="td text-right tabular-nums">{peso(data.opening)}</td></tr>
            {data.rows.map((r, i) => <tr key={i}><td className="td">{r.entry_date}</td><td className="td font-bold text-teal-700">{r.entry_no}</td><td className="td">{r.description}{r.party && <span className="text-xs text-ink-soft"> · {r.party}</span>}</td>
              <td className="td text-right tabular-nums">{blank(r.debit)}</td><td className="td text-right tabular-nums">{blank(r.credit)}</td><td className="td text-right tabular-nums">{peso(r.balance)}</td></tr>)}</tbody></table></div>)}
    </>
  );
}

function Section({ title, rows, total }: { title: string; rows: { code: string; name: string; amount: number }[]; total?: number }) {
  return (<>
    <tr className="bg-paper/60"><td className="td font-bold" colSpan={2}>{title}</td></tr>
    {rows.map((r) => <tr key={r.code}><td className="td pl-8">{r.code} {r.name}</td><td className="td text-right tabular-nums">{peso(r.amount)}</td></tr>)}
    {total !== undefined && <tr><td className="td font-bold">Total {title.toLowerCase()}</td><td className="td text-right font-bold tabular-nums">{peso(total)}</td></tr>}
  </>);
}

function Income({ from, to, co }: { from: string; to: string; co: ReturnType<typeof useCompany> }) {
  const { data: d, loading, error } = useApi<any>(`/accounting/income-statement?from=${from}&to=${to}`);
  if (error) return <ErrorNote message={error} />;
  if (loading || !d) return <Skeleton rows={6} />;
  const T = d.totals;
  const flat: [string, number | ""][] = [["Revenue", ""], ...d.revenue.map((r: any) => [`  ${r.code} ${r.name}`, r.amount]), ["Total revenue", T.revenue], ["Cost of sales", ""], ...d.cogs.map((r: any) => [`  ${r.code} ${r.name}`, r.amount]), ["Gross profit", T.gross_profit],
    ["Operating expenses", ""], ...d.opex.map((r: any) => [`  ${r.code} ${r.name}`, r.amount]), ["Total operating expenses", T.opex], ["Income before tax", T.pre_tax], ...d.tax.map((r: any) => [`  ${r.name}`, r.amount]), ["Net income", T.net_income]];
  return (
    <>
      <Actions onPrint={() => printSheet({ company: co, title: "Income statement", meta: [["Period", `${from} to ${to}`]], head: ["", "Amount"], rows: flat.map(([a, b]) => [a, b === "" ? "" : peso(b)]), numeric: [1], footer: `Estimated income tax at ${d.estimate.rate}% of income before tax: ${peso(d.estimate.income_tax)}` })}
        onCsv={() => downloadCsv(`income-statement-${from}-${to}.csv`, ["Line", "Amount"], flat)} />
      <div className="panel overflow-x-auto"><table className="w-full"><tbody className="divide-y divide-line">
        <Section title="Revenue" rows={d.revenue} total={T.revenue} /><Section title="Cost of sales" rows={d.cogs} total={T.cogs} />
        <tr className="bg-teal-50"><td className="td font-bold">Gross profit</td><td className="td text-right font-bold tabular-nums">{peso(T.gross_profit)}</td></tr>
        <Section title="Operating expenses" rows={d.opex} total={T.opex} />
        <tr className="bg-teal-50"><td className="td font-bold">Income before tax</td><td className="td text-right font-bold tabular-nums">{peso(T.pre_tax)}</td></tr>
        {d.tax.length > 0 && <Section title="Income tax" rows={d.tax} />}
        <tr className="border-t-2 border-ink"><td className="td font-serif text-lg font-bold">Net income</td><td className="td text-right font-serif text-lg font-bold tabular-nums">{peso(T.net_income)}</td></tr></tbody></table></div>
      <p className="mt-3 text-sm text-ink-soft">Estimated income tax at {d.estimate.rate}% of income before tax: <b>{peso(d.estimate.income_tax)}</b>. This is a guide only; your accountant computes the return (regular rate or 8% option, MCIT, deductions).</p>
    </>
  );
}

function Balance({ asOf, co }: { asOf: string; co: ReturnType<typeof useCompany> }) {
  const { data: d, loading, error } = useApi<any>(`/accounting/balance-sheet?asOf=${asOf}`);
  if (error) return <ErrorNote message={error} />;
  if (loading || !d) return <Skeleton rows={6} />;
  const T = d.totals;
  const eq = [...d.equity, { code: "", name: "Current year earnings", amount: d.current_earnings }];
  const flat: [string, number | ""][] = [["Assets", ""], ...d.assets.map((r: any) => [`  ${r.code} ${r.name}`, r.amount]), ["Total assets", T.assets], ["Liabilities", ""], ...d.liabilities.map((r: any) => [`  ${r.code} ${r.name}`, r.amount]), ["Total liabilities", T.liabilities], ["Equity", ""], ...eq.map((r: any) => [`  ${r.code} ${r.name}`, r.amount]), ["Total equity", T.equity], ["Total liabilities and equity", T.liabilities_and_equity]];
  return (
    <>
      <Actions onPrint={() => printSheet({ company: co, title: "Balance sheet", meta: [["As of", asOf]], head: ["", "Amount"], rows: flat.map(([a, b]) => [a, b === "" ? "" : peso(b)]), numeric: [1] })} onCsv={() => downloadCsv(`balance-sheet-${asOf}.csv`, ["Line", "Amount"], flat)} />
      {!d.balanced && <ErrorNote message="The balance sheet does not balance. Check Accounting → Company & tax → Setup health." />}
      <div className="panel overflow-x-auto"><table className="w-full"><tbody className="divide-y divide-line">
        <Section title="Assets" rows={d.assets} total={T.assets} /><Section title="Liabilities" rows={d.liabilities} total={T.liabilities} />
        <Section title="Equity" rows={eq} total={T.equity} />
        <tr className="border-t-2 border-ink"><td className="td font-bold">Total liabilities and equity</td><td className="td text-right font-bold tabular-nums">{peso(T.liabilities_and_equity)}</td></tr></tbody></table></div>
    </>
  );
}

function Actions({ onPrint, onCsv, inline }: { onPrint: () => void; onCsv: () => void; inline?: boolean }) {
  return <div className={inline ? "flex gap-2" : "mb-3 flex justify-end gap-2"}><Button variant="ghost" onClick={onCsv}><Download className="h-4 w-4" />CSV</Button><Button variant="ghost" onClick={onPrint}><Printer className="h-4 w-4" />Print</Button></div>;
}

function Inner() {
  const sp = useSearchParams(); const router = useRouter(); const co = useCompany();
  const tab = sp.get("tab") ?? "tb";
  const [from, setFrom] = useState(`${now.getFullYear()}-01-01`); const [to, setTo] = useState(ymd(now));
  const [account, setAccount] = useState(sp.get("account") ?? "");
  const q = (t: string) => router.replace(`/accounting/statements?tab=${t}`);
  return (
    <>
      <PageHeader title="Financial statements" subtitle="Trial balance, general ledger, income statement and balance sheet, straight from the journal." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="tablist" className="flex gap-1 rounded-lg bg-paper p-1">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => q(k)} className={`rounded-md px-3 py-1.5 text-sm font-bold ${tab === k ? "bg-white shadow-sm" : "text-ink-soft"}`}>{l}</button>)}</div>
        {tab !== "bs" && <Input aria-label="From" type="date" className="!w-40" value={from} onChange={(e) => setFrom(e.target.value)} />}
        <Input aria-label={tab === "bs" ? "As of" : "To"} type="date" className="!w-40" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      {tab === "tb" && <Tb from={from} to={to} co={co} />}
      {tab === "ledger" && <Ledger from={from} to={to} co={co} account={account} setAccount={setAccount} />}
      {tab === "is" && <Income from={from} to={to} co={co} />}
      {tab === "bs" && <Balance asOf={to} co={co} />}
    </>
  );
}
export default function StatementsPage() { return <Suspense fallback={<Skeleton rows={6} />}><Inner /></Suspense>; }
