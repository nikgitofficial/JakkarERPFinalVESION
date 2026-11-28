"use client";
import { Mail, Phone, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge, Empty, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";

interface Contact { id: string; type: "CUSTOMER" | "SUPPLIER"; code: string; name: string; contact_name: string | null; phone: string | null; email: string | null; address: string | null }
const PAGE = 24;

export default function ContactsPage() {
  const [search, setSearch] = useState(""); const [term, setTerm] = useState("");
  const [type, setType] = useState(""); const [page, setPage] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setTerm(search); setPage(0); }, 300); return () => clearTimeout(t); }, [search]);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (term) qs.set("search", term); if (type) qs.set("type", type);
  const { data, loading, error } = useApi<{ items: Contact[]; total: number }>(`/contacts?${qs}`);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));
  return (
    <>
      <PageHeader title="Contacts" subtitle="Everyone you sell to or buy from, in one place. Add or edit them under Customers and Suppliers." />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative min-w-[14rem] flex-1"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-soft" aria-hidden />
          <Input aria-label="Search contacts" className="pl-9" placeholder="Search name, code, contact or email" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select aria-label="Type" className="w-44" value={type} onChange={(e) => { setType(e.target.value); setPage(0); }}>
          <option value="">Customers & suppliers</option><option value="CUSTOMER">Customers</option><option value="SUPPLIER">Suppliers</option></Select>
      </div>
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No contacts found" hint="Try a different search." /> : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {data.items.map((c) => (
              <li key={`${c.type}-${c.id}`} className="panel p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><div className="truncate font-bold">{c.name}</div><div className="text-xs text-ink-soft">{c.code}{c.contact_name ? ` · ${c.contact_name}` : ""}</div></div>
                  <Badge tone={c.type === "CUSTOMER" ? "good" : "info"}>{c.type === "CUSTOMER" ? "Customer" : "Supplier"}</Badge>
                </div>
                <div className="mt-3 space-y-1 text-sm text-ink-soft">
                  {c.phone && <div className="flex items-center gap-2"><Phone className="h-4 w-4" aria-hidden />{c.phone}</div>}
                  {c.email && <div className="flex items-center gap-2"><Mail className="h-4 w-4" aria-hidden /><span className="truncate">{c.email}</span></div>}
                  {c.address && <div className="truncate">{c.address}</div>}
                </div>
                <Link href={c.type === "CUSTOMER" ? "/customers" : "/suppliers"} className="mt-3 inline-block text-sm font-bold text-teal-700 hover:underline">Open {c.type === "CUSTOMER" ? "customers" : "suppliers"}</Link>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex items-center justify-between text-sm text-ink-soft">
            <span>{data.total.toLocaleString()} contacts</span>
            <span className="flex items-center gap-3">
              <button className="font-bold text-teal-700 disabled:opacity-40" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              Page {page + 1} of {pages}
              <button className="font-bold text-teal-700 disabled:opacity-40" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </span>
          </div>
        </>
      )}
    </>
  );
}
