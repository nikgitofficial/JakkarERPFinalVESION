"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge, Empty, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { day } from "@/lib/dates";
import { peso } from "@/lib/units";

interface Row { type: "BOOKING" | "VAN"; id: string; no: string; pick_date: string; status: string; salesman_name: string | null; invoiced_total: number; invoices: { id: string; invoice_no: string; total: number; status: string }[] }

export default function PicklistsPage() {
  const [type, setType] = useState(""); const [search, setSearch] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const qs = new URLSearchParams(); if (type) qs.set("type", type); if (search) qs.set("search", search); if (from) qs.set("from", from); if (to) qs.set("to", to);
  const { data, loading, error } = useApi<{ items: Row[] }>(`/van/picklists?${qs}`);
  return (
    <>
      <PageHeader title="Picklists and invoices" subtitle="Every picklist, booking trips and route van loads, with the invoices attached to each. Open a van picklist to enter its invoices when the salesman remits." />
      <div className="mb-4 flex flex-wrap gap-3">
        <Select className="max-w-[12rem]" aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}><option value="">All picklists</option><option value="BOOKING">Booking</option><option value="VAN">Route van</option></Select>
        <Input className="max-w-[14rem]" placeholder="Search no. or salesman" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Input type="date" className="max-w-[10.5rem]" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input type="date" className="max-w-[10.5rem]" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      {error && <ErrorNote message={error} />}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No picklists found" /> : (
          <table className="w-full min-w-[820px]">
            <thead className="border-b border-line"><tr><th className="th">Picklist</th><th className="th">Type</th><th className="th">Date</th><th className="th">Salesman</th><th className="th">Status</th><th className="th">Invoices attached</th><th className="th text-right">Invoiced</th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((r) => (
              <tr key={`${r.type}${r.id}`}>
                <td className="td font-bold">{r.type === "VAN" ? <Link href={`/van-sales/${r.id}`} className="text-teal-700 hover:underline">{r.no}</Link> : <Link href={`/picklist?date=${r.pick_date}`} className="text-teal-700 hover:underline">{r.no}</Link>}</td>
                <td className="td"><Badge tone={r.type === "VAN" ? "info" : "neutral"}>{r.type === "VAN" ? "Route van" : "Booking"}</Badge></td>
                <td className="td text-sm">{day(r.pick_date)}</td><td className="td text-sm">{r.salesman_name ?? "—"}</td>
                <td className="td text-sm">{r.status === "LOADED" ? "On the van (to remit)" : r.status.charAt(0) + r.status.slice(1).toLowerCase()}</td>
                <td className="td text-sm">{r.invoices.length ? r.invoices.map((i, k) => <span key={i.id}>{k > 0 && ", "}<Link href={`/invoices/${i.id}`} className="font-bold text-teal-700 hover:underline">{i.invoice_no}</Link></span>) : <span className="text-ink-soft">None yet</span>}
                  {r.type === "VAN" && r.status === "LOADED" && <> · <Link href={`/van-sales/${r.id}`} className="font-bold text-amber-700 hover:underline">Enter invoices</Link></>}</td>
                <td className="td text-right">{r.invoiced_total ? peso(r.invoiced_total) : "—"}</td>
              </tr>))}</tbody>
          </table>)}
      </div>
    </>
  );
}
