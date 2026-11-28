"use client";
import { Download, Printer } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button, Empty, ErrorNote, Field, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth, type Role } from "@/lib/auth";
import { useCompany } from "@/lib/company";
import { downloadCsv } from "@/lib/csv";
import { printSheet } from "@/lib/print";
import { peso } from "@/lib/units";

type Cell = string | number;
interface Report { title: string; path: string; roles: Role[]; filters: ("dates" | "status" | "location" | "product")[]; needs?: "product"; headers: string[]; numeric: number[]; money: number[]; map: (r: any) => Cell[]; totalCol?: number }

const reports: Record<string, Report> = {
  sales: { title: "Sales by customer", path: "/reports/sales-by-customer", roles: ["management", "finance"], filters: ["dates"], headers: ["Code", "Customer", "Invoices", "Invoiced", "Credited", "Paid", "Balance"],
    numeric: [2, 3, 4, 5, 6], money: [3, 4, 5, 6], totalCol: 3, map: (r) => [r.code, r.name, r.invoices, r.invoiced, r.credited, r.paid, r.balance] },
  stock: { title: "Stock valuation (warehouses, at cost)", path: "/reports/stock-valuation", roles: ["management", "finance"], filters: [], headers: ["SKU", "Product", "On hand (PCS)", "Cost per PCS", "Value"],
    numeric: [2, 3, 4], money: [3, 4], totalCol: 4, map: (r) => [r.sku, r.name, r.qty_pcs, r.cost_per_pcs, r.value] },
  register: { title: "Document register", path: "/reports/document-register", roles: ["management", "finance"], filters: ["dates", "status"], headers: ["Type", "Number", "Date", "Party", "Amount", "Status", "Created by"],
    numeric: [4], money: [4], totalCol: 4, map: (r) => [r.doc_type, r.doc_no, r.doc_date, r.party ?? "", r.amount, r.status, r.created_by] },
  inventory: { title: "Inventory report (per warehouse / truck)", path: "/stock/inventory-report", roles: ["warehouse", "logistics", "management", "finance", "procurement"], filters: ["location"], headers: ["Location", "SKU", "Product", "On hand (PCS)", "Reorder level", "Value"],
    numeric: [3, 4, 5], money: [5], totalCol: 5, map: (r) => [r.location_name, r.sku, r.name, r.qty_pcs, r.reorder_level_pcs, r.value] },
  balance: { title: "Stock balance", path: "/stock/stock-balance", roles: ["warehouse", "logistics", "management", "finance", "procurement"], filters: [], headers: ["SKU", "Product", "Warehouses (PCS)", "Trucks (PCS)", "Total (PCS)", "Reorder level"],
    numeric: [2, 3, 4, 5], money: [], map: (r) => [r.sku, r.name, r.warehouse_pcs, r.van_pcs, r.total_pcs, r.reorder_level_pcs] },
  ledger: { title: "Inventory ledger", path: "/stock/inventory-ledger", roles: ["warehouse", "logistics", "management", "finance", "procurement"], filters: ["dates", "location", "product"], headers: ["When", "SKU", "Product", "Location", "Type", "Direction", "Qty (PCS)", "Balance after", "Reference"],
    numeric: [6, 7], money: [], map: (r) => [new Date(r.created_at).toLocaleString("en-PH"), r.sku, r.name, r.location_name, r.movement_type, r.direction, r.qty_pcs, r.balance_after, r.reference_no ?? ""] },
  card: { title: "Product moves (stock card)", path: "/stock/stock-card", roles: ["warehouse", "logistics", "management", "finance", "procurement"], filters: ["dates", "location", "product"], needs: "product", headers: ["When", "Location", "Type", "Reference", "In", "Out", "Running balance"],
    numeric: [4, 5, 6], money: [], map: (r) => [new Date(r.created_at).toLocaleString("en-PH"), r.location_name, r.movement_type, r.reference_no ?? "", r.qty_in, r.qty_out, r.running] },
  forecast: { title: "Forecasted inventory", path: "/stock/forecast", roles: ["warehouse", "logistics", "management", "finance", "procurement"], filters: [], headers: ["SKU", "Product", "On hand", "Incoming (open POs)", "Outgoing (unserved orders)", "Forecast"],
    numeric: [2, 3, 4, 5], money: [], map: (r) => [r.sku, r.name, r.on_hand, r.incoming, r.outgoing, r.forecast] },
  unserved: { title: "Unserved stock (approved orders not yet delivered)", path: "/stock/unserved", roles: ["warehouse", "logistics", "management", "finance", "procurement"], filters: [], headers: ["Order", "Customer", "Needed by", "SKU", "Product", "Ordered (PCS)", "On hand (PCS)"],
    numeric: [5, 6], money: [], map: (r) => [r.so_no, r.customer, r.requested_date ?? "", r.sku, r.name, r.qty_pcs, r.on_hand] },
  purchase: { title: "Purchase analysis (by supplier)", path: "/stock/purchase-analysis", roles: ["procurement", "management", "finance"], filters: ["dates"], headers: ["Code", "Supplier", "Orders", "Ordered value", "Received value"],
    numeric: [2, 3, 4], money: [3, 4], totalCol: 3, map: (r) => [r.code, r.name, r.orders, r.ordered_value, r.received_value] },
  salesbook: { title: "Sales book (BIR)", path: "/accounting/sales-book", roles: ["management", "finance"], filters: ["dates"], headers: ["Date", "Document", "Type", "Customer", "TIN", "Gross", "VATable", "VAT-exempt", "Zero-rated", "VAT"],
    numeric: [5, 6, 7, 8, 9], money: [5, 6, 7, 8, 9], map: (r) => [r.date, r.doc_no, r.kind, r.party, r.tin ?? "", r.gross, r.vatable, r.exempt, r.zero, r.vat] },
  purchasebook: { title: "Purchase book (BIR)", path: "/accounting/purchase-book", roles: ["management", "finance"], filters: ["dates"], headers: ["Date", "Bill", "Supplier invoice", "Supplier", "TIN", "Gross", "Net of VAT", "Input VAT"],
    numeric: [5, 6, 7], money: [5, 6, 7], map: (r) => [r.date, r.doc_no, r.supplier_ref, r.party, r.tin ?? "", r.gross, r.net, r.vat] },
  apaging: { title: "Payables aging", path: `/accounting/ap-aging?asOf=${new Date().toISOString().slice(0, 10)}`, roles: ["management", "finance"], filters: [], headers: ["Supplier", "TIN", "Current", "1-30", "31-60", "61-90", "Over 90", "Total"],
    numeric: [2, 3, 4, 5, 6, 7], money: [2, 3, 4, 5, 6, 7], totalCol: 7, map: (r) => [r.supplier, r.tin ?? "", r.current, r.d30, r.d60, r.d90, r.over90, r.total] },
  crm: { title: "Pipeline analysis", path: "/crm/report", roles: ["sales", "management", "finance"], filters: [], headers: ["Stage", "Deals", "Expected revenue"],
    numeric: [1, 2], money: [2], totalCol: 2, map: (r) => [r.stage, r.deals, r.revenue] },
};

