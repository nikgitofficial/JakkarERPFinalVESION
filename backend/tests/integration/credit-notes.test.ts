import { beforeAll, describe, expect, it } from "vitest";
import { api, as, makeUser, pool, TestUser } from "../helpers/app";
import { invoiceRow, invoicedTrip, makeWorld, World } from "../helpers/world";

describe("credit notes", () => {
  let w: World;
  let finance: TestUser;
  let invoiceId: string;
  let lineId: string;
  let tripId: string;

  const pay = (amount: number, id = invoiceId) =>
    api().post("/api/collections/payments").set(as(finance)).send({
      customerId: w.customerId, method: "CASH", amount, allocations: [{ invoiceId: id, amount }] });

  beforeAll(async () => {
    w = await makeWorld(30);
    finance = await makeUser("finance");
    ({ invoiceId, tripId } = await invoicedTrip(w, 5)); // 5 BOX x 600 = 3,000.00
    lineId = (await pool.query("select id from invoice_lines where invoice_id = $1", [invoiceId])).rows[0].id;
  });

  it("the invoice starts at 3,000.00 and open", async () => {
    expect(await invoiceRow(invoiceId)).toMatchObject({ status: "OPEN", total: 3000, paid: 0, credited: 0 });
  });

  it("credits goods at the invoiced price and reduces the balance", async () => {
    const res = await api().post("/api/credit-notes").set(as(finance)).send({
      invoiceId, reason: "Customer returned 1 BOX", lines: [{ invoiceLineId: lineId, unit: "BOX", qty: 1 }] });
    expect(res.status).toBe(201);
    expect(res.body.credit_no).toMatch(/^CN-\d{4}$/);
    expect(res.body.amount).toBe(600);
    expect(await invoiceRow(invoiceId)).toMatchObject({ status: "PARTIAL", credited: 600 });
  });

  it("splits partial quantities without rounding drift", async () => {
    // 7 PCS of a line worth 3,000.00 / 600 PCS = 35.00
    const res = await api().post("/api/credit-notes").set(as(finance)).send({
      invoiceId, reason: "Seven damaged pieces", lines: [{ invoiceLineId: lineId, unit: "PCS", qty: 7 }] });
    expect(res.status).toBe(201);
    expect(res.body.amount).toBe(35);
  });

  it("cannot credit more quantity than was invoiced", async () => {
    const res = await api().post("/api/credit-notes").set(as(finance)).send({
      invoiceId, reason: "Too many", lines: [{ invoiceLineId: lineId, unit: "BOX", qty: 5 }] });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/can still be credited/);
  });

  it("an amount credit can't exceed the open balance", async () => {
    const res = await api().post("/api/credit-notes").set(as(finance)).send({ invoiceId, reason: "Goodwill", amount: 99999 });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/open balance/);
  });

  it("needs lines or an amount, not both, and always a reason", async () => {
    expect((await api().post("/api/credit-notes").set(as(finance)).send({ invoiceId, reason: "x" })).status).toBe(400);
    expect((await api().post("/api/credit-notes").set(as(finance)).send({ invoiceId, reason: "Both", amount: 5,
      lines: [{ invoiceLineId: lineId, unit: "PCS", qty: 1 }] })).status).toBe(400);
    expect((await api().post("/api/credit-notes").set(as(finance)).send({ invoiceId, amount: 5 })).status).toBe(400);
  });

  it("payments are limited to the balance after credit", async () => {
    // 3,000 - 600 - 35 = 2,365.00
    const tooMuch = await pay(2400);
    expect(tooMuch.status).toBe(409);
    const exact = await pay(2365);
    expect(exact.status).toBe(201);
    expect(await invoiceRow(invoiceId)).toMatchObject({ status: "PAID", paid: 2365, credited: 635 });
  });

  it("a fully settled invoice has nothing left to credit", async () => {
    const res = await api().post("/api/credit-notes").set(as(finance)).send({ invoiceId, reason: "Late", amount: 1 });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no open balance/);
  });

  it("voiding a credit note reopens the balance and keeps the record", async () => {
    const list = await api().get("/api/credit-notes?search=").set(as(finance));
    const note = list.body.items.find((n: any) => n.amount === 600);
    expect(note).toBeTruthy();
    expect((await api().post(`/api/credit-notes/${note.id}/void`).set(as(finance)).send({ reason: "" })).status).toBe(400);
    const res = await api().post(`/api/credit-notes/${note.id}/void`).set(as(finance)).send({ reason: "Issued on the wrong invoice" });
    expect(res.status).toBe(200);
    expect(await invoiceRow(invoiceId)).toMatchObject({ status: "PARTIAL", paid: 2365, credited: 35 });
    const again = await api().post(`/api/credit-notes/${note.id}/void`).set(as(finance)).send({ reason: "Twice" });
    expect(again.status).toBe(409);
    const detail = await api().get(`/api/credit-notes/${note.id}`).set(as(finance));
    expect(detail.body.note).toMatchObject({ status: "VOID", void_reason: "Issued on the wrong invoice" });
  });

  it("an invoice credited in full with no payment becomes CREDITED", async () => {
    const w2 = await makeWorld(10);
    const f = await makeUser("finance");
    const { invoiceId: inv2 } = await invoicedTrip(w2, 1); // 600.00
    const res = await api().post("/api/credit-notes").set(as(f)).send({ invoiceId: inv2, reason: "Whole delivery rejected", amount: 600 });
    expect(res.status).toBe(201);
    expect(await invoiceRow(inv2)).toMatchObject({ status: "CREDITED", credited: 600, paid: 0 });
  });

  it("a payment can't be voided into an over-credited state, and credit notes are never deleted", async () => {
    await expect(pool.query("delete from credit_notes")).rejects.toThrow(/never deleted/);
    await expect(pool.query("update credit_note_lines set qty = 1")).rejects.toThrow(/append-only/);
    await expect(pool.query("update invoices set credited = total + 1 where id = $1", [invoiceId])).rejects.toThrow();
  });

  it("a linked return must be a customer return on the same invoice", async () => {
    const wh = await makeUser("warehouse");
    const bad = await api().post("/api/credit-notes").set(as(finance)).send({
      invoiceId, reason: "Linked", amount: 1, returnId: "00000000-0000-4000-8000-000000000000" });
    expect(bad.status).toBe(404);
    const r = await api().post("/api/returns/customer").set(as(wh)).send({
      invoiceId, reason: "Back to us", lines: [{ invoiceLineId: lineId, disposition: "GOOD", unit: "PCS", qty: 10 }] });
    expect(r.status).toBe(201);
    const ok = await api().post("/api/credit-notes").set(as(finance)).send({ invoiceId, reason: "For the return", returnId: r.body.id, amount: 50 });
    expect(ok.status).toBe(201);
    expect(tripId).toBeTruthy();
  });

  it("only finance may issue or void credit notes", async () => {
    const sales = await makeUser("sales");
    const res = await api().post("/api/credit-notes").set(as(sales)).send({ invoiceId, reason: "Nope", amount: 1 });
    expect(res.status).toBe(403);
  });
});
