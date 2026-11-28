import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool, uniq } from "../helpers/app";
import { makeWorld } from "../helpers/world";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const bal = async (code: string) => Number((await pool.query(
  "select coalesce(sum(l.debit - l.credit),0)::float8 as b from journal_lines l join accounts a on a.id = l.account_id where a.code = $1", [code])).rows[0].b);
const onHand = async (productId: string, locationId: string) => Number((await pool.query("select coalesce(sum(qty_pcs),0)::int as n from stock_balances where product_id=$1 and location_id=$2", [productId, locationId])).rows[0].n);

async function receivedPo(boxes: number, price = 448) {
  const w = await makeWorld(1);
  const proc = await makeUser("procurement"); const wh = await makeUser("warehouse"); const fin = await makeUser("finance");
  const supplierId = ok(await api().post("/api/suppliers").set(as(proc)).send({ code: uniq("SUP"), name: "Return Foods", tin: "123456789000", vat_type: "VATABLE", payment_terms: "30 days" }), 201, "supplier").id;
  const po = ok(await api().post("/api/purchasing/orders").set(as(proc)).send({ supplierId, locationId: w.warehouseId, placeOrder: true, lines: [{ productId: w.productId, unit: "BOX", qty: boxes, unitPrice: price }] }), 201, "po").id;
  const { rows: [line] } = await pool.query("select id from purchase_order_lines where po_id = $1", [po]);
  ok(await api().post(`/api/purchasing/orders/${po}/receive`).set(as(wh)).send({ lines: [{ lineId: line.id, unit: "BOX", qty: boxes }] }), 201, "receive");
  return { w, proc, wh, fin, supplierId, po: po as string, lineId: line.id as string };
}

describe("purchase return to the vendor", () => {
  it("goods returned before billing leave stock and GRNI, and are not billed", async () => {
    const t = await receivedPo(5);
    const stock0 = await onHand(t.w.productId, t.w.warehouseId); const grni0 = await bal("2150");
    const r = ok(await api().post(`/api/purchasing/orders/${t.po}/return`).set(as(t.wh)).send({ reason: "Damaged cartons", lines: [{ lineId: t.lineId, unit: "BOX", qty: 2 }] }), 201, "return");
    expect(r.return_no).toMatch(/^VR-/); expect(r.credit_amount).toBe(0);
    expect(stock0 - (await onHand(t.w.productId, t.w.warehouseId))).toBe(240);
    expect((await bal("2150")) - grni0).toBeCloseTo(720, 2);          // 2 boxes at standard cost 360, taken out of "received not billed"
    await api().post(`/api/purchasing/orders/${t.po}/return`).set(as(t.wh)).send({ reason: "Too many", lines: [{ lineId: t.lineId, unit: "BOX", qty: 4 }] }).expect(409);

    const bill = ok(await api().post(`/api/purchasing/orders/${t.po}/bill`).set(as(t.fin)).send({}), 201, "bill");
    const { rows: [b] } = await pool.query("select gross::float8 as g from ap_bills where id = $1", [bill.id]);
    expect(b.g).toBe(3 * 448);                                          // only the 3 boxes that stayed
    expect(Math.abs(await bal("2150"))).toBeLessThan(0.01 + Math.abs(grni0));
    const d = ok(await api().get(`/api/purchasing/orders/${t.po}`).set(as(t.proc)), 200, "detail");
    expect(d.returns).toHaveLength(1); expect(d.lines[0].returned_pcs).toBe(240);
  });

  it("goods returned after billing give a vendor credit that reduces the bill", async () => {
    const t = await receivedPo(4);
    const bill = ok(await api().post(`/api/purchasing/orders/${t.po}/bill`).set(as(t.fin)).send({}), 201, "bill");
    const ap0 = await bal("2000");
    const r = ok(await api().post(`/api/purchasing/orders/${t.po}/return`).set(as(t.wh)).send({ reason: "Wrong item", lines: [{ lineId: t.lineId, unit: "BOX", qty: 1 }] }), 201, "return");
    expect(r.credit_amount).toBe(448);
    expect((await bal("2000")) - ap0).toBeCloseTo(448, 2);      // the payable shrinks by the credit
    const { rows: [b] } = await pool.query("select paid::float8 as p, status from ap_bills where id = $1", [bill.id]);
    expect(b).toMatchObject({ p: 448, status: "PARTIAL" });
    const { rows: [pay] } = await pool.query("select id from ap_payments where supplier_id = $1 and method = 'CREDIT'", [t.supplierId]);
    await api().post(`/api/payables/payments/${pay.id}/void`).set(as(t.fin)).send({ reason: "undo please" }).expect(409);

    // pay the rest, then a further return can't be credited
    ok(await api().post("/api/payables/payments").set(as(t.fin)).send({ supplierId: t.supplierId, method: "CASH", allocations: [{ billId: bill.id, amount: 3 * 448 }] }), 201, "pay");
    await api().post(`/api/purchasing/orders/${t.po}/return`).set(as(t.wh)).send({ reason: "Late complaint", lines: [{ lineId: t.lineId, unit: "BOX", qty: 1 }] }).expect(409);
  });
});