function ReportsInner() {
  const { can } = useAuth();
  const company = useCompany();
  const sp = useSearchParams();
  const first = Object.keys(reports).find((k) => can(...reports[k].roles)) ?? "sales";
  const [key, setKey] = useState(first);
  const [location, setLocation] = useState(""); const [product, setProduct] = useState("");
  useEffect(() => { const r = sp.get("report"); if (r && reports[r]) setKey(r); const l = sp.get("location"); if (l) setLocation(l); }, [sp]);
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [status, setStatus] = useState("");
  const rep = reports[key];
  const acct = rep.path.startsWith("/accounting/");
  const effFrom = from || (acct ? `${new Date().getFullYear()}-01-01` : ""); const effTo = to || (acct ? new Date().toISOString().slice(0, 10) : "");
  const qs = new URLSearchParams({ ...(rep.filters.includes("dates") && effFrom ? { from: effFrom } : {}), ...(rep.filters.includes("dates") && effTo ? { to: effTo } : {}), ...(rep.filters.includes("status") && status ? { status } : {}), ...(rep.filters.includes("location") && location ? { [rep.needs ? "locationId" : "locationId"]: location } : {}), ...(rep.filters.includes("product") && product ? { productId: product } : {}) }).toString();
  const allowed = can(...rep.roles);
  const ready = allowed && (!rep.needs || !!product);
  const { data, loading, error } = useApi<{ rows: any[] }>(ready ? `${rep.path}${qs ? `?${qs}` : ""}` : null);
  const places = useApi<{ items: { id: string; name: string }[] }>(rep.filters.includes("location") ? "/stock/overview" : null).data?.items ?? [];
  const prods = useApi<{ items: { id: string; sku: string; name: string }[] }>(rep.filters.includes("product") ? "/products" : null).data?.items ?? [];
  const visible = Object.entries(reports).filter(([, r]) => can(...r.roles));
  if (!visible.length) return <p className="panel p-6 text-sm text-ink-soft">There are no reports for your role.</p>;
  if (!allowed) return <p className="panel p-6 text-sm text-ink-soft">This report isn't available to your role. Pick another one from the menu.</p>;

  const table: Cell[][] = (data?.rows ?? []).map(rep.map);
  const total = rep.totalCol != null ? table.reduce((s, r) => s + Number(r[rep.totalCol!] || 0), 0) : null;
  const show = (v: Cell, i: number) => rep.money.includes(i) ? peso(Number(v)) : rep.numeric.includes(i) ? Number(v).toLocaleString("en-PH") : v;
  const stamp = new Date().toISOString().slice(0, 10);
  const range = from || to ? `${from || "start"} to ${to || "today"}` : "All dates";

  return (
    <>
      <PageHeader title="Reports" subtitle="Pick a report, filter it, then print it or export it to Excel."
        actions={<>
          <Button variant="ghost" disabled={!table.length} onClick={() => downloadCsv(`${key}-${stamp}.csv`, rep.headers, table)}><Download className="h-4 w-4" />Export CSV</Button>
          <Button variant="ghost" disabled={!table.length} onClick={() => printSheet({ company, title: rep.title, subtitle: range, meta: [["Rows", String(table.length)]], head: rep.headers,
            rows: table.map((r) => r.map(show)), numeric: rep.numeric, total: total == null ? undefined : peso(total), footer: "" })}><Printer className="h-4 w-4" />Print</Button>
        </>} />
      <div className="mb-4 flex flex-wrap items-end gap-4">
        <Field label="Report"><Select className="!w-72" value={key} onChange={(e) => setKey(e.target.value)}>{visible.map(([k, r]) => <option key={k} value={k}>{r.title}</option>)}</Select></Field>
        {rep.filters.includes("dates") && <><Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field></>}
        {rep.filters.includes("location") && <Field label="Warehouse / truck"><Select className="!w-56" value={location} onChange={(e) => setLocation(e.target.value)}><option value="">All</option>{places.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>}
        {rep.filters.includes("product") && <Field label={rep.needs ? "Product (required)" : "Product"}><Select className="!w-64" value={product} onChange={(e) => setProduct(e.target.value)}><option value="">{rep.needs ? "Choose a product…" : "All"}</option>{prods.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</Select></Field>}
        {rep.filters.includes("status") && <Field label="Status"><Select className="!w-40" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option><option value="DRAFT">Draft</option><option value="APPROVED">Approved</option><option value="POSTED">Posted</option><option value="CANCELLED">Cancelled</option></Select></Field>}
      </div>
      {error && <ErrorNote message={error} />}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !table.length ? <Empty title={rep.needs && !product ? "Choose a product to see its moves" : "Nothing to report for these filters"} /> : (
          <table className="w-full min-w-[640px]">
            <thead className="border-b border-line"><tr>{rep.headers.map((h, i) => <th key={h} className={`th ${rep.numeric.includes(i) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">{table.map((r, i) => <tr key={i} className="hover:bg-paper/60">{r.map((c, j) => <td key={j} className={`td text-sm ${rep.numeric.includes(j) ? "text-right tabular-nums" : ""}`}>{show(c, j)}</td>)}</tr>)}</tbody>
            {total != null && <tfoot><tr className="border-t-2 border-line bg-paper font-bold"><td className="td" colSpan={rep.totalCol}>Total ({table.length} rows)</td><td className="td text-right tabular-nums">{peso(total)}</td>{rep.headers.slice(rep.totalCol! + 1).map((h) => <td key={h} />)}</tr></tfoot>}
          </table>
        )}
      </div>
    </>
  );
}

export default function ReportsPage() { return <Suspense fallback={<Skeleton />}><ReportsInner /></Suspense>; }
