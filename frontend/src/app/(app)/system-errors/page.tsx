"use client";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";

interface Err { id: string; message: string; stack: string | null; method: string | null; path: string | null; request_id: string | null; occurrences: number; first_seen: string; last_seen: string; resolved_at: string | null }
const when = (s: string) => new Date(s).toLocaleString();

export default function SystemErrorsPage() {
  const [all, setAll] = useState(false); const [err, setErr] = useState<string | null>(null); const [open, setOpen] = useState<string | null>(null);
  const { data, loading, error, reload } = useApi<{ items: Err[] }>(`/admin/errors${all ? "?all=1" : ""}`);
  async function resolve(e: Err) { setErr(null); try { await api(`/admin/errors/${e.id}/resolve`, { method: "POST", body: {} }); reload(); } catch (x) { setErr((x as ApiError).message); } }
  return (
    <>
      <PageHeader title="System errors" subtitle="Problems the server ran into, grouped by cause. Mark one resolved once it is fixed; it returns if it happens again."
        actions={<Button variant="ghost" onClick={() => setAll(!all)}>{all ? "Show open only" : "Show resolved too"}</Button>} />
      {(err || error) && <div className="mb-4"><ErrorNote message={(err || error)!} /></div>}
      {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No errors" hint="Nothing has gone wrong that the server noticed." /> : (
        <div className="space-y-3">{data.items.map((e) => (
          <div key={e.id} className="panel p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0"><div className="font-bold">{e.message}</div><div className="mt-1 text-xs text-ink-soft">{e.method} {e.path} · {e.occurrences}× · last {when(e.last_seen)} · first {when(e.first_seen)}{e.request_id ? ` · request ${e.request_id}` : ""}</div></div>
              <div className="flex items-center gap-2">{e.resolved_at ? <Badge tone="good">Resolved</Badge> : <Button variant="ghost" onClick={() => resolve(e)}>Mark resolved</Button>}<Button variant="ghost" onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? "Hide details" : "Details"}</Button></div>
            </div>
            {open === e.id && <pre className="mt-3 max-h-64 overflow-auto rounded bg-paper p-3 text-xs">{e.stack ?? "No stack trace"}</pre>}
          </div>))}</div>)}
    </>
  );
}
