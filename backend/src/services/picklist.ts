import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { Unit, pcsPerUnit } from "../lib/units";
import { audit } from "./audit";
import { confirmDelivery, type DeliveryInput } from "./delivery";
import { transferStock } from "./inventory";
import { phToday } from "./ledger";

type Db = { query: (text: string, params?: any[]) => Promise<{ rows: any[] }> };

/** The team a salesman works with. A booking needs all of route, truck and driver; the helper is optional. */
export async function crewOf(c: Db, salesmanId: string) {
  const { rows: [s] } = await c.query(
    `select s.id, s.name, s.is_active, s.kind, s.route_id, s.vehicle_id, s.driver_id, s.helper_id,
            r.is_active as route_active, v.is_active as vehicle_active, d.is_active as driver_active
       from salesmen s left join routes r on r.id = s.route_id left join locations v on v.id = s.vehicle_id
       left join drivers d on d.id = s.driver_id where s.id = $1`, [salesmanId]);
  if (!s) throw new AppError(404, "Salesman not found");
  if (!s.is_active) throw new AppError(409, `${s.name} is inactive`);
  if (s.kind === "ROUTE_VAN") throw new AppError(409, `${s.name} is a route van salesman. Van sales are loaded and remitted under Van sales, not booked.`);
  if (!s.route_id || !s.route_active) throw new AppError(409, `${s.name} has no active route. Set it in Setup → Salesmen.`);
  if (!s.vehicle_id || !s.vehicle_active) throw new AppError(409, `${s.name} has no active truck. Set it in Setup → Salesmen.`);
  if (!s.driver_id || !s.driver_active) throw new AppError(409, `${s.name} has no active driver. Set it in Setup → Salesmen.`);
  return { salesmanId: s.id as string, routeId: s.route_id as string, vehicleId: s.vehicle_id as string, driverId: s.driver_id as string, helperId: (s.helper_id as string | null) };
}

/**
 * Called when a booking is approved. Puts it on the picklist of its salesman for the delivery date,
 * creating that picklist (a trip behind the scenes) if it is the first booking for that day.
 * Nothing is invoiced and no stock moves here.
 */
export async function attachToPicklist(c: PoolClient, soId: string, userId: string) {
  const { rows: [so] } = await c.query(
    `select o.id, o.so_no, o.customer_id, o.requested_date, o.salesman_id, o.route_id, o.vehicle_id, o.driver_id, o.helper_id
       from sales_orders o where o.id = $1`, [soId]);
  if (!so?.salesman_id) return null;               // older bookings without a salesman keep the old trip flow
  const date: string = so.requested_date ? String(so.requested_date).slice(0, 10) : await phToday(c);
  if (!so.requested_date) await c.query("update sales_orders set requested_date = $2 where id = $1", [soId, date]);

  const { rows: [existing] } = await c.query(
    `select id from trips where salesman_id = $1 and trip_date = $2 and status in ('SCHEDULED','DISPATCHED')
      order by created_at limit 1 for update`, [so.salesman_id, date]);
  let tripId: string = existing?.id;
  if (!tripId) {
    const { rows: [r] } = await c.query("select warehouse_id from routes where id = $1", [so.route_id]);
    const { rows: [people] } = await c.query(
      `select (select name from drivers where id = $1) as driver, (select name from salesmen where id = $2) as salesman`, [so.driver_id, so.salesman_id]);
    const { rows: [t] } = await c.query(
      `insert into trips (route_id, trip_date, warehouse_id, vehicle_id, driver_name, salesman_name, salesman_id, driver_id, helper_id, status, released_at, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'SCHEDULED', now(), $10) returning id`,
      [so.route_id, date, r.warehouse_id, so.vehicle_id, people.driver, people.salesman, so.salesman_id, so.driver_id, so.helper_id, userId]);
    tripId = t.id;
  }
  const { rows: [stop] } = await c.query(
    `select coalesce((select seq from route_stops where route_id = $2 and customer_id = $3),
                     (select coalesce(max(stop_no), 0) + 1 from trip_orders where trip_id = $1)) as seq`, [tripId, so.route_id, so.customer_id]);
  await c.query("insert into trip_orders (trip_id, so_id, stop_no) values ($1,$2,$3)", [tripId, soId, stop.seq]);
  return tripId;
}

