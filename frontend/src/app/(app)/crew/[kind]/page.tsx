"use client";
import { Plus } from "lucide-react";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type Kind = "salesmen" | "drivers" | "helpers";
interface Person {
  id: string; code: string; name: string; phone: string | null; is_active: boolean; license_no?: string | null;
  route_id?: string | null; vehicle_id?: string | null; driver_id?: string | null; helper_id?: string | null;
  route_code?: string | null; route_name?: string | null; truck_name?: string | null; truck_model?: string | null; truck_plate?: string | null;
  driver_name?: string | null; helper_name?: string | null; kind?: "BOOKING" | "ROUTE_VAN";
}
interface Opt { id: string; code?: string; name: string }

const META: Record<Kind, { title: string; one: string; blurb: string }> = {
  salesmen: { title: "Salesmen", one: "salesman", blurb: "Each salesman has a standing team: route, truck, driver and helper. Picking the salesman on a booking fills these in automatically." },
  drivers: { title: "Drivers", one: "driver", blurb: "Drivers who can be assigned to a salesman's truck." },
  helpers: { title: "Helpers", one: "helper", blurb: "Helpers who ride with a salesman's truck." },
};

function PersonModal({ kind, item, onClose, onDone }: { kind: Kind; item?: Person; onClose: () => void; onDone: () => void }) {
  const routes = useApi<{ items: Opt[] }>(kind === "salesmen" ? "/logistics/routes" : null);
  const trucks = useApi<{ items: Opt[] }>(kind === "salesmen" ? "/locations/manage?type=VEHICLE" : null);
  const drivers = useApi<{ items: Opt[] }>(kind === "salesmen" ? "/crew/drivers" : null);
  const helpers = useApi<{ items: Opt[] }>(kind === "salesmen" ? "/crew/helpers" : null);
  const [f, setF] = useState({
    code: item?.code ?? "", name: item?.name ?? "", phone: item?.phone ?? "", licenseNo: item?.license_no ?? "",
    routeId: item?.route_id ?? "", vehicleId: item?.vehicle_id ?? "", driverId: item?.driver_id ?? "", helperId: item?.helper_id ?? "", kind: item?.kind ?? "BOOKING",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setErrs({});
    const body: Record<string, unknown> = { code: f.code, name: f.name, phone: f.phone || null };
    if (kind === "drivers") body.licenseNo = f.licenseNo || null;
    if (kind === "salesmen") Object.assign(body, { routeId: f.routeId || null, vehicleId: f.vehicleId || null, driverId: f.driverId || null, helperId: f.helperId || null, kind: f.kind });
    try {
      await api(item ? `/crew/${kind}/${item.id}` : `/crew/${kind}`, { method: item ? "PATCH" : "POST", body });
      onDone();
    } catch (err) {
      const x = err as ApiError;
      setError(x.fields ? "Please fix the highlighted fields" : x.message); setErrs(x.fields ?? {}); setBusy(false);
    }
  }
  const pick = (label: string, k: "routeId" | "vehicleId" | "driverId" | "helperId", list: Opt[] | undefined, hint?: string) => (
    <Field label={label} hint={hint} error={errs[k]}>
      <Select value={f[k]} onChange={set(k)}><option value="">{k === "helperId" ? "No helper" : `Choose ${label.toLowerCase()}`}</option>
        {list?.map((o) => <option key={o.id} value={o.id}>{o.code ? `${o.code} · ` : ""}{o.name}</option>)}</Select>
    </Field>
  );
  return (
    <Modal title={`${item ? "Edit" : "Add"} ${META[kind].one}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field label="Code" error={errs.code}><Input autoFocus value={f.code} onChange={set("code")} /></Field>
          <Field label="Name" error={errs.name}><Input value={f.name} onChange={set("name")} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone" hint="Optional" error={errs.phone}><Input value={f.phone} onChange={set("phone")} /></Field>
          {kind === "drivers" && <Field label="License no." hint="Optional" error={errs.licenseNo}><Input value={f.licenseNo} onChange={set("licenseNo")} /></Field>}
        </div>
        {kind === "salesmen" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Salesman type" hint={f.kind === "ROUTE_VAN" ? "Sells from a loaded van. Goods are loaded by a manual picklist and invoiced when the salesman remits (Van sales)." : "Takes bookings that are picked, delivered by truck and then invoiced."}>
              <Select value={f.kind} onChange={set("kind")}><option value="BOOKING">Booking salesman</option><option value="ROUTE_VAN">Route van salesman</option></Select></Field>
            <div />
            {pick("Route", "routeId", routes.data?.items, "Decides the warehouse the goods come from")}
            {pick("Truck", "vehicleId", trucks.data?.items, "Model and plate come from Truck Profile")}
            {pick("Driver", "driverId", drivers.data?.items)}
            {pick("Helper", "helperId", helpers.data?.items)}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{item ? "Save changes" : "Add"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function CrewPage() {
  const { kind } = useParams<{ kind: string }>();
  const k = (kind in META ? kind : "salesmen") as Kind;
  const { can } = useAuth();
  const canEdit = can("management", "logistics");
  const { data, loading, error, reload } = useApi<{ items: Person[] }>(k === "salesmen" ? "/crew/salesmen?all=1" : `/crew/${k}`);
  const [modal, setModal] = useState<{ item?: Person } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const m = META[k];

  async function toggle(p: Person) {
    setActionError(null);
    try { await api(`/crew/${k}/${p.id}`, { method: "PATCH", body: { isActive: !p.is_active } }); reload(); }
    catch (e) { setActionError((e as ApiError).message); }
  }
  return (
    <>
      <PageHeader title={m.title} subtitle={m.blurb} actions={canEdit && <Button onClick={() => setModal({})}><Plus className="h-4 w-4" />Add {m.one}</Button>} />
      {(error || actionError) && <div className="mb-4"><ErrorNote message={(error || actionError)!} /></div>}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title={`No ${m.title.toLowerCase()} yet`} hint={canEdit ? `Use Add ${m.one} to create one.` : undefined} /> : (
          <table className="w-full min-w-[720px]">
            <thead className="border-b border-line"><tr>
              <th className="th">Code</th><th className="th">Name</th><th className="th">Phone</th>
              {k === "salesmen" && <><th className="th">Route</th><th className="th">Truck</th><th className="th">Driver</th><th className="th">Helper</th></>}
              {k === "drivers" && <th className="th">License</th>}
              <th className="th">Status</th>{canEdit && <th className="th"><span className="sr-only">Actions</span></th>}
            </tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((p) => (
                <tr key={p.id} className={p.is_active ? "hover:bg-paper/60" : "bg-paper/50 text-ink-soft"}>
                  <td className="td font-bold">{p.code}</td><td className="td">{p.name}{k === "salesmen" && p.kind === "ROUTE_VAN" && <> <Badge tone="info">Route van</Badge></>}</td><td className="td text-sm">{p.phone ?? "—"}</td>
                  {k === "salesmen" && <>
                    <td className="td text-sm">{p.route_name ? `${p.route_code} · ${p.route_name}` : "—"}</td>
                    <td className="td text-sm">{p.truck_name ?? "—"}<div className="text-xs text-ink-soft">{[p.truck_model, p.truck_plate].filter(Boolean).join(" · ")}</div></td>
                    <td className="td text-sm">{p.driver_name ?? "—"}</td><td className="td text-sm">{p.helper_name ?? "—"}</td>
                  </>}
                  {k === "drivers" && <td className="td text-sm">{p.license_no ?? "—"}</td>}
                  <td className="td">{p.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</td>
                  {canEdit && <td className="td whitespace-nowrap text-right">
                    <button className="mr-4 text-sm font-bold text-teal-700 hover:underline" onClick={() => setModal({ item: p })}>Edit</button>
                    <button className="text-sm font-bold text-ink-soft hover:underline" onClick={() => toggle(p)}>{p.is_active ? "Deactivate" : "Reactivate"}</button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {modal && <PersonModal key={modal.item?.id ?? "new"} kind={k} item={modal.item} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
    </>
  );
}
