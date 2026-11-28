import { api, as, makeUser, pool, TestUser, uniq } from "./app";

export interface World {
  admin: TestUser;
  warehouseId: string;
  vehicleId: string;
  priceLevelId: string;
  routeId: string;
  customerId: string;
  /** product with 1 PACK = 10 PCS and 1 BOX = 12 PACKS = 120 PCS, priced 600 per BOX (5.00 per PCS) */
  productId: string;
  sku: string;
}

const must = (res: { status: number; body: any }, want: number | number[], what: string) => {
  const ok = Array.isArray(want) ? want.includes(res.status) : res.status === want;
  if (!ok) throw new Error(`${what} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

/** One isolated set of master data: its own warehouse, truck, customer, route and a product with stock. */
export async function makeWorld(stockBoxes = 20): Promise<World> {
  const admin = await makeUser("admin");
  const h = as(admin);

  const wh = must(await api().post("/api/locations").set(h).send({ code: uniq("W"), name: "Test warehouse", type: "WAREHOUSE" }), 201, "warehouse");
  const veh = must(await api().post("/api/locations").set(h).send({ code: uniq("V"), name: "Test truck", type: "VEHICLE" }), 201, "vehicle");
  const level = must(await api().post("/api/sales/price-levels").set(h).send({ code: uniq("L"), name: "Test level" }), 201, "price level");

  const sku = uniq("P");
  const prod = must(await api().post("/api/products").set(h).send({ sku, name: `Product ${sku}`, pcs_per_pack: 10, packs_per_box: 12, cost_price: 360 }), 201, "product");
  must(await api().put("/api/sales/prices").set(h).send({ priceLevelId: level.id, prices: [{ productId: prod.id, boxPrice: 600 }] }), 200, "price");
  must(await api().post("/api/inventory/receive").set(h).send({ productId: prod.id, locationId: wh.id, unit: "BOX", qty: stockBoxes }), 201, "stock");

  const cust = must(await api().post("/api/customers").set(h).send({ code: uniq("C"), name: `Customer ${sku}`, price_level_id: level.id, payment_terms: "15 days" }), 201, "customer");
  const route = must(await api().post("/api/logistics/routes").set(h).send({ code: uniq("R"), name: "Test route", warehouseId: wh.id, vehicleId: veh.id, driverName: "Driver" }), 201, "route");
  must(await api().put(`/api/logistics/routes/${route.id}/stops`).set(h).send({ customerIds: [cust.id] }), 200, "stops");

  return { admin, warehouseId: wh.id, vehicleId: veh.id, priceLevelId: level.id, routeId: route.id, customerId: cust.id, productId: prod.id, sku };
}

/** Books and approves an order for `boxes` BOX of the world's product. */
export async function approvedOrder(w: World, boxes: number, customerId = w.customerId): Promise<string> {
  const h = as(w.admin);
  const so = must(await api().post("/api/sales/orders").set(h).send({ customerId, lines: [{ productId: w.productId, unit: "BOX", qty: boxes }] }), 201, "booking");
  must(await api().post(`/api/sales/orders/${so.id}/approve`).set(h), 200, "approve");
  return so.id;
}

let day = 0;
/** Plans, releases, loads and dispatches a trip carrying the given orders. Returns the trip id. */
export async function dispatchedTrip(w: World, orderIds: string[], loadBoxes: number): Promise<string> {
  const h = as(w.admin);
  // a distinct date per trip so the truck is never double-booked
  const d = new Date(Date.UTC(2030, 0, 1) + day++ * 86_400_000).toISOString().slice(0, 10);
  const trip = must(await api().post("/api/logistics/trips").set(h).send({ routeId: w.routeId, tripDate: d, vehicleId: w.vehicleId, driverName: "Driver", orderIds }), 201, "trip");
  must(await api().post(`/api/logistics/trips/${trip.id}/release`).set(h), 200, "release");
  must(await api().post(`/api/warehouse/loading/${trip.id}/start`).set(h), 200, "start loading");
  if (loadBoxes > 0) {
    must(await api().post(`/api/warehouse/loading/${trip.id}/confirm`).set(h).send({ lines: [{ productId: w.productId, unit: "BOX", qty: loadBoxes }] }), 201, "load");
  }
  must(await api().post(`/api/warehouse/loading/${trip.id}/dispatch`).set(h), 200, "dispatch");
  return trip.id;
}

/** Records a delivery of `pcs` PCS (as PCS) for the order on the trip. */
export async function deliver(w: World, tripId: string, soId: string, pcs: number, reason?: string) {
  const h = as(w.admin);
  const ord = must(await api().get(`/api/sales/orders/${soId}`).set(h), 200, "order");
  const line = ord.lines[0];
  return api().post(`/api/delivery/trips/${tripId}/orders/${soId}/confirm`).set(h)
    .send({ receivedBy: "Maria", lines: [{ lineId: line.id, unit: "PCS", qty: pcs, reason: reason ?? null }] });
}

export async function stockAt(productId: string, locationId: string): Promise<number> {
  const { rows } = await pool.query("select qty_pcs from stock_balances where product_id=$1 and location_id=$2", [productId, locationId]);
  return rows[0]?.qty_pcs ?? 0;
}
export async function quarantineId(): Promise<string> {
  const { rows } = await pool.query("select id from locations where code = 'QUAR'");
  return rows[0].id;
}
export { must };

/** Delivers the order in full on the trip and returns the invoice id. */
export async function invoicedTrip(w: World, boxes: number): Promise<{ tripId: string; soId: string; invoiceId: string }> {
  const soId = await approvedOrder(w, boxes);
  const tripId = await dispatchedTrip(w, [soId], boxes);
  const d = await deliver(w, tripId, soId, boxes * 120);
  if (d.status !== 201) throw new Error(`delivery failed: ${JSON.stringify(d.body)}`);
  const { rows: [inv] } = await pool.query("select id from invoices where trip_id = $1", [tripId]);
  return { tripId, soId, invoiceId: inv.id };
}

export async function invoiceRow(id: string) {
  const { rows: [r] } = await pool.query("select status, total::float8 as total, paid::float8 as paid, credited::float8 as credited from invoices where id = $1", [id]);
  return r as { status: string; total: number; paid: number; credited: number };
}
