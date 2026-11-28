import { describe, expect, it } from "vitest";
import { api, as, makeUser, uniq } from "../helpers/app";

describe("contacts", () => {
  it("lists customers and suppliers together, filters by type and search", async () => {
    const sales = await makeUser("sales"), proc = await makeUser("procurement");
    const name = uniq("Acme");
    expect((await api().post("/api/customers").set(as(sales)).send({ code: uniq("C"), name: `${name} Customer`, price_level_id: (await api().post("/api/sales/price-levels").set(as(await makeUser("admin"))).send({ code: uniq("L"), name: "Lvl" })).body.id })).status).toBe(201);
    expect((await api().post("/api/suppliers").set(as(proc)).send({ code: uniq("S"), name: `${name} Supplier` })).status).toBe(201);
    const all = await api().get(`/api/contacts?search=${name}`).set(as(sales));
    expect(all.body.items.map((i: any) => i.type).sort()).toEqual(["CUSTOMER", "SUPPLIER"]);
    const sup = await api().get(`/api/contacts?search=${name}&type=SUPPLIER`).set(as(sales));
    expect(sup.body.total).toBe(1);
  });
});

describe("calendar", () => {
  it("shows my events, hides others' unless management asks for everybody", async () => {
    const a = await makeUser("sales"), b = await makeUser("sales"), mgmt = await makeUser("management");
    const ev = { title: "Client visit", start_at: "2031-03-10T09:00:00+08:00", end_at: "2031-03-10T10:00:00+08:00", attendees: [] };
    const made = await api().post("/api/calendar/events").set(as(a)).send(ev);
    expect(made.status).toBe(201);
    const win = "from=2031-03-01T00:00:00%2B08:00&to=2031-03-31T00:00:00%2B08:00";
    expect((await api().get(`/api/calendar/events?${win}`).set(as(a))).body.items).toHaveLength(1);
    expect((await api().get(`/api/calendar/events?${win}`).set(as(b))).body.items).toHaveLength(0);
    expect((await api().get(`/api/calendar/events?${win}&scope=all`).set(as(b))).body.items).toHaveLength(0); // not allowed to see everybody
    expect((await api().get(`/api/calendar/events?${win}&scope=all`).set(as(mgmt))).body.items.length).toBeGreaterThanOrEqual(1);
  });
  it("invites people, refuses a bad range, and only the owner can change it", async () => {
    const a = await makeUser("sales"), b = await makeUser("warehouse");
    const base = { title: "Stock count", start_at: "2031-04-10T09:00:00+08:00", end_at: "2031-04-10T10:00:00+08:00", attendees: [b.id] };
    expect((await api().post("/api/calendar/events").set(as(a)).send({ ...base, end_at: "2031-04-10T08:00:00+08:00" })).status).toBe(400);
    const id = (await api().post("/api/calendar/events").set(as(a)).send(base)).body.id;
    const win = "from=2031-04-01T00:00:00%2B08:00&to=2031-04-30T00:00:00%2B08:00";
    expect((await api().get(`/api/calendar/events?${win}`).set(as(b))).body.items).toHaveLength(1); // invited
    expect((await api().put(`/api/calendar/events/${id}`).set(as(b)).send(base)).status).toBe(403);
    expect((await api().put(`/api/calendar/events/${id}`).set(as(a)).send({ ...base, title: "Renamed" })).status).toBe(200);
    expect((await api().delete(`/api/calendar/events/${id}`).set(as(b))).status).toBe(403);
    expect((await api().delete(`/api/calendar/events/${id}`).set(as(a))).status).toBe(200);
  });
});

describe("crm pipeline", () => {
  it("creates opportunities, moves them between stages, marks lost, and limits who can write", async () => {
    const sales = await makeUser("sales"), wh = await makeUser("warehouse"), mgmt = await makeUser("management");
    expect((await api().get("/api/crm/board").set(as(wh))).status).toBe(403);
    const board = (await api().get("/api/crm/board").set(as(sales))).body;
    expect(board.stages.map((s: any) => s.name).slice(0, 4)).toEqual(["New", "Qualified", "Proposition", "Won"]);
    const won = board.stages.find((s: any) => s.is_won), second = board.stages[1];
    const id = (await api().post("/api/crm/opportunities").set(as(sales)).send({ title: "Mall order", customer_name: "Mall", email: "", phone: "", expected_revenue: "5000", priority: 2, expected_close: "", notes: "" })).body.id;
    expect((await api().post("/api/crm/opportunities").set(as(mgmt)).send({ title: "x" })).status).toBe(400);
    expect((await api().post(`/api/crm/opportunities/${id}/move`).set(as(sales)).send({ stage_id: second.id })).status).toBe(200);
    expect((await api().post(`/api/crm/opportunities/${id}/move`).set(as(sales)).send({ stage_id: won.id })).status).toBe(200);
    const after = (await api().get("/api/crm/board?mine=true").set(as(sales))).body;
    expect(after.stages.find((s: any) => s.is_won).items.find((o: any) => o.id === id).status).toBe("WON");
    expect((await api().post(`/api/crm/opportunities/${id}/lost`).set(as(sales)).send({ reason: "no" })).status).toBe(400);
    expect((await api().post(`/api/crm/opportunities/${id}/lost`).set(as(sales)).send({ reason: "Went with another supplier" })).status).toBe(200);
    expect((await api().get("/api/crm/board?mine=true").set(as(sales))).body.stages.flatMap((s: any) => s.items).some((o: any) => o.id === id)).toBe(false);
    const stage = await api().post("/api/crm/stages").set(as(sales)).send({ name: uniq("Stage") });
    expect(stage.status).toBe(201);
    expect((await api().get("/api/crm/report").set(as(mgmt))).body.lost.deals).toBeGreaterThanOrEqual(1);
  });
});

