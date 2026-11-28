"use client";
import Link from "next/link";
import { useState } from "react";
import { CreditBadge, CreditStatus } from "@/components/StatusBadges";
import { Button, Empty, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt, peso } from "@/lib/units";

interface Row { id: string; credit_no: string; status: CreditStatus; amount: number; reason: string; issued_at: string; invoice_no: string; customer_name: string }
const PAGE = 20;

export default function CreditNotesPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (status) qs.set("status", status);
  if (search) qs.set("search", search);
  const { data, loading, error } = useApi<{ items: Row[]; total: number }>(`/credit-notes?${qs}`);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));

  return (
    <>
      <PageHeader title="Credit notes" subtitle="Reductions to what customers owe, for goods returned or amounts corrected. A mistake is voided with a reason, never edited."
        actions={can("finance") ? <Link href="/credit-notes/new"><Button>New credit note</Button></Link> : undefined} />
      <div className="mb-4 flex flex-wrap gap-3">
        <Input className="max-w-xs" placeholder="Search note, invoice or customer" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} aria-label="Search credit notes" />
        <Select className="max-w-[12rem]" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Filter by status">
          <option value="">All statuses</option><option value="POSTED">Posted</option><option value="VOID">Void</option>
        </Select>
      </div>
      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div>
          : loading && !data ? <Skeleton />
          : !data?.items.length ? <Empty title="No credit notes" hint="Issue one from an invoice that still has a balance." />
          : (
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Credit note</th><th className="th">Invoice</th><th className="th">Customer</th><th className="th">Status</th><th className="th text-right">Amount</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.items.map((n) => (
                  <tr key={n.id} className="hover:bg-paper/60">
                    <td className="td"><Link href={`/credit-notes/${n.id}`} className="font-bold text-teal-700 hover:underline">{n.credit_no}</Link>
                      <div className="max-w-xs truncate text-xs text-ink-soft">{n.reason}</div></td>
                    <td className="td text-sm">{n.invoice_no}<div className="text-xs text-ink-soft">{dt(n.issued_at)}</div></td>
                    <td className="td">{n.customer_name}</td>
                    <td className="td"><CreditBadge status={n.status} /></td>
                    <td className={`td text-right font-bold tabular-nums ${n.status === "VOID" ? "text-ink-faint line-through" : ""}`}>{peso(n.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {data && data.total > PAGE && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-ink-soft">Page {page + 1} of {pages}</span>
          <div className="flex gap-2">
            <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      )}
    </>
  );
}
