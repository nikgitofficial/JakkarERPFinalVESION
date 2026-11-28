import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool } from "../helpers/app";
import { makeWorld } from "../helpers/world";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const onHand = async (p: string, l: string) => Number((await pool.query("select coalesce(sum(qty_pcs),0)::int as n from stock_balances where product_id=$1 and location_id=$2", [p, l])).rows[0].n);
const bal = async (code: string) => Number((await pool.query(
  "select coalesce(sum(l.debit - l.credit),0)::float8 as b from journal_lines l join accounts a on a.id = l.account_id where a.code = $1", [code])).rows[0].b);

describe("inventory count sessions", () => {
  it("snapshots theoretical qty, posts only the differences when validated", async () => {
    const w = await makeWorld(1);
    const wh = await makeUser("warehouse"); const mgr = await makeUser("management");
    const have = await onHand(w.productId, w.warehouseId);
    expect(have).toBeGreaterThan(0);
    const c = ok(await api().post("/api/counts").set(as(wh)).send({ locationId: w.warehouseId, scope: "PRODUCT", productId: w.productId }), 201, "create");
    expect(c.count_no).toMatch(/^CNT-/);
    const d = ok(await api().get(`/api/counts/${c.id}`).set(as(wh)), 200, "detail");
    expect(d.lines).toHaveLength(1); expect(d.lines[0].theoretical_pcs).toBe(have); expect(d.lines[0].counted_pcs).toBeNull();
    await api().post(`/api/counts/${c.id}/validate`).set(as(wh)).send({}).expect(409);          // nothing counted yet
    ok(await api().put(`/api/counts/${c.id}/lines`).set(as(wh)).send({ lines: [{ lineId: d.lines[0].id, countedPcs: have - 5 }] }), 200, "save");
    const inv0 = await bal("1200");
    const v = ok(await api().post(`/api/counts/${c.id}/validate`).set(as(mgr)).send({}), 200, "validate");
    expect(v.losses).toBe(1); expect(v.gains).toBe(0);
    expect(await onHand(w.productId, w.warehouseId)).toBe(have - 5);
    expect(await bal("1200")).toBeLessThan(inv0);
    await api().post(`/api/counts/${c.id}/validate`).set(as(mgr)).send({}).expect(409);          // closed
    await api().put(`/api/counts/${c.id}/lines`).set(as(wh)).send({ lines: [{ lineId: d.lines[0].id, countedPcs: 1 }] }).expect(409);
  });

  it("a matching count posts nothing; finance cannot create; cancel works", async () => {
    const w = await makeWorld(1);
    const wh = await makeUser("warehouse"); const fin = await makeUser("finance");
    await api().post("/api/counts").set(as(fin)).send({ locationId: w.warehouseId, scope: "ALL" }).expect(403);
    const c = ok(await api().post("/api/counts").set(as(wh)).send({ locationId: w.warehouseId, scope: "ALL" }), 201, "create");
    await api().post("/api/counts").set(as(wh)).send({ locationId: w.warehouseId, scope: "ALL" }).expect(409);
    const d = ok(await api().get(`/api/counts/${c.id}`).set(as(fin)), 200, "detail");
    const before = await onHand(w.productId, w.warehouseId);
    ok(await api().put(`/api/counts/${c.id}/lines`).set(as(wh)).send({ lines: d.lines.map((l: any) => ({ lineId: l.id, countedPcs: l.theoretical_pcs })) }), 200, "save");
    const v = ok(await api().post(`/api/counts/${c.id}/validate`).set(as(wh)).send({}), 200, "validate");
    expect(v.adjusted).toBe(0); expect(await onHand(w.productId, w.warehouseId)).toBe(before);
    const c2 = ok(await api().post("/api/counts").set(as(wh)).send({ locationId: w.warehouseId, scope: "ALL" }), 201, "create2");
    ok(await api().post(`/api/counts/${c2.id}/cancel`).set(as(wh)).send({}), 200, "cancel");
  });

  it("overview operations lists warehouses with card counts", async () => {
    const w = await makeWorld(1); const wh = await makeUser("warehouse");
    const r = ok(await api().get("/api/stock/overview-operations").set(as(wh)), 200, "ops");
    const row = r.items.find((x: any) => x.id === w.warehouseId);
    expect(row).toBeTruthy();
    for (const k of ["rec_process", "rec_waiting", "rec_late", "rec_back", "del_process", "del_waiting", "del_late", "del_back"]) expect(typeof row[k]).toBe("number");
  });
});
