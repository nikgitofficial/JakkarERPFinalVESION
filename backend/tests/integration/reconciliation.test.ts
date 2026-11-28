import { beforeAll, describe, expect, it } from "vitest";
import { api, as, makeUser, pool, TestUser } from "../helpers/app";
import { approvedOrder, deliver, dispatchedTrip, invoicedTrip, makeWorld, World } from "../helpers/world";

describe("trip reconciliation", () => {
  let w: World;
  let finance: TestUser;
  let warehouse: TestUser;
  let logistics: TestUser;
  let tripId: string;
  let invoiceId: string;
  let paymentId: string;

  beforeAll(async () => {
    w = await makeWorld(30);
    finance = await makeUser("finance");
    warehouse = await makeUser("warehouse");
    logistics = await makeUser("logistics");

    const soId = await approvedOrder(w, 5);          // 600 PCS
    tripId = await dispatchedTrip(w, [soId], 5);
    expect((await deliver(w, tripId, soId, 500, "Customer refused 100 PCS")).status).toBe(201); // invoice 2,500.00
    invoiceId = (await pool.query("select id from invoices where trip_id = $1", [tripId])).rows[0].id;
    const pay = await api().post("/api/collections/payments").set(as(finance)).send({
      customerId: w.customerId, method: "CASH", amount: 1500, tripId, allocations: [{ invoiceId, amount: 1500 }] });
    expect(pay.status).toBe(201);
    paymentId = pay.body.id;
  });

  const sheet = () => api().get(`/api/reconciliation/trips/${tripId}`).set(as(finance));

  it("lists the trip as waiting for reconciliation", async () => {
    const res = await api().get("/api/reconciliation/trips?status=OPEN").set(as(finance));
    expect(res.status).toBe(200);
    expect(res.body.items.some((t: any) => t.id === tripId)).toBe(true);
  });

  it("shows loaded, delivered and the unaccounted difference, plus expected cash", async () => {
    const res = await sheet();
    expect(res.status).toBe(200);
    const line = res.body.lines.find((l: any) => l.product_id === w.productId);
    expect(line).toMatchObject({ loaded_pcs: 600, delivered_pcs: 500, returned_good_pcs: 0, variance_pcs: 100 });
    expect(res.body.cash).toMatchObject({ expected: 1500, remitted: null });
    expect(res.body.can_close).toBe(false);
    expect(res.body.blockers.join(" ")).toMatch(/100 PCS unaccounted/);
    expect(res.body.blockers.join(" ")).toMatch(/Record the cash/);
  });

  it("refuses to close while differences are unexplained", async () => {
    const res = await api().post(`/api/reconciliation/trips/${tripId}/close`).set(as(finance));
    expect(res.status).toBe(409);
    expect(res.body.details.blockers.length).toBeGreaterThanOrEqual(2);
  });

  it("returns reduce the difference", async () => {
    const r = await api().post("/api/returns/truck").set(as(warehouse)).send({
      tripId, reason: "Refused at the door", lines: [
        { productId: w.productId, disposition: "GOOD", unit: "PCS", qty: 70 },
        { productId: w.productId, disposition: "DAMAGED", unit: "PCS", qty: 20 }] });
    expect(r.status).toBe(201);
    const line = (await sheet()).body.lines[0];
    expect(line).toMatchObject({ returned_good_pcs: 70, returned_damaged_pcs: 20, variance_pcs: 10 });
  });

  it("an explanation is required for what is still unaccounted for", async () => {
    const short = await api().put(`/api/reconciliation/trips/${tripId}/explanations`).set(as(logistics)).send({
      notes: null, lines: [{ productId: w.productId, explanation: "ok" }] });
    expect(short.status).toBe(200);
    expect((await sheet()).body.blockers.join(" ")).toMatch(/10 PCS unaccounted/); // two characters is not an explanation
    const ok = await api().put(`/api/reconciliation/trips/${tripId}/explanations`).set(as(logistics)).send({
      notes: "Driver count signed", lines: [{ productId: w.productId, explanation: "10 PCS left on the truck for tomorrow's route" }] });
    expect(ok.status).toBe(200);
    expect((await sheet()).body.blockers.join(" ")).not.toMatch(/unaccounted/);
  });

  it("explanations can't reference products that were not on the trip", async () => {
    const other = await makeWorld(1);
    const res = await api().put(`/api/reconciliation/trips/${tripId}/explanations`).set(as(logistics)).send({
      notes: null, lines: [{ productId: other.productId, explanation: "not here at all" }] });
    expect(res.status).toBe(400);
  });

  it("only finance records the cash handover, and a difference needs an explanation", async () => {
    expect((await api().put(`/api/reconciliation/trips/${tripId}/cash`).set(as(warehouse)).send({ remitted: 1500 })).status).toBe(403);
    expect((await api().put(`/api/reconciliation/trips/${tripId}/cash`).set(as(logistics)).send({ remitted: 1500 })).status).toBe(403);
    const short = await api().put(`/api/reconciliation/trips/${tripId}/cash`).set(as(finance)).send({ remitted: 1400 });
    expect(short.status).toBe(400);
    expect(short.body.error).toMatch(/short/);
    const ok = await api().put(`/api/reconciliation/trips/${tripId}/cash`).set(as(finance)).send({ remitted: 1400, explanation: "100 given as change to a customer" });
    expect(ok.status).toBe(200);
    const s = (await sheet()).body;
    expect(s.cash).toMatchObject({ expected: 1500, remitted: 1400, difference: -100 });
    expect(s.can_close).toBe(true);
  });

  it("only finance or logistics can close", async () => {
    expect((await api().post(`/api/reconciliation/trips/${tripId}/close`).set(as(warehouse))).status).toBe(403);
  });

  it("closing freezes the figures and completes the trip", async () => {
    const res = await api().post(`/api/reconciliation/trips/${tripId}/close`).set(as(logistics));
    expect(res.status).toBe(200);
    const { rows: [t] } = await pool.query("select status from trips where id = $1", [tripId]);
    expect(t.status).toBe("COMPLETED");
    const { rows: [l] } = await pool.query("select loaded_pcs, delivered_pcs, variance_pcs, explanation from trip_reconciliation_lines where trip_id = $1", [tripId]);
    expect(l).toMatchObject({ loaded_pcs: 600, delivered_pcs: 500, variance_pcs: 10 });
    const s = (await sheet()).body;
    expect(s.status).toBe("CLOSED");
    expect(s.closed_by_name).toBeTruthy();
    const { rows } = await pool.query("select action from audit_log where entity_id = $1 and action = 'trip.close'", [tripId]);
    expect(rows).toHaveLength(1);
  });

  it("a closed trip is sealed", async () => {
    const again = await api().post(`/api/reconciliation/trips/${tripId}/close`).set(as(finance));
    expect(again.status).toBe(409);
    const ret = await api().post("/api/returns/truck").set(as(warehouse)).send({
      tripId, reason: "Late", lines: [{ productId: w.productId, disposition: "GOOD", unit: "PCS", qty: 1 }] });
    expect(ret.status).toBe(409);
    const pay = await api().post("/api/collections/payments").set(as(finance)).send({
      customerId: w.customerId, method: "CASH", amount: 10, tripId, allocations: [{ invoiceId, amount: 10 }] });
    expect(pay.status).toBe(409);
    const voided = await api().post(`/api/collections/payments/${paymentId}/void`).set(as(finance)).send({ reason: "Changed my mind" });
    expect(voided.status).toBe(409);
    expect(voided.body.error).toMatch(/reconciled/);
    const notes = await api().put(`/api/reconciliation/trips/${tripId}/explanations`).set(as(finance)).send({ notes: "edit", lines: [] });
    expect(notes.status).toBe(409);
  });

  it("the same payment can be recorded without a trip after the close", async () => {
    const pay = await api().post("/api/collections/payments").set(as(finance)).send({
      customerId: w.customerId, method: "CASH", amount: 10, allocations: [{ invoiceId, amount: 10 }] });
    expect(pay.status).toBe(201);
  });

  it("a booking with no delivery recorded blocks the close", async () => {
    const w2 = await makeWorld(10);
    const so = await approvedOrder(w2, 1);
    const t = await dispatchedTrip(w2, [so], 1);
    const res = await api().post(`/api/reconciliation/trips/${t}/close`).set(as(finance));
    expect(res.status).toBe(409);
    expect(res.body.details.blockers.join(" ")).toMatch(/no delivery recorded/);
  });

  it("a clean trip with no cash closes straight away", async () => {
    const w3 = await makeWorld(10);
    const { tripId: t } = await invoicedTrip(w3, 1);
    const s = await api().get(`/api/reconciliation/trips/${t}`).set(as(finance));
    expect(s.body).toMatchObject({ can_close: true, blockers: [] });
    expect((await api().post(`/api/reconciliation/trips/${t}/close`).set(as(finance))).status).toBe(200);
  });
});