describe("scrap orders", () => {
  it("drafts then validates into a write-off with a journal entry", async () => {
    const w = await makeWorld(5);
    const wh = await makeUser("warehouse"); const sales = await makeUser("sales");
    await api().post("/api/scrap").set(as(sales)).send({ productId: w.productId, locationId: w.warehouseId, unit: "BOX", qty: 1, reason: "x" }).expect(403);
    await api().post("/api/scrap").set(as(wh)).send({ productId: w.productId, locationId: w.warehouseId, unit: "BOX", qty: 1, reason: "" }).expect(400);
    const s = ok(await api().post("/api/scrap").set(as(wh)).send({ productId: w.productId, locationId: w.warehouseId, unit: "BOX", qty: 2, reason: "Rain damage" }), 201, "scrap");
    expect(await onHand(w.productId, w.warehouseId)).toBe(600);          // still there while draft
    const w0 = await bal("5030");
    ok(await api().post(`/api/scrap/${s.id}/validate`).set(as(wh)), 200, "validate");
    expect(await onHand(w.productId, w.warehouseId)).toBe(360);
    expect((await bal("5030")) - w0).toBeCloseTo(720, 2);
    await api().post(`/api/scrap/${s.id}/validate`).set(as(wh)).expect(409);
    await api().post(`/api/scrap/${s.id}/cancel`).set(as(wh)).expect(409);
    const tooMuch = ok(await api().post("/api/scrap").set(as(wh)).send({ productId: w.productId, locationId: w.warehouseId, unit: "BOX", qty: 50, reason: "Fire" }), 201, "scrap2");
    await api().post(`/api/scrap/${tooMuch.id}/validate`).set(as(wh)).expect(409);
    expect((await api().get("/api/scrap?status=DONE").set(as(wh))).body.items.some((x: any) => x.id === s.id)).toBe(true);
  });
});

describe("run scheduler creates RFQs", () => {
  it("drafts one RFQ per vendor from the last order and skips items already on an RFQ", async () => {
    const t = await receivedPo(1);                                       // gives the product a vendor and a price
    await pool.query("update products set reorder_level_pcs = 100000 where id = $1", [t.w.productId]);
    const run = ok(await api().post("/api/stock/run-scheduler").set(as(t.proc)), 201, "scheduler");
    const rfq = run.rfqs.find((r: any) => r.supplier_name === "Return Foods");
    expect(rfq).toBeTruthy();
    const d = ok(await api().get(`/api/purchasing/orders/${rfq.id}`).set(as(t.proc)), 200, "rfq");
    expect(d.order.status).toBe("DRAFT");
    const line = d.lines.find((l: any) => l.sku === t.w.sku);
    expect(line).toMatchObject({ unit: "BOX", unit_price: 448 });
    expect(line.qty_pcs).toBeGreaterThan(0);
    const again = await api().post("/api/stock/run-scheduler").set(as(t.proc));
    expect((again.body.rfqs ?? []).some((r: any) => r.id !== rfq.id && r.po_no === rfq.po_no)).toBe(false);
    const dup = await pool.query("select count(*)::int as n from purchase_order_lines l join purchase_orders o on o.id = l.po_id where o.status = 'DRAFT' and l.product_id = $1", [t.w.productId]);
    expect(dup.rows[0].n).toBe(1);
    await pool.query("update products set reorder_level_pcs = 0 where id = $1", [t.w.productId]);
  });
});
