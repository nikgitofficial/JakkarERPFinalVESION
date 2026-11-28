import { describe, expect, it } from "vitest";
import { api, as, makeUser, uniq } from "../helpers/app";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

describe("stock card running balance", () => {
  it("follows posting order, so an OUT never raises it and an IN never lowers it", async () => {
    const admin = await makeUser("admin"); const wh = await makeUser("warehouse");
    const loc = async (type: string) => ok(await api().post("/api/locations").set(as(admin)).send({ code: uniq("S"), name: `Card ${type}`, type }), 201, "location");
    const main = await loc("WAREHOUSE"); const test1 = await loc("WAREHOUSE");
    const prod = ok(await api().post("/api/products").set(as(admin)).send({ sku: uniq("SC"), name: "Card product", pcs_per_pack: 1, packs_per_box: 1, cost_price: 10 }), 201, "product");
    const send = (path: string, body: object) => api().post(`/api/inventory/${path}`).set(as(wh)).send({ productId: prod.id, unit: "PCS", ...body });
    ok(await send("receive", { locationId: main.id, qty: 100, referenceNo: "PO-A" }), 201, "receive 1");
    ok(await send("receive", { locationId: main.id, qty: 100, referenceNo: "PO-A" }), 201, "receive 2");
    ok(await send("transfer", { fromLocationId: main.id, toLocationId: test1.id, qty: 100, reason: "to test" }), 201, "transfer 100");
    ok(await send("adjust", { locationId: test1.id, direction: "OUT", qty: 100, reason: "delivery" }), 201, "out 100");
    ok(await send("transfer", { fromLocationId: main.id, toLocationId: test1.id, qty: 1, reason: "one" }), 201, "transfer 1");
    ok(await send("adjust", { locationId: test1.id, direction: "OUT", qty: 1, reason: "delivery" }), 201, "out 1");

    const card = ok(await api().get(`/api/stock/stock-card?productId=${prod.id}`).set(as(wh)), 200, "card").rows;
    expect(card).toHaveLength(8);
    let prev = 0;
    for (const r of card) {
      if (r.qty_out > 0) expect(r.running).toBe(prev - r.qty_out);       // an OUT goes down by exactly its quantity
      else expect(r.running).toBe(prev + r.qty_in);                      // an IN goes up by exactly its quantity
      prev = r.running;
    }
    expect(prev).toBe(99);
    // each transfer shows its OUT before its IN, and the list is in posting order
    const seqs = card.map((r: any) => Number(r.seq)); expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    // a single location's card is consistent too
    const t1 = ok(await api().get(`/api/stock/stock-card?productId=${prod.id}&locationId=${test1.id}`).set(as(wh)), 200, "card test1").rows;
    expect(t1.map((r: any) => r.running)).toEqual([100, 0, 1, 0]);
  });
});