/** Picklists for one date: crew, the bookings to deliver and the consolidated items the warehouse must pick. */
export async function picklistsFor(db: Db, date: string, salesmanId: string | null) {
  const { rows: trips } = await db.query(
    `select t.id, t.trip_no, t.status, to_char(t.trip_date,'YYYY-MM-DD') as trip_date, t.salesman_id, t.warehouse_id,
            s.name as salesman_name, s.code as salesman_code, dr.name as driver_name, he.name as helper_name,
            ro.code as route_code, ro.name as route_name, w.name as warehouse_name,
            v.name as truck_name, v.model as truck_model, v.plate_no as truck_plate
       from trips t join salesmen s on s.id = t.salesman_id join routes ro on ro.id = t.route_id join locations w on w.id = t.warehouse_id
       left join drivers dr on dr.id = t.driver_id left join helpers he on he.id = t.helper_id left join locations v on v.id = t.vehicle_id
      where t.trip_date = $1 and t.status <> 'CANCELLED' and ($2::uuid is null or t.salesman_id = $2)
      order by s.name, t.created_at`, [date, salesmanId]);
  if (!trips.length) return [];
  const ids = trips.map((t) => t.id);
  const { rows: stops } = await db.query(
    `select x.trip_id, x.stop_no, o.id as so_id, o.so_no, c.name as customer_name, c.area, c.address, c.phone,
            coalesce((select sum(l.qty * l.unit_price) from sales_order_lines l where l.so_id = o.id),0)::float8 as total,
            coalesce((select sum(l.qty_pcs) from sales_order_lines l where l.so_id = o.id),0)::int as total_pcs,
            d.id as delivery_id, d.delivery_no, d.status as delivery_status, d.received_by_name,
            i.id as invoice_id, i.invoice_no
       from trip_orders x join sales_orders o on o.id = x.so_id join customers c on c.id = o.customer_id
       left join trip_deliveries d on d.so_id = o.id left join invoices i on i.delivery_id = d.id
      where x.trip_id = any($1::uuid[]) and x.is_active order by x.stop_no, o.so_no`, [ids]);
  const { rows: lines } = await db.query(
    `select x.trip_id, l.so_id, l.id as line_id, p.id as product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, l.unit, l.qty, l.qty_pcs,
            l.unit_price::float8 as unit_price
       from trip_orders x join sales_order_lines l on l.so_id = x.so_id join products p on p.id = l.product_id
      where x.trip_id = any($1::uuid[]) and x.is_active order by p.name`, [ids]);
  const { rows: pick } = await db.query(
    `select x.trip_id, p.id as product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, sum(l.qty_pcs)::int as required_pcs,
            coalesce((select sum(l2.qty_pcs) from sales_order_lines l2 join trip_orders x2 on x2.so_id = l2.so_id and x2.is_active
                        join trip_deliveries d2 on d2.so_id = l2.so_id where x2.trip_id = x.trip_id and l2.product_id = p.id),0)::int as delivered_ordered_pcs,
            coalesce((select sum(b.qty_pcs) from stock_balances b join trips t on t.id = x.trip_id where b.product_id = p.id and b.location_id = t.warehouse_id),0)::int as on_hand_pcs
       from trip_orders x join sales_order_lines l on l.so_id = x.so_id join products p on p.id = l.product_id
      where x.trip_id = any($1::uuid[]) and x.is_active group by x.trip_id, p.id order by p.name`, [ids]);
  return trips.map((t) => ({
    ...t,
    bookings: stops.filter((s) => s.trip_id === t.id).map((s) => ({ ...s, lines: lines.filter((l) => l.so_id === s.so_id) })),
    items: pick.filter((p) => p.trip_id === t.id).map((p) => {
      const left = p.required_pcs - p.delivered_ordered_pcs;     // still to hand over
      return { ...p, remaining_pcs: left, short_pcs: Math.max(left - p.on_hand_pcs, 0) };
    }),
  }));
}

/**
 * "DR": the driver hands over a booking. In one transaction this takes the goods from the warehouse onto the truck,
 * records the delivery, issues the invoice and posts it to the books. Quantities default to what was ordered.
 */
