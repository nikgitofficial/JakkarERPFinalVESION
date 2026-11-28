import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool, uniq } from "../helpers/app";
import { makeWorld } from "../helpers/world";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const bal = async (code: string) => Number((await pool.query(
  "select coalesce(sum(l.debit - l.credit),0)::float8 as b from journal_lines l join accounts a on a.id = l.account_id where a.code = $1", [code])).rows[0].b);

describe("purchase flow: RFQ, send, confirm, receive, bill", () => {
  it("runs the whole chain and only books payables when the bill is created", async () => {
    const w = await makeWorld(1);
    const proc = await makeUser("procurement"); const wh = await makeUser("warehouse"); const fin = await makeUser("finance");
    const supplierId = ok(await api().post("/api/suppliers").set(as(proc)).send({ code: uniq("SUP"), name: "Mindanao Foods", tin: "123456789000", vat_type: "VATABLE", payment_terms: "30 days" }), 201, "supplier").id;

    const id = ok(await api().post("/api/purchasing/orders").set(as(proc)).send({ supplierId, locationId: w.warehouseId, vendorRef: "Q-77", orderDeadline: "2020-01-10",
      lines: [{ productId: w.productId, unit: "BOX", qty: 5, unitPrice: 448 }] }), 201, "rfq").id;
    let o = ok(await api().get(`/api/purchasing/orders/${id}`).set(as(proc)), 200, "detail").order;
    expect(o).toMatchObject({ status: "DRAFT", vendor_ref: "Q-77", order_deadline: "2020-01-10", billing_status: null });

    ok(await api().post(`/api/purchasing/orders/${id}/send`).set(as(proc)), 200, "send");
    o = ok(await api().get(`/api/purchasing/orders/${id}`).set(as(proc)), 200, "detail").order;
    expect(o.status).toBe("SENT");
    await api().post(`/api/purchasing/orders/${id}/receive`).set(as(wh)).send({ lines: [] }).expect(400);
    const rfqs = ok(await api().get("/api/purchasing/orders?view=rfq").set(as(proc)), 200, "rfq list");
    expect(rfqs.items.some((x: any) => x.id === id)).toBe(true);
    const stats = ok(await api().get("/api/purchasing/rfq-stats").set(as(proc)), 200, "stats");
    expect(stats.waiting).toBeGreaterThan(0); expect(stats.late).toBeGreaterThan(0);

    await api().post(`/api/purchasing/orders/${id}/bill`).set(as(fin)).send({}).expect(409);        // not confirmed
    ok(await api().post(`/api/purchasing/orders/${id}/order`).set(as(proc)), 200, "confirm");
    expect((await api().get("/api/purchasing/orders?view=rfq").set(as(proc))).body.items.some((x: any) => x.id === id)).toBe(false);
    expect((await api().get("/api/purchasing/orders?view=po").set(as(proc))).body.items.find((x: any) => x.id === id).billing_status).toBe("NOTHING");

    const { rows: [line] } = await pool.query("select id from purchase_order_lines where po_id = $1", [id]);
    const grni0 = await bal("2150"); const ap0 = await bal("2000");
    ok(await api().post(`/api/purchasing/orders/${id}/receive`).set(as(wh)).send({ deliveryRef: "DR-9", lines: [{ lineId: line.id, unit: "BOX", qty: 3 }] }), 201, "receive");
    expect((await bal("2000")) - ap0).toBe(0);                                  // no payable yet
    expect(grni0 - (await bal("2150"))).toBeGreaterThan(0);                     // credited to goods received not billed
    o = ok(await api().get(`/api/purchasing/orders/${id}`).set(as(proc)), 200, "detail").order;
    expect(o.billing_status).toBe("TO_BILL");

    const bill = ok(await api().post(`/api/purchasing/orders/${id}/bill`).set(as(fin)).send({ supplierRef: "SI-1" }), 201, "bill");
    expect(bill.bill_no).toMatch(/^BILL-/);
    expect(Math.abs((await bal("2150")) - grni0)).toBeLessThan(0.01);          // cleared
    expect(ap0 - (await bal("2000"))).toBeCloseTo(3 * 448, 2);                  // 3 boxes now owed
    await api().post(`/api/purchasing/orders/${id}/bill`).set(as(fin)).send({}).expect(409);      // nothing left to bill
    const d = ok(await api().get(`/api/purchasing/orders/${id}`).set(as(proc)), 200, "detail");
    expect(d.order.billing_status).toBe("BILLED"); expect(d.bills).toHaveLength(1);

    ok(await api().post(`/api/purchasing/orders/${id}/receive`).set(as(wh)).send({ lines: [{ lineId: line.id, unit: "BOX", qty: 2 }] }), 201, "receive rest");
    expect(ok(await api().get(`/api/purchasing/orders/${id}`).set(as(proc)), 200, "detail").order.billing_status).toBe("TO_BILL");
    ok(await api().post(`/api/purchasing/orders/${id}/bill`).set(as(fin)).send({}), 201, "second bill");
    expect(ok(await api().get(`/api/purchasing/orders/${id}`).set(as(proc)), 200, "detail").bills).toHaveLength(2);
  });
});
