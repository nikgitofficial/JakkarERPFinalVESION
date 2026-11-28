import { Router } from "express";
import { PoolClient } from "pg";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { deliverFromPicklist, picklistsFor } from "../services/picklist";

export const logisticsRouter = Router();
logisticsRouter.use(requireAuth, requireRole("logistics", "sales", "management", "warehouse", "finance"));

const uuid = z.string().uuid();
const planner = requireRole("logistics"); // builds routes and trips (admin always passes)
const opt = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);
const optId = z.string().uuid().nullish().or(z.literal("")).transform((v) => v || null);
const unique = (a: string[]) => new Set(a).size === a.length;

// ---- Routes ---------------------------------------------------------------------

const routeBody = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, - _ only").transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(80),
  area: opt(60),
  warehouseId: uuid,
  vehicleId: optId,
  driverName: opt(80),
  salesmanName: opt(80),
});

async function checkPlaces(warehouseId: string, vehicleId: string | null) {
  const [w] = await query("select type, is_active from locations where id = $1", [warehouseId]);
  if (!w || !w.is_active || w.type !== "WAREHOUSE") throw new AppError(400, "Choose an active warehouse");
  if (vehicleId) {
    const [v] = await query("select type, is_active from locations where id = $1", [vehicleId]);
    if (!v || !v.is_active || v.type !== "VEHICLE") throw new AppError(400, "Choose an active vehicle");
  }
}

logisticsRouter.get("/routes", wrap(async (_req, res) => {
  const items = await query(
    `select r.id, r.code, r.name, r.area, r.warehouse_id, r.vehicle_id, r.driver_name, r.salesman_name, r.is_active,
            w.name as warehouse_name, v.name as vehicle_name,
            (select count(*) from route_stops s where s.route_id = r.id)::int as stop_count
       from routes r join locations w on w.id = r.warehouse_id left join locations v on v.id = r.vehicle_id
      order by r.is_active desc, r.code`);
  res.json({ items });
}));