export async function deliverFromPicklist(
  c: PoolClient, soId: string, userId: string, userName: string | null,
  input: { receivedBy: string | null; podRef: string | null; notes: string | null; lines?: DeliveryInput["lines"] },
) {
  const { rows: [x] } = await c.query(
    `select x.trip_id, t.status, t.warehouse_id, t.vehicle_id, t.trip_no
       from trip_orders x join trips t on t.id = x.trip_id where x.so_id = $1 and x.is_active for update of t`, [soId]);
  if (!x) throw new AppError(404, "This booking is not on a picklist. Approve it first.");
  if (!["SCHEDULED", "DISPATCHED"].includes(x.status)) throw new AppError(409, `The picklist ${x.trip_no} is already closed`);
  if (!x.vehicle_id) throw new AppError(409, "The salesman has no truck");
  const { rows: [dup] } = await c.query("select delivery_no from trip_deliveries where so_id = $1", [soId]);
  if (dup) throw new AppError(409, `This booking was already delivered on ${dup.delivery_no}`);

  const { rows: soLines } = await c.query(
    `select l.id, l.product_id, l.unit, l.qty, l.qty_pcs, p.pcs_per_pack, p.packs_per_box, p.sku
       from sales_order_lines l join products p on p.id = l.product_id where l.so_id = $1`, [soId]);
  const lines: DeliveryInput["lines"] = input.lines?.length ? input.lines : soLines.map((l) => ({ lineId: l.id, unit: l.unit as Unit, qty: l.qty, reason: null }));

  // Load onto the truck exactly what will be handed over. A shortage in the warehouse stops everything and rolls back.
  const need = new Map<string, number>();
  for (const l of lines) {
    const sl = soLines.find((s) => s.id === l.lineId);
    if (!sl) throw new AppError(400, "A line does not belong to this booking");
    need.set(sl.product_id, (need.get(sl.product_id) ?? 0) + l.qty * pcsPerUnit(sl, l.unit));
  }
  const toLoad = [...need.entries()].filter(([, pcs]) => pcs > 0);
  if (toLoad.length) {
    const { rows: [{ n }] } = await c.query("select nextval('load_number_seq')::int as n");
    const loadNo = `LD-${String(n).padStart(4, "0")}`;
    const { rows: [load] } = await c.query(
      "insert into trip_loads (load_no, trip_id, loaded_by, notes) values ($1,$2,$3,$4) returning id", [loadNo, x.trip_id, userId, "Auto-loaded at DR"]);
    for (const [productId, pcs] of toLoad) {
      const sku = soLines.find((s) => s.product_id === productId)!.sku;
      const { rows: [bal] } = await c.query(
        "select qty_pcs from stock_balances where product_id = $1 and location_id = $2 for update", [productId, x.warehouse_id]);
      if ((bal?.qty_pcs ?? 0) < pcs) throw new AppError(409, `${sku}: only ${bal?.qty_pcs ?? 0} PCS in the warehouse, ${pcs} needed`);
      await c.query(
        `insert into trip_load_lines (load_id, product_id, entered_unit, entered_qty, pcs_per_unit, qty_pcs) values ($1,$2,'PCS',$3,1,$3)`, [load.id, productId, pcs]);
      await transferStock(c, { productId, fromLocationId: x.warehouse_id, toLocationId: x.vehicle_id, unit: "PCS", qty: pcs, userId, referenceNo: x.trip_no, reason: `Loaded ${loadNo} for DR` });
    }
  }
  if (x.status === "SCHEDULED") await c.query("update trips set status = 'DISPATCHED', updated_at = now() where id = $1", [x.trip_id]);

  const out = await confirmDelivery(c, x.trip_id, soId, userId, { receivedBy: input.receivedBy, podRef: input.podRef, notes: input.notes, lines }, userName);
  await audit(c, { user: { id: userId, name: userName ?? "" }, action: "picklist.dr", entityType: "delivery", entityId: out.id,
    summary: `DR ${out.delivery_no} from picklist ${x.trip_no}`, data: { soId, invoice: out.invoice?.invoice_no ?? null } });
  return out;
}
