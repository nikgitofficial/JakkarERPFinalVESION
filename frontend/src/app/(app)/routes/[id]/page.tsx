"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Empty, ErrorNote, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Stop { customer_id: string; code: string; name: string; area: string | null; address: string | null; is_active: boolean }
interface Detail {
  route: { id: string; code: string; name: string; area: string | null; warehouse_name: string; vehicle_name: string | null; driver_name: string | null; salesman_name: string | null };
  stops: Stop[]; available: Stop[];
}

export default function RouteDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<Detail>(`/logistics/routes/${id}`);
  const [list, setList] = useState<Stop[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const canEdit = can("logistics");

  useEffect(() => { if (data) { setList(data.stops); setDirty(false); } }, [data]);

  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Skeleton rows={6} />;
  if (!data) return null;
  const { route } = data;

  const inList = new Set(list.map((s) => s.customer_id));
  const pool = [...data.available, ...data.stops].filter((s) => !inList.has(s.customer_id) && s.is_active);
  const change = (next: Stop[]) => { setList(next); setDirty(true); };
  const move = (i: number, d: number) => { const n = [...list]; [n[i], n[i + d]] = [n[i + d], n[i]]; change(n); };

  async function save() {
    setBusy(true); setSaveError(null);
    try { await api(`/logistics/routes/${id}/stops`, { method: "PUT", body: { customerIds: list.map((s) => s.customer_id) } }); reload(); }
    catch (e) { setSaveError((e as ApiError).message); }
    setBusy(false);
  }

  return (
    <>
      <Link href="/routes" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All routes</Link>
      <PageHeader title={route.code}
        subtitle={`${route.name}${route.area ? ` · ${route.area}` : ""} · loads from ${route.warehouse_name} · ${route.vehicle_name ?? "no usual vehicle"}${route.driver_name ? ` · ${route.driver_name}` : ""}`} />

      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="font-serif text-lg font-bold">Customer stops</h2>
            <p className="text-sm text-ink-soft">The visiting order. Every trip on this route follows it.</p>
          </div>
          {canEdit && (
            <div className="flex items-center gap-3">
              {saveError && <span className="text-sm text-red-600">{saveError}</span>}
              <Button disabled={!dirty} loading={busy} onClick={save}>Save stop order</Button>
            </div>
          )}
        </div>
        {!list.length ? <Empty title="No stops yet" hint={canEdit ? "Add the customers this route visits." : undefined} /> : (
          <ol className="divide-y divide-line">
            {list.map((s, i) => (
              <li key={s.customer_id} className="flex items-center gap-3 px-5 py-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-logistics text-sm font-bold text-white">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-bold">{s.name} {!s.is_active && <span className="text-xs font-normal text-red-600">inactive, remove it</span>}</div>
                  <div className="truncate text-xs text-ink-soft">{[s.code, s.area, s.address].filter(Boolean).join(" · ")}</div>
                </div>
                {canEdit && (
                  <div className="flex gap-1">
                    <button aria-label={`Move ${s.name} up`} disabled={i === 0} onClick={() => move(i, -1)} className="grid h-8 w-8 place-items-center rounded-md text-ink-soft hover:bg-paper disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                    <button aria-label={`Move ${s.name} down`} disabled={i === list.length - 1} onClick={() => move(i, 1)} className="grid h-8 w-8 place-items-center rounded-md text-ink-soft hover:bg-paper disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                    <button aria-label={`Remove ${s.name}`} onClick={() => change(list.filter((x) => x.customer_id !== s.customer_id))} className="grid h-8 w-8 place-items-center rounded-md text-ink-soft hover:bg-paper"><X className="h-4 w-4" /></button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        {canEdit && (
          <div className="border-t border-line p-4">
            <Select aria-label="Add a customer" value="" disabled={!pool.length}
              onChange={(e) => { const s = pool.find((x) => x.customer_id === e.target.value); if (s) change([...list, s]); }}>
              <option value="">{pool.length ? "Add a customer to the end of the route" : "Every active customer is on a route"}</option>
              {pool.map((s) => <option key={s.customer_id} value={s.customer_id}>{s.name}{s.area ? ` · ${s.area}` : ""}</option>)}
            </Select>
            <p className="mt-2 text-xs text-ink-soft">A customer belongs to one route. Customers in this route's territory are listed first.</p>
          </div>
        )}
      </section>
    </>
  );
}