logisticsRouter.post("/routes", planner, wrap(async (req, res) => {
  const b = routeBody.parse(req.body);
  await checkPlaces(b.warehouseId, b.vehicleId);
  const [r] = await query(
    `insert into routes (code, name, area, warehouse_id, vehicle_id, driver_name, salesman_name) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [b.code, b.name, b.area, b.warehouseId, b.vehicleId, b.driverName, b.salesmanName]);
  res.status(201).json(r);
}));

// Merge onto the stored row so optional fields (vehicle, crew) can be cleared.
logisticsRouter.patch("/routes/:id", planner, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = routeBody.partial().extend({ is_active: z.boolean().optional() }).parse(req.body);
  const [cur] = await query("select * from routes where id = $1", [id]);
  if (!cur) throw new AppError(404, "Route not found");
  const pick = <T,>(next: T | undefined, old: T) => (next !== undefined ? next : old);
  const m = {
    code: pick(b.code, cur.code), name: pick(b.name, cur.name), area: pick(b.area, cur.area),
    warehouse_id: pick(b.warehouseId, cur.warehouse_id), vehicle_id: pick(b.vehicleId, cur.vehicle_id),
    driver_name: pick(b.driverName, cur.driver_name), salesman_name: pick(b.salesmanName, cur.salesman_name),
    is_active: pick(b.is_active, cur.is_active),
  };
  await checkPlaces(m.warehouse_id, m.vehicle_id);
  await query(
    `update routes set code=$2, name=$3, area=$4, warehouse_id=$5, vehicle_id=$6, driver_name=$7, salesman_name=$8,
       is_active=$9, updated_at=now() where id=$1`,
    [id, m.code, m.name, m.area, m.warehouse_id, m.vehicle_id, m.driver_name, m.salesman_name, m.is_active]);
  res.json({ id });
}));

logisticsRouter.get("/routes/:id", wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const [route] = await query(
    `select r.*, w.name as warehouse_name, v.name as vehicle_name
       from routes r join locations w on w.id = r.warehouse_id left join locations v on v.id = r.vehicle_id where r.id = $1`, [id]);
  if (!route) throw new AppError(404, "Route not found");
  const stops = await query(
    `select s.seq, c.id as customer_id, c.code, c.name, c.area, c.address, c.is_active
       from route_stops s join customers c on c.id = s.customer_id where s.route_id = $1 order by s.seq`, [id]);
  // Customers not on any route yet. Same-area customers come first.
  const available = await query(
    `select c.id as customer_id, c.code, c.name, c.area, c.address, true as is_active
       from customers c where c.is_active and not exists (select 1 from route_stops s where s.customer_id = c.id)
      order by (lower(coalesce(c.area,'')) = lower(coalesce($1::text,'')) and $1::text is not null) desc, c.name`, [route.area]);
  res.json({ route, stops, available });
}));

// Replaces the whole ordered stop list in one go. The array order is the stop sequence.
logisticsRouter.put("/routes/:id/stops", planner, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({ customerIds: z.array(uuid).max(500) })
    .refine((x) => unique(x.customerIds), { message: "A customer can only appear once", path: ["customerIds"] }).parse(req.body);
  await withTx(async (c) => {
    const { rows: [r] } = await c.query("select id from routes where id = $1 for update", [id]);
    if (!r) throw new AppError(404, "Route not found");
    if (b.customerIds.length) {
      const { rows: cust } = await c.query("select id, name, is_active from customers where id = any($1::uuid[])", [b.customerIds]);
      if (cust.length !== b.customerIds.length) throw new AppError(404, "A customer no longer exists");
      const inactive = cust.find((x) => !x.is_active);
      if (inactive) throw new AppError(409, `${inactive.name} is inactive. Remove it from the route.`);
      const { rows: taken } = await c.query(
        `select c.name, rt.code from route_stops s join customers c on c.id = s.customer_id join routes rt on rt.id = s.route_id
          where s.customer_id = any($1::uuid[]) and s.route_id <> $2 limit 1`, [b.customerIds, id]);
      if (taken.length) throw new AppError(409, `${taken[0].name} is already on route ${taken[0].code}`);
    }
    await c.query("delete from route_stops where route_id = $1", [id]);
    for (let i = 0; i < b.customerIds.length; i++) {
      await c.query("insert into route_stops (route_id, customer_id, seq) values ($1,$2,$3)", [id, b.customerIds[i], i + 1]);
    }
    await c.query("update routes set updated_at = now() where id = $1", [id]);
  });
  res.json({ ok: true });
}));

// ---- Ready to schedule ----------------------------------------------------------

// Approved bookings that are not on an active trip, with the route their customer belongs to.
logisticsRouter.get("/plan", wrap(async (_req, res) => {
  const items = await query(
    `select o.id as so_id, o.so_no, o.requested_date, c.id as customer_id, c.name as customer_name, c.area,
            s.route_id, r.code as route_code, r.name as route_name, s.seq as stop_seq,
            coalesce(sum(l.qty * l.unit_price),0)::float8 as total, coalesce(sum(l.qty_pcs),0)::int as total_pcs
       from sales_orders o
       join customers c on c.id = o.customer_id
       left join (route_stops s join routes r on r.id = s.route_id and r.is_active) on s.customer_id = c.id
       left join sales_order_lines l on l.so_id = o.id
      where o.status = 'APPROVED'
        and not exists (select 1 from trip_orders x where x.so_id = o.id and x.is_active)
      group by o.id, c.id, s.route_id, r.code, r.name, s.seq
      order by r.code nulls last, s.seq nulls last, o.requested_date nulls last, o.so_no`);
  res.json({ items });
}));

// ---- Trips ----------------------------------------------------------------------

const tripSchema = z.object({
  routeId: uuid,
  tripDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a delivery date"),
  vehicleId: optId,
  driverName: opt(80),
  salesmanName: opt(80),
  notes: opt(300),
  orderIds: z.array(uuid).min(1, "Choose at least one booking").max(200),
}).refine((b) => unique(b.orderIds), { message: "A booking can only be added once", path: ["orderIds"] });

async function assertVehicleFree(c: PoolClient, vehicleId: string | null, date: string, tripId: string | null) {
  if (!vehicleId) return;
  const { rows: [v] } = await c.query("select name, type, is_active from locations where id = $1", [vehicleId]);
  if (!v || !v.is_active || v.type !== "VEHICLE") throw new AppError(400, "Choose an active vehicle");
  const { rows: [clash] } = await c.query(
    `select trip_no from trips where vehicle_id = $1 and trip_date = $2 and status <> 'CANCELLED'
       and ($3::uuid is null or id <> $3) limit 1`, [vehicleId, date, tripId]);
  if (clash) throw new AppError(409, `${v.name} is already on ${clash.trip_no} that day`);
}

// Every booking must be approved, belong to this route's customers and not be on another active trip.
async function checkOrders(c: PoolClient, tripId: string | null, routeId: string, orderIds: string[]) {
  const { rows } = await c.query(
    `select o.id, o.so_no, o.status, s.route_id, s.seq from sales_orders o
       left join route_stops s on s.customer_id = o.customer_id where o.id = any($1::uuid[])`, [orderIds]);
  if (rows.length !== orderIds.length) throw new AppError(404, "A booking no longer exists");
  for (const r of rows) {
    if (r.status !== "APPROVED") throw new AppError(409, `${r.so_no} is not approved`);
    if (r.route_id !== routeId) throw new AppError(409, `${r.so_no}: the customer is not on this route`);
  }
  const { rows: busy } = await c.query(
    `select o.so_no from trip_orders x join sales_orders o on o.id = x.so_id
      where x.so_id = any($1::uuid[]) and x.is_active and ($2::uuid is null or x.trip_id <> $2) limit 1`, [orderIds, tripId]);
  if (busy.length) throw new AppError(409, `${busy[0].so_no} is already on another trip`);
  return rows as { id: string; seq: number }[];
}

async function routeWarehouse(c: PoolClient, routeId: string): Promise<string> {
  const { rows: [r] } = await c.query("select warehouse_id, is_active from routes where id = $1", [routeId]);
  if (!r) throw new AppError(404, "Route not found");
  if (!r.is_active) throw new AppError(409, "That route is inactive");
  return r.warehouse_id;
}

async function saveOrders(c: PoolClient, tripId: string, rows: { id: string; seq: number }[]) {
  for (const r of rows) {
    await c.query("insert into trip_orders (trip_id, so_id, stop_no) values ($1,$2,$3)", [tripId, r.id, r.seq]);
  }
}

logisticsRouter.get("/trips", wrap(async (req, res) => {
  const q = z.object({
    status: z.enum(["DRAFT", "SCHEDULED", "LOADING", "DISPATCHED", "COMPLETED", "CANCELLED"]).optional(),
    search: z.string().trim().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }).parse(req.query);
  const params = [q.status ?? null, q.search ? `%${q.search}%` : null];
  const where = "($1::text is null or t.status = $1) and ($2::text is null or t.trip_no ilike $2 or r.code ilike $2 or t.driver_name ilike $2)";
  const items = await query(
    `select t.id, t.trip_no, t.trip_date, t.status, t.driver_name, r.code as route_code, r.name as route_name, v.name as vehicle_name,
            (select count(*) from trip_orders x where x.trip_id = t.id)::int as order_count,
            coalesce((select sum(l.qty_pcs) from trip_orders x join sales_order_lines l on l.so_id = x.so_id where x.trip_id = t.id),0)::int as load_pcs
       from trips t join routes r on r.id = t.route_id left join locations v on v.id = t.vehicle_id
      where ${where} order by t.trip_date desc, t.created_at desc limit $3 offset $4`, [...params, q.limit, q.offset]);
  const [{ total }] = await query(`select count(*)::int as total from trips t join routes r on r.id = t.route_id where ${where}`, params);
  res.json({ items, total });
}));

logisticsRouter.get("/trips/:id", wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const [trip] = await query(
    `select t.*, r.code as route_code, r.name as route_name, w.name as warehouse_name, v.name as vehicle_name, u.name as created_by_name
       from trips t join routes r on r.id = t.route_id join locations w on w.id = t.warehouse_id
       left join locations v on v.id = t.vehicle_id join users u on u.id = t.created_by where t.id = $1`, [id]);
  if (!trip) throw new AppError(404, "Trip not found");
  const orders = await query(
    `select x.id, x.stop_no, o.id as so_id, o.so_no, o.requested_date, c.id as customer_id, c.name as customer_name, c.area, c.address,
            coalesce(sum(l.qty * l.unit_price),0)::float8 as total, coalesce(sum(l.qty_pcs),0)::int as total_pcs
       from trip_orders x join sales_orders o on o.id = x.so_id join customers c on c.id = o.customer_id
       left join sales_order_lines l on l.so_id = o.id
      where x.trip_id = $1 group by x.id, o.id, c.id order by x.stop_no, o.so_no`, [id]);
  // The loading list: what the warehouse must pick, against what it has at the trip's warehouse.
  const rows = await query(
    `select p.id as product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, sum(l.qty_pcs)::int as required_pcs,
            coalesce((select sum(b.qty_pcs) from stock_balances b where b.product_id = p.id and b.location_id = $2),0)::int as on_hand_pcs
       from trip_orders x join sales_order_lines l on l.so_id = x.so_id join products p on p.id = l.product_id
      where x.trip_id = $1 group by p.id order by p.name`, [id, trip.warehouse_id]);
  const load = rows.map((r) => ({ ...r, short_pcs: Math.max(r.required_pcs - r.on_hand_pcs, 0) }));
  res.json({ trip, orders, load });
}));

logisticsRouter.post("/trips", planner, wrap(async (req, res) => {
  const b = tripSchema.parse(req.body);
  const id = await withTx(async (c) => {
    const warehouseId = await routeWarehouse(c, b.routeId);
    await assertVehicleFree(c, b.vehicleId, b.tripDate, null);
    const rows = await checkOrders(c, null, b.routeId, b.orderIds);
    const { rows: [t] } = await c.query(
      `insert into trips (route_id, trip_date, warehouse_id, vehicle_id, driver_name, salesman_name, notes, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [b.routeId, b.tripDate, warehouseId, b.vehicleId, b.driverName, b.salesmanName, b.notes, req.user!.id]);
    await saveOrders(c, t.id, rows);
    return t.id as string;
  });
  res.status(201).json({ id });
}));

