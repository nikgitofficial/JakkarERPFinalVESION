import { beforeAll, describe, expect, it } from "vitest";
import { api, as, makeUser, pool, TestUser } from "../helpers/app";
import { approvedOrder, deliver, dispatchedTrip, makeWorld, quarantineId, stockAt, World } from "../helpers/world";

describe("returns", () => {
  let w: World;
  let tripId: string;
  let soId: string;
  let warehouseUser: TestUser;
  let sales: TestUser;

  beforeAll(async () => {
    w = await makeWorld(20);
    warehouseUser = await makeUser("warehouse");
    sales = await makeUser("sales");
    soId = await approvedOrder(w, 5);                     // 600 PCS
    tripId = await dispatchedTrip(w, [soId], 5);          // 600 PCS loaded (a load can never exceed the bookings)
    const d = await deliver(w, tripId, soId, 500, "Customer refused 100 PCS");
    expect(d.status).toBe(201);
  });

  it("a truck return moves good stock to the warehouse and damaged stock to quarantine", async () => {
    const before = await stockAt(w.productId, w.warehouseId);
    const q0 = await stockAt(w.productId, await quarantineId());
    const res = await api().post("/api/returns/truck").set(as(warehouseUser)).send({
      tripId, reason: "Unsold at end of route",
      lines: [
        { productId: w.productId, disposition: "GOOD", unit: "PCS", qty: 60 },
        { productId: w.productId, disposition: "DAMAGED", unit: "PCS", qty: 20 },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.return_no).toMatch(/^RT-\d{4}$/);
    expect(await stockAt(w.productId, w.warehouseId)).toBe(before + 60);
    expect(await stockAt(w.productId, await quarantineId())).toBe(q0 + 20);
    // 600 loaded - 500 delivered - 80 returned = 20 left on the truck
    expect(await stockAt(w.productId, w.vehicleId)).toBe(20);

    const detail = await api().get(`/api/returns/${res.body.id}`).set(as(warehouseUser));
    expect(detail.status).toBe(200);
    expect(detail.body.lines).toHaveLength(2);
  });

  it("refuses to return more than is still on the truck", async () => {
    const res = await api().post("/api/returns/truck").set(as(warehouseUser)).send({
      tripId, reason: "Too many", lines: [{ productId: w.productId, disposition: "GOOD", unit: "PCS", qty: 21 }],
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/still on the truck/);
  });

  it("adds up several lines for the same product before checking", async () => {
    const res = await api().post("/api/returns/truck").set(as(warehouseUser)).send({
      tripId, reason: "Split", lines: [
        { productId: w.productId, disposition: "GOOD", unit: "PCS", qty: 10 },
        { productId: w.productId, disposition: "DAMAGED", unit: "PCS", qty: 11 },
      ],
    });
    expect(res.status).toBe(409);
  });

  it("requires a reason and a positive whole quantity", async () => {
    const noReason = await api().post("/api/returns/truck").set(as(warehouseUser)).send({
      tripId, reason: "", lines: [{ productId: w.productId, disposition: "GOOD", unit: "PCS", qty: 1 }] });
    expect(noReason.status).toBe(400);
    const zero = await api().post("/api/returns/truck").set(as(warehouseUser)).send({
      tripId, reason: "Because", lines: [{ productId: w.productId, disposition: "GOOD", unit: "PCS", qty: 0 }] });
    expect(zero.status).toBe(400);
  });

  it("rejects a malformed trip id with 400, not 500", async () => {
    const res = await api().get("/api/returns/trip-stock/not-a-uuid").set(as(warehouseUser));
    expect(res.status).toBe(400);
  });

  it("only warehouse and logistics may record returns", async () => {
    const res = await api().post("/api/returns/truck").set(as(sales)).send({
      tripId, reason: "Nope", lines: [{ productId: w.productId, disposition: "GOOD", unit: "PCS", qty: 1 }] });
    expect(res.status).toBe(403);
  });

  it("writes damaged stock off from quarantine and keeps a ledger row", async () => {
    const q = await quarantineId();
    const before = await stockAt(w.productId, q);
    const res = await api().post("/api/returns/write-off").set(as(warehouseUser)).send({
      reason: "Destroyed after inspection", lines: [{ productId: w.productId, unit: "PCS", qty: 20 }] });
    expect(res.status).toBe(201);
    expect(await stockAt(w.productId, q)).toBe(before - 20);
    const { rows } = await pool.query("select movement_type, direction, qty_pcs from stock_movements where reference_no = $1", [res.body.return_no]);
    expect(rows).toEqual([{ movement_type: "WRITE_OFF", direction: "OUT", qty_pcs: 20 }]);
  });

  it("cannot write off more than quarantine holds", async () => {
    const res = await api().post("/api/returns/write-off").set(as(warehouseUser)).send({
      reason: "Too much", lines: [{ productId: w.productId, unit: "BOX", qty: 9999 }] });
    expect(res.status).toBe(409);
  });

  it("customer returns are capped by what the invoice delivered, across several returns", async () => {
    const { rows: [inv] } = await pool.query("select id from invoices where trip_id = $1", [tripId]);
    const { rows: [line] } = await pool.query("select id from invoice_lines where invoice_id = $1", [inv.id]);
    const wh0 = await stockAt(w.productId, w.warehouseId);

    const ok = await api().post("/api/returns/customer").set(as(warehouseUser)).send({
      invoiceId: inv.id, reason: "Wrong item", lines: [{ invoiceLineId: line.id, disposition: "GOOD", unit: "PCS", qty: 400 }] });
    expect(ok.status).toBe(201);
    expect(await stockAt(w.productId, w.warehouseId)).toBe(wh0 + 400);

    const tooMany = await api().post("/api/returns/customer").set(as(warehouseUser)).send({
      invoiceId: inv.id, reason: "More", lines: [{ invoiceLineId: line.id, disposition: "GOOD", unit: "PCS", qty: 101 }] });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error).toMatch(/only 100 PCS/);
  });

  it("returns are append-only at the database level", async () => {
    await expect(pool.query("delete from returns")).rejects.toThrow(/append-only/);
    await expect(pool.query("update return_lines set qty_pcs = 1")).rejects.toThrow(/append-only/);
  });

  it("returns cannot be recorded once the trip is not on the road", async () => {
    const w2 = await makeWorld(5);
    const so = await approvedOrder(w2, 1);
    const draftTrip = await api().post("/api/logistics/trips").set(as(w2.admin))
      .send({ routeId: w2.routeId, tripDate: "2031-01-01", vehicleId: w2.vehicleId, driverName: "D", orderIds: [so] });
    const res = await api().post("/api/returns/truck").set(as(warehouseUser)).send({
      tripId: draftTrip.body.id, reason: "Early", lines: [{ productId: w2.productId, disposition: "GOOD", unit: "PCS", qty: 1 }] });
    expect(res.status).toBe(409);
  });
});