describe("stock reports and scheduler", () => {
  it("reports on hand, forecast and a stock card, and the scheduler drafts a purchase request for low stock", async () => {
    const wh = await makeUser("warehouse"), proc = await makeUser("procurement"), sales = await makeUser("sales");
    const loc = (await api().post("/api/locations").set(as(wh)).send({ code: uniq("W"), name: "Report WH", type: "WAREHOUSE" })).body;
    const sku = uniq("SKU").toUpperCase();
    const prod = (await api().post("/api/products").set(as(wh)).send({ sku, name: `Report ${sku}`, category: "Test", pcs_per_pack: 10, packs_per_box: 2, reorder_level_pcs: 50, cost_price: 200 })).body;
    expect(prod.id).toBeTruthy();
    const rec = await api().post("/api/inventory/receive").set(as(wh)).send({ productId: prod.id, locationId: loc.id, unit: "PCS", qty: 20, referenceNo: "REP-1" });
    expect(rec.status).toBe(201);

    expect((await api().get("/api/stock/overview").set(as(sales))).status).toBe(403);
    const ov = (await api().get("/api/stock/overview").set(as(wh))).body.items.find((i: any) => i.id === loc.id);
    expect(ov.qty_pcs).toBe(20); expect(ov.low).toBe(1);
    expect((await api().get(`/api/stock/inventory-report?locationId=${loc.id}`).set(as(wh))).body.rows[0].qty_pcs).toBe(20);
    expect((await api().get("/api/stock/forecast").set(as(wh))).body.rows.find((r: any) => r.sku === sku).forecast).toBe(20);
    const card = (await api().get(`/api/stock/stock-card?productId=${prod.id}`).set(as(wh))).body.rows;
    expect(card.at(-1).running).toBe(20); expect(card.at(-1).qty_in).toBe(20);
    expect((await api().get("/api/stock/inventory-ledger").set(as(wh))).body.rows.length).toBeGreaterThan(0);
    expect((await api().get("/api/stock/unserved").set(as(wh))).status).toBe(200);
    expect((await api().get("/api/stock/purchase-analysis").set(as(wh))).status).toBe(403);
    expect((await api().get("/api/stock/purchase-analysis").set(as(proc))).status).toBe(200);

    expect((await api().post("/api/stock/run-scheduler").set(as(wh))).status).toBe(403);
    const run = await api().post("/api/stock/run-scheduler").set(as(proc));
    expect(run.status).toBe(201);
    const doc = (await api().get(`/api/documents/purchase-request?search=${run.body.doc_no}`).set(as(proc))).body;
    const found = doc.items.find((d: any) => d.doc_no === run.body.doc_no);
    expect(found.lines.some((l: any) => l.description.includes(sku))).toBe(true);
    expect(found.status).toBe("DRAFT");
  });
});

describe("new document types and lists", () => {
  it("creates a manufacturing order and an RFQ, and the branches list exists", async () => {
    const wh = await makeUser("warehouse"), proc = await makeUser("procurement");
    expect((await api().post("/api/documents/manufacturing-order").set(as(wh)).send({ doc_date: "2031-01-05", party: "Plant", details: { product: "Wafer", qty: 10 }, lines: [{ description: "Flour", unit: "KG", qty: 5 }] })).status).toBe(201);
    expect((await api().post("/api/documents/request-for-quotation").set(as(proc)).send({ doc_date: "2031-01-05", party: "Some Supplier", lines: [{ description: "Flour", unit: "KG", qty: 5, unit_price: 40 }] })).status).toBe(201);
    expect((await api().get("/api/setup/branches").set(as(wh))).status).toBe(200);
    expect((await api().get("/api/setup/sales-teams").set(as(wh))).status).toBe(200);
  });
});