// Drafts only: once the loading list is with the warehouse, changes need a new trip.
logisticsRouter.put("/trips/:id", planner, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = tripSchema.parse(req.body);
  await withTx(async (c) => {
    const { rows: [t] } = await c.query("select status from trips where id = $1 for update", [id]);
    if (!t) throw new AppError(404, "Trip not found");
    if (t.status !== "DRAFT") throw new AppError(409, "Only draft trips can be edited");
    const warehouseId = await routeWarehouse(c, b.routeId);
    await assertVehicleFree(c, b.vehicleId, b.tripDate, id);
    await c.query("delete from trip_orders where trip_id = $1", [id]);
    const rows = await checkOrders(c, id, b.routeId, b.orderIds);
    await saveOrders(c, id, rows);
    await c.query(
      `update trips set route_id=$2, trip_date=$3, warehouse_id=$4, vehicle_id=$5, driver_name=$6, salesman_name=$7,
         notes=$8, updated_at=now() where id=$1`,
      [id, b.routeId, b.tripDate, warehouseId, b.vehicleId, b.driverName, b.salesmanName, b.notes]);
  });
  res.json({ id });
}));

// Trip preparation: needs a vehicle, a driver and at least one booking. The loading list is then final.
logisticsRouter.post("/trips/:id/release", planner, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  await withTx(async (c) => {
    const { rows: [t] } = await c.query("select id, status, vehicle_id, driver_name from trips where id = $1 for update", [id]);
    if (!t) throw new AppError(404, "Trip not found");
    if (t.status !== "DRAFT") throw new AppError(409, "Only draft trips can be prepared");
    if (!t.vehicle_id) throw new AppError(409, "Assign a vehicle first");
    if (!t.driver_name) throw new AppError(409, "Assign a driver first");
    const { rows: [n] } = await c.query("select count(*)::int as n from trip_orders where trip_id = $1 and is_active", [id]);
    if (!n.n) throw new AppError(409, "Add at least one booking first");
    const { rows: [clash] } = await c.query(
      `select x.trip_no from trips x join trips t on t.id = $1
        where x.vehicle_id = t.vehicle_id and x.trip_date = t.trip_date and x.status <> 'CANCELLED' and x.id <> t.id limit 1`, [id]);
    if (clash) throw new AppError(409, `That vehicle is already on ${clash.trip_no} that day`);
    await c.query("update trips set status='SCHEDULED', released_at=now(), updated_at=now() where id = $1", [id]);
  });
  res.json({ ok: true });
}));

