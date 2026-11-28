"use client";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Route {
  id: string; code: string; name: string; area: string | null; warehouse_id: string; vehicle_id: string | null;
  driver_name: string | null; salesman_name: string | null; is_active: boolean; warehouse_name: string; vehicle_name: string | null; stop_count: number;
}
interface Place { id: string; code: string; name: string; type: "WAREHOUSE" | "VEHICLE" }

function VehicleModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try { await api("/locations", { method: "POST", body: { code, name, type: "VEHICLE" } }); onDone(); }
    catch (err) { const e = err as ApiError; setError(e.fields ? "Please fix the highlighted fields" : e.message); setFields(e.fields ?? {}); setBusy(false); }
  }
  return (
    <Modal title="New vehicle" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <p className="text-sm text-ink-soft">A vehicle is also a stock location, so truck stock can be tracked once loading is built.</p>
        <Field label="Code" hint="For example TRK-ABC123" error={fields.code}><Input value={code} onChange={(e) => setCode(e.target.value)} /></Field>
        <Field label="Name" hint="For example Truck ABC-123" error={fields.name}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Create vehicle</Button>
        </div>
      </form>
    </Modal>
  );
}

function RouteModal({ route, places, onClose, onDone }: { route?: Route; places: Place[]; onClose: () => void; onDone: () => void }) {
  const warehouses = places.filter((p) => p.type === "WAREHOUSE");
  const vehicles = places.filter((p) => p.type === "VEHICLE");
  const [f, setF] = useState({
    code: route?.code ?? "", name: route?.name ?? "", area: route?.area ?? "",
    warehouseId: route?.warehouse_id ?? (warehouses.length === 1 ? warehouses[0].id : ""),
    vehicleId: route?.vehicle_id ?? "", driverName: route?.driver_name ?? "", salesmanName: route?.salesman_name ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try {
      await api(route ? `/logistics/routes/${route.id}` : "/logistics/routes", { method: route ? "PATCH" : "POST", body: f });
      onDone();
    } catch (err) {
      const e = err as ApiError;
      setError(e.fields ? "Please fix the highlighted fields" : e.message); setFields(e.fields ?? {}); setBusy(false);
    }
  }

  return (
    <Modal title={route ? "Edit route" : "New route"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field label="Code" error={fields.code}><Input value={f.code} onChange={set("code")} placeholder="DVO-NORTH-01" /></Field>
          <Field label="Name" error={fields.name}><Input value={f.name} onChange={set("name")} placeholder="Davao North" /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Territory" hint="Matches the delivery area on customers" error={fields.area}><Input value={f.area} onChange={set("area")} placeholder="North" /></Field>
          <Field label="Loads from" error={fields.warehouseId}>
            <Select value={f.warehouseId} onChange={set("warehouseId")}>
              <option value="">Choose a warehouse</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Field>
          <Field label="Usual vehicle" hint="Optional" error={fields.vehicleId}>
            <Select value={f.vehicleId} onChange={set("vehicleId")}>
              <option value="">No usual vehicle</option>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </Select>
          </Field>
          <Field label="Usual driver" hint="Optional" error={fields.driverName}><Input value={f.driverName} onChange={set("driverName")} /></Field>
          <Field label="Usual salesman" hint="Optional" error={fields.salesmanName}><Input value={f.salesmanName} onChange={set("salesmanName")} /></Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{route ? "Save changes" : "Create route"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function RoutesPage() {
  const { can } = useAuth();
  const routes = useApi<{ items: Route[] }>("/logistics/routes");
  const places = useApi<{ items: Place[] }>("/locations");
  const [modal, setModal] = useState<{ route?: Route } | null>(null);
  const [vehicle, setVehicle] = useState(false);
  const canEdit = can("logistics");

  async function toggle(r: Route) {
    await api(`/logistics/routes/${r.id}`, { method: "PATCH", body: { is_active: !r.is_active } });
    routes.reload();
  }

  return (
    <>
      <PageHeader title="Routes" subtitle="A route is a territory with its usual vehicle, crew and an ordered list of customer stops."
        actions={canEdit && <>
          <Button variant="ghost" onClick={() => setVehicle(true)}>New vehicle</Button>
          {places.data && <Button onClick={() => setModal({})}><Plus className="h-4 w-4" />New route</Button>}
        </>} />
      <div className="panel overflow-x-auto">
        {routes.error ? <div className="p-4"><ErrorNote message={routes.error} /></div>
          : routes.loading && !routes.data ? <Skeleton />
          : !routes.data?.items.length ? <Empty title="No routes yet" hint={canEdit ? "Create a route, then add its customer stops." : undefined} />
          : (
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-line"><tr>
                <th className="th">Route</th><th className="th">Vehicle and crew</th><th className="th">Loads from</th><th className="th">Stops</th><th className="th">Status</th>
                {canEdit && <th className="th"><span className="sr-only">Actions</span></th>}
              </tr></thead>
              <tbody className="divide-y divide-line">
                {routes.data.items.map((r) => (
                  <tr key={r.id} className={r.is_active ? "hover:bg-paper/60" : "bg-paper/50 text-ink-soft"}>
                    <td className="td"><Link href={`/routes/${r.id}`} className="font-bold text-teal-700 hover:underline">{r.code}</Link>
                      <div className="text-xs text-ink-soft">{r.name}{r.area ? ` · ${r.area}` : ""}</div></td>
                    <td className="td text-sm">{r.vehicle_name ?? "No usual vehicle"}<div className="text-xs text-ink-soft">{[r.driver_name, r.salesman_name].filter(Boolean).join(" / ") || "No crew set"}</div></td>
                    <td className="td text-sm">{r.warehouse_name}</td>
                    <td className="td tabular-nums">{r.stop_count} {r.stop_count === 1 ? "customer" : "customers"}</td>
                    <td className="td">{r.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</td>
                    {canEdit && <td className="td whitespace-nowrap text-right">
                      <button className="mr-4 text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ route: r })}>Edit</button>
                      <button className="text-sm font-bold text-ink-soft hover:underline" onClick={() => toggle(r)}>{r.is_active ? "Deactivate" : "Reactivate"}</button>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {modal && places.data && <RouteModal route={modal.route} places={places.data.items} onClose={() => setModal(null)} onDone={() => { setModal(null); routes.reload(); }} />}
      {vehicle && <VehicleModal onClose={() => setVehicle(false)} onDone={() => { setVehicle(false); places.reload(); }} />}
    </>
  );
}
