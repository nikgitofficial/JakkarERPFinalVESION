"use client";
import clsx from "clsx";
import { useState } from "react";
import { Empty, ErrorNote, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { peso } from "@/lib/units";

interface Point { label: string; value: number }
interface Overview {
  year: Point[]; month: Point[]; day: Point[]; salesman: Point[]; customers: Point[];
  vendorDues: { doc_no: string; party: string | null; amount: number; due_date: string | null }[];
  deposits: { doc_no: string; party: string | null; amount: number; doc_date: string }[];
  checksOnHand: { doc_no: string; party: string | null; amount: number; check_no: string | null }[];
}

const compact = (n: number) => n >= 1e6 ? `₱${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `₱${(n / 1e3).toFixed(0)}K` : `₱${Math.round(n)}`;

function BarChart({ data, color, title }: { data: Point[]; color: string; title: string }) {
  if (!data.length || data.every((d) => d.value === 0)) return <p className="grid h-40 place-items-center text-sm text-ink-soft">No sales to show yet</p>;
  const W = 520, H = 220, L = 48, B = 28, T = 10;
  const max = Math.max(1, ...data.map((d) => d.value));
  const bw = (W - L) / data.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} className="h-auto w-full">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const y = T + (H - B - T) * (1 - t);
        return <g key={t}><line x1={L} x2={W} y1={y} y2={y} stroke="#E5E2E2" /><text x={L - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#8A95AB">{compact(max * t)}</text></g>;
      })}
      {data.map((d, i) => {
        const h = (H - B - T) * (d.value / max);
        return (
          <g key={`${d.label}-${i}`}>
            <rect x={L + i * bw + bw * 0.18} y={H - B - h} width={bw * 0.64} height={h} rx="2" fill={color}><title>{`${d.label}: ${peso(d.value)}`}</title></rect>
            <text x={L + i * bw + bw / 2} y={H - 10} textAnchor="middle" fontSize="9" fill="#4F4F4F">{d.label.length > 11 ? `${d.label.slice(0, 10)}…` : d.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

const tabs = ["Sales", "Top Customer", "Vendor Dues", "Check Deposited"] as const;

function Rows({ rows, empty }: { rows: { key: string; title: string; sub?: string; amount: number }[]; empty: string }) {
  if (!rows.length) return <Empty title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.key} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
          <div><div className="font-bold">{r.title}</div>{r.sub && <div className="text-xs text-ink-soft">{r.sub}</div>}</div><b className="tabular-nums">{peso(r.amount)}</b>
        </li>
      ))}
    </ul>
  );
}

export function SalesOverview() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Sales");
  const { data, loading, error } = useApi<Overview>("/reports/sales-overview");
  return (
    <section className="mb-6" aria-label="Sales overview">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold">Sales overview</h2>
        <div role="tablist" className="flex flex-wrap gap-1">
          {tabs.map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={clsx("rounded-md border px-3 py-1.5 text-sm font-bold", tab === t ? "border-teal bg-teal-50 text-teal-700" : "border-line bg-white text-ink-soft hover:bg-paper")}>{t}</button>
          ))}
        </div>
      </div>
      {error ? <ErrorNote message={error} /> : loading && !data ? <div className="panel"><Skeleton /></div> : !data ? null : tab === "Sales" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {([["Sales by year", data.year, "#D00000"], ["Sales by month (last 12)", data.month, "#2F6BC4"], ["Sales by day (this month)", data.day, "#333333"], ["Sales by salesman (last 12 months)", data.salesman, "#A35504"]] as const).map(([title, pts, color]) => (
            <div key={title} className="panel p-4"><h3 className="mb-2 text-center font-serif text-base">{title}</h3><BarChart data={[...pts]} color={color} title={title} /></div>
          ))}
        </div>
      ) : (
        <div className="panel">
          {tab === "Top Customer" && <Rows empty="No invoices yet" rows={data.customers.map((c) => ({ key: c.label, title: c.label, sub: "Last 12 months", amount: c.value }))} />}
          {tab === "Vendor Dues" && <Rows empty="No approved supplier invoices waiting" rows={data.vendorDues.map((d) => ({ key: d.doc_no, title: d.party ?? d.doc_no, sub: `${d.doc_no}${d.due_date ? ` · due ${d.due_date}` : ""}`, amount: d.amount }))} />}
          {tab === "Check Deposited" && (
            <>
              <Rows empty="No deposits recorded yet" rows={data.deposits.map((d) => ({ key: d.doc_no, title: d.party ?? d.doc_no, sub: `${d.doc_no} · ${d.doc_date}`, amount: d.amount }))} />
              {data.checksOnHand.length > 0 && <>
                <div className="border-t border-line bg-paper px-5 py-2 text-xs font-bold uppercase tracking-wide text-ink-soft">Checks still on hand</div>
                <Rows empty="" rows={data.checksOnHand.map((d) => ({ key: d.doc_no, title: d.party ?? d.doc_no, sub: `${d.doc_no}${d.check_no ? ` · check ${d.check_no}` : ""}`, amount: d.amount }))} />
              </>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