// Cancelling frees the bookings so they appear under "Ready to schedule" again.
logisticsRouter.post("/trips/:id/cancel", planner, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  await withTx(async (c) => {
    const { rows: [t] } = await c.query(
      `update trips set status='CANCELLED', cancelled_at=now(), updated_at=now()
        where id = $1 and status in ('DRAFT','SCHEDULED') returning id`, [id]);
    if (!t) throw new AppError(409, "Only draft or scheduled trips can be cancelled");
    await c.query("update trip_orders set is_active = false where trip_id = $1", [id]);
  });
  res.json({ ok: true });
}));


// ---- Picklist and DR ------------------------------------------------------------
// Approved bookings are grouped by salesman and delivery date. Nothing is invoiced here.

logisticsRouter.get("/picklist", wrap(async (req, res) => {
  const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), salesmanId: uuid.optional() }).parse(req.query);
  const date = q.date ?? (await query("select (now() at time zone 'Asia/Manila')::date::text as d"))[0].d;
  res.json({ date, picklists: await picklistsFor({ query: async (t, p) => ({ rows: await query(t, p) }) }, date, q.salesmanId ?? null) });
}));

const drBody = z.object({
  receivedBy: opt(80), podRef: opt(60), notes: opt(300),
  lines: z.array(z.object({ lineId: uuid, unit: z.enum(["BOX", "PACK", "PCS"]), qty: z.coerce.number().int().min(0), reason: opt(200) })).optional(),
});

// "DR": hands the booking over. Loads the truck, records the delivery, issues the invoice and posts it to the journal.
logisticsRouter.post("/picklist/orders/:soId/dr", requireRole("logistics"), wrap(async (req, res) => {
  const soId = uuid.parse(req.params.soId);
  const b = drBody.parse(req.body ?? {});
  const out = await withTx((c) => deliverFromPicklist(c, soId, req.user!.id, req.user!.name, b as any));
  res.status(201).json(out);
}));
