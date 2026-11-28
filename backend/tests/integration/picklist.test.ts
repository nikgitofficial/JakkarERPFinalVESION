import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool, uniq } from "../helpers/app";
import { makeWorld } from "../helpers/world";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

async function crew(w: Awaited<ReturnType<typeof makeWorld>>) {
  const h = as(w.admin);
  const driver = ok(await api().post("/api/crew/drivers").set(h).send({ code: uniq("D"), name: "Juan Driver" }), 201, "driver");
  const helper = ok(await api().post("/api/crew/helpers").set(h).send({ code: uniq("H"), name: "Pedro Helper" }), 201, "helper");
  await api().patch(`/api/locations/${w.vehicleId}`).set(h).send({ model: "Isuzu Elf", plateNo: "DAV 1234" }).expect(200);
  const sm = ok(await api().post("/api/crew/salesmen").set(h).send({ code: uniq("S"), name: "Maria Salesman", routeId: w.routeId, vehicleId: w.vehicleId, driverId: driver.id, helperId: helper.id }), 201, "salesman");
  return sm.id as string;
}

describe("salesman crew, picklist and DR", () => {
  it("books with a salesman, approves onto a picklist, and invoices only at DR", async () => {
    const w = await makeWorld(20);
    const h = as(w.admin);
    const salesmanId = await crew(w);
    const date = "2031-03-05";

    const so = ok(await api().post("/api/sales/orders").set(h).send({ customerId: w.customerId, salesmanId, requestedDate: date, lines: [{ productId: w.productId, unit: "BOX", qty: 3 }] }), 201, "booking");
    const detail = ok(await api().get(`/api/sales/orders/${so.id}`).set(h), 200, "detail");
    expect(detail.order.driver_name).toBe("Juan Driver");
    expect(detail.order.truck_plate).toBe("DAV 1234");

    ok(await api().post(`/api/sales/orders/${so.id}/approve`).set(h), 200, "approve");
    const pl = ok(await api().get(`/api/logistics/picklist?date=${date}`).set(h), 200, "picklist");
    const mine = pl.picklists.find((p: any) => p.salesman_id === salesmanId);
    expect(mine.bookings).toHaveLength(1);
    expect(mine.items[0].required_pcs).toBe(360);

    const before = await pool.query("select count(*)::int as n from invoices where so_id = $1", [so.id]);
    expect(before.rows[0].n).toBe(0);

    const dr = ok(await api().post(`/api/logistics/picklist/orders/${so.id}/dr`).set(h).send({ receivedBy: "Store owner" }), 201, "dr");
    expect(dr.invoice.invoice_no).toMatch(/^INV-/);
    const je = await pool.query("select count(*)::int as n from journal_entries where source_id = $1", [dr.invoice.id]);
    expect(je.rows[0].n).toBeGreaterThan(0);
    const wh = await pool.query("select qty_pcs from stock_balances where product_id=$1 and location_id=$2", [w.productId, w.warehouseId]);
    expect(wh.rows[0].qty_pcs).toBe(20 * 120 - 360);

    await api().post(`/api/logistics/picklist/orders/${so.id}/dr`).set(h).send({ receivedBy: "x" }).expect(409);
    const hist = ok(await api().get("/api/delivery/history").set(h), 200, "history");
    expect(hist.items.some((d: any) => d.so_id === so.id)).toBe(true);
  });

  it("rolls back DR when the warehouse is short", async () => {
    const w = await makeWorld(1);
    const h = as(w.admin);
    const salesmanId = await crew(w);
    const so = ok(await api().post("/api/sales/orders").set(h).send({ customerId: w.customerId, salesmanId, requestedDate: "2031-03-06", lines: [{ productId: w.productId, unit: "BOX", qty: 5 }] }), 201, "booking");
    ok(await api().post(`/api/sales/orders/${so.id}/approve`).set(h), 200, "approve");
    await api().post(`/api/logistics/picklist/orders/${so.id}/dr`).set(h).send({ receivedBy: "x" }).expect(409);
    const inv = await pool.query("select count(*)::int as n from invoices where so_id = $1", [so.id]);
    expect(inv.rows[0].n).toBe(0);
    const wh = await pool.query("select qty_pcs from stock_balances where product_id=$1 and location_id=$2", [w.productId, w.warehouseId]);
    expect(wh.rows[0].qty_pcs).toBe(120);
  });

  it("requires a date and a complete crew; sales users cannot DR", async () => {
    const w = await makeWorld(5);
    const h = as(w.admin);
    const salesmanId = await crew(w);
    await api().post("/api/sales/orders").set(h).send({ customerId: w.customerId, salesmanId, lines: [{ productId: w.productId, unit: "BOX", qty: 1 }] }).expect(400);
    const bare = ok(await api().post("/api/crew/salesmen").set(h).send({ code: uniq("S"), name: "No Truck" }), 201, "bare");
    await api().post("/api/sales/orders").set(h).send({ customerId: w.customerId, salesmanId: bare.id, requestedDate: "2031-03-07", lines: [{ productId: w.productId, unit: "BOX", qty: 1 }] }).expect(409);
    const sales = await makeUser("sales");
    await api().post(`/api/logistics/picklist/orders/${salesmanId}/dr`).set(as(sales)).send({}).expect(403);
  });
});
