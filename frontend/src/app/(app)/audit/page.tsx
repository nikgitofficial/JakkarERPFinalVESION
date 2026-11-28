"use client";
import { Fragment, useState } from "react";
import { Badge, Button, Empty, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt } from "@/lib/units";

interface Row {
  id: number; at: string; actor_name: string | null; action: string; entity_type: string; entity_id: string | null;
  summary: string | null; data: Record<string, unknown> | null; request_id: string | null;
}
const PAGE = 50;

export default function AuditPage() {
  const { can } = useAuth();
  const [entityType, setEntityType] = useState("");
  const [action, setAction] = useState("");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);

  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (entityType) qs.set("entityType", entityType);
  if (action) qs.set("action", action);
  if (search) qs.set("search", search);
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  const { data, loading, error } = useApi<{ items: Row[]; total: number; entity_types: string[]; actions: string[] }>(can() ? `/audit?${qs}` : null);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); };

  if (!can()) return <p className="panel p-6 text-sm text-ink-soft">Only administrators can read the audit log.</p>;

  return (
    <>
      <PageHeader title="Audit log" subtitle="Who changed what, and when. Entries are written with the change itself and can't be edited or removed." />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Input placeholder="Search person or summary" value={search} onChange={(e) => reset(setSearch)(e.target.value)} aria-label="Search the audit log" />
        <Select value={entityType} onChange={(e) => reset(setEntityType)(e.target.value)} aria-label="Filter by record type">
          <option value="">All record types</option>{data?.entity_types.map((t) => <option key={t} value={t}>{t}</option>)}
        </Select>
        <Select value={action} onChange={(e) => reset(setAction)(e.target.value)} aria-label="Filter by action">
          <option value="">All actions</option>{data?.actions.map((a) => <option key={a} value={a}>{a}</option>)}
        </Select>
        <Input type="date" value={from} onChange={(e) => reset(setFrom)(e.target.value)} aria-label="From date" />
        <Input type="date" value={to} onChange={(e) => reset(setTo)(e.target.value)} aria-label="To date" />
      </div>
      <div className="panel overflow-x-auto">
        {error ? <div className="p-4"><ErrorNote message={error} /></div>
          : loading && !data ? <Skeleton rows={8} />
          : !data?.items.length ? <Empty title="Nothing matches" hint="Try widening the filters." />
          : (
            <table className="w-full min-w-[860px]">
              <thead className="border-b border-line"><tr>
                <th className="th">When</th><th className="th">Who</th><th className="th">Action</th><th className="th">What happened</th><th className="th" />
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.items.map((r) => (
                  <Fragment key={r.id}>
                    <tr className="align-top">
                      <td className="td whitespace-nowrap text-sm">{dt(r.at)}</td>
                      <td className="td text-sm">{r.actor_name ?? "System"}</td>
                      <td className="td"><Badge tone="info">{r.action}</Badge></td>
                      <td className="td text-sm">{r.summary ?? "—"}</td>
                      <td className="td text-right">
                        {(r.data || r.request_id) && <button className="text-sm font-bold text-teal-700 hover:underline" aria-expanded={openId === r.id}
                          onClick={() => setOpenId(openId === r.id ? null : r.id)}>{openId === r.id ? "Hide" : "Details"}</button>}
                      </td>
                    </tr>
                    {openId === r.id && (
                      <tr className="bg-paper/60">
                        <td colSpan={5} className="px-4 py-3">
                          <div className="mb-2 text-xs text-ink-soft">{r.entity_type} {r.entity_id}{r.request_id && ` · request ${r.request_id}`}</div>
                          {r.data && <pre className="overflow-x-auto rounded-lg bg-white p-3 text-xs">{JSON.stringify(r.data, null, 2)}</pre>}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {data && data.total > PAGE && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-ink-soft">Page {page + 1} of {pages} · {data.total} entries</span>
          <div className="flex gap-2">
            <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      )}
    </>
  );
}
