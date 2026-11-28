"use client";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Count, countLabel, countTone, scopeText } from "@/lib/counts";
import { dt } from "@/lib/units";

function NewCount({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const locations = useApi<{ items: { id: string; name: string; type: string }[] }>("/locations");
  const products = useApi<{ items: { id: string; sku: string; name: string }[] }>("/products");
  const cats = useApi<{ items: string[] }>("/counts/categories");
  const [f, setF] = useState({ locationId: "", scope: "ALL", category: "", productId: "", cutoffDate: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { const r = await api<{ id: string }>("/counts", { method: "POST", body: f }); router.push(`/counts/${r.id}`); }
    catch (err) { setError((err as ApiError).fields ? "Please complete the form" : (err as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title="New inventory adjustment" onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Warehouse or truck"><Select value={f.locationId} onChange={(e) => setF({ ...f, locationId: e.target.value })}><option value="">Choose a location</option>{locations.data?.items.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
          <Field label="Count as of" hint="Leave empty for today"><Input type="date" value={f.cutoffDate} onChange={(e) => setF({ ...f, cutoffDate: e.target.value })} /></Field>
          <Field label="Inventory of"><Select value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })}><option value="ALL">All products</option><option value="CATEGORY">One category</option><option value="PRODUCT">One product</option></Select></Field>
          {f.scope === "CATEGORY" && <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">Choose a category</option>{cats.data?.items.map((c) => <option key={c}>{c}</option>)}</Select></Field>}
          {f.scope === "PRODUCT" && <Field label="Product"><Select value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })}><option value="">Choose a product</option>{products.data?.items.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</Select></Field>}
        </div>
        <Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Optional" /></Field>
        <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Start counting</Button></div>
      </form>
    </Modal>
  );
}

export default function CountsPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const { data, loading, error } = useApi<{ items: Count[] }>(`/counts${status ? `?status=${status}` : ""}`);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader title="Inventory adjustments" subtitle="Count what is really on the shelf, compare it with the system, then validate to post the gains and losses."
        actions={can("warehouse") && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New adjustment</Button>} />
      {error && <div className="mb-4"><ErrorNote message={error} /></div>}
      <Select className="mb-4 max-w-[12rem]" aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All statuses</option><option value="IN_PROGRESS">In progress</option><option value="DONE">Done</option><option value="CANCELLED">Cancelled</option>
      </Select>
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No inventory adjustments yet" /> : (
          <table className="w-full min-w-[720px]">
            <thead className="border-b border-line"><tr><th className="th">Count</th><th className="th">Location</th><th className="th">Scope</th><th className="th">Counted</th><th className="th">Differences</th><th className="th">Status</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((c) => (
                <tr key={c.id} className="hover:bg-paper/60">
                  <td className="td font-bold"><Link href={`/counts/${c.id}`} className="text-teal-700 hover:underline">{c.count_no}</Link><div className="text-xs font-normal text-ink-soft">{dt(c.created_at)} · {c.created_by_name}</div></td>
                  <td className="td text-sm">{c.location_name}</td>
                  <td className="td text-sm">{scopeText(c)}</td>
                  <td className="td tabular-nums">{c.counted_count} / {c.line_count}</td>
                  <td className="td tabular-nums">{c.diff_count}</td>
                  <td className="td"><Badge tone={countTone[c.status]}>{countLabel[c.status]}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {adding && <NewCount onClose={() => setAdding(false)} />}
    </>
  );
}
