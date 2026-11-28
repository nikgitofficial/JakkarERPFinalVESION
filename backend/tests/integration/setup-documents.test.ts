import { beforeAll, describe, expect, it } from "vitest";
import { api, as, makeUser, TestUser, uniq } from "../helpers/app";

describe("admin creates users", () => {
  it("creates a user who can sign in, and refuses duplicates and non-admins", async () => {
    const admin = await makeUser("admin"), sales = await makeUser("sales");
    const email = `${uniq("new")}@test.local`.toLowerCase();
    const body = { name: "New Person", email, role: "sales", password: "LongEnough123!" };
    expect((await api().post("/api/users").set(as(sales)).send(body)).status).toBe(403);
    expect((await api().post("/api/users").set(as(admin)).send(body)).status).toBe(201);
    expect((await api().post("/api/users").set(as(admin)).send(body)).status).toBe(409);
    expect((await api().post("/api/users").set(as(admin)).send({ ...body, email: `${uniq("x")}@test.local`, password: "short" })).status).toBe(400);
  });
});

describe("setup lists", () => {
  let admin: TestUser, mgmt: TestUser, sales: TestUser;
  beforeAll(async () => { admin = await makeUser("admin"); mgmt = await makeUser("management"); sales = await makeUser("sales"); });

  it("management adds and edits an entry, everyone can read, others can't write", async () => {
    const code = uniq("B");
    const made = await api().post("/api/setup/banks").set(as(mgmt)).send({ code: code.toLowerCase(), name: "Test Bank", details: { branch: "Main" } });
    expect(made.status).toBe(201);
    expect(made.body.code).toBe(code); // codes are stored upper case
    expect((await api().post("/api/setup/banks").set(as(sales)).send({ code: uniq("B"), name: "Nope" })).status).toBe(403);
    expect((await api().post("/api/setup/banks").set(as(mgmt)).send({ code, name: "Dup" })).status).toBe(409);
    expect((await api().patch(`/api/setup/banks/${made.body.id}`).set(as(mgmt)).send({ name: "Renamed", is_active: false })).body.is_active).toBe(false);
    const list = await api().get("/api/setup/banks").set(as(sales));
    expect(list.status).toBe(200);
    expect(list.body.items.find((i: any) => i.id === made.body.id).name).toBe("Renamed");
  });

  it("rejects an unknown list and a bad tax rate", async () => {
    expect((await api().get("/api/setup/nonsense").set(as(admin))).status).toBe(404);
    expect((await api().post("/api/setup/tax-profile").set(as(admin)).send({ code: uniq("T"), name: "Bad", details: { rate: "abc" } })).status).toBe(400);
    expect((await api().post("/api/setup/tax-profile").set(as(admin)).send({ code: uniq("T"), name: "VAT", details: { rate: "12" } })).status).toBe(201);
  });
});

describe("warehouse and truck setup", () => {
  it("renames, and refuses to deactivate a location that still holds stock", async () => {
    const admin = await makeUser("admin"), wh = await makeUser("warehouse"), sales = await makeUser("sales");
    const loc = (await api().post("/api/locations").set(as(wh)).send({ code: uniq("W"), name: "Setup WH", type: "WAREHOUSE" })).body;
    expect((await api().patch(`/api/locations/${loc.id}`).set(as(sales)).send({ name: "X" })).status).toBe(403);
    expect((await api().patch(`/api/locations/${loc.id}`).set(as(wh)).send({ name: "Renamed WH" })).body.name).toBe("Renamed WH");
    const prod = (await api().post("/api/products").set(as(admin)).send({ sku: uniq("P"), name: "Product P", pcs_per_pack: 1, packs_per_box: 1, cost_price: 1 })).body;
    const rec = await api().post("/api/inventory/receive").set(as(admin)).send({ productId: prod.id, locationId: loc.id, unit: "PCS", qty: 5 });
    expect(rec.status, JSON.stringify([prod, rec.body])).toBe(201);
    const blocked = await api().patch(`/api/locations/${loc.id}`).set(as(wh)).send({ is_active: false });
    expect(blocked.status).toBe(409);
    const list = await api().get("/api/locations/manage?type=WAREHOUSE").set(as(wh));
    expect(list.body.items.find((l: any) => l.id === loc.id).stock_pcs).toBe(5);
  });
});

describe("documents", () => {
  let proc: TestUser, mgmt: TestUser, fin: TestUser, sales: TestUser, admin: TestUser;
  beforeAll(async () => { proc = await makeUser("procurement"); mgmt = await makeUser("management"); fin = await makeUser("finance"); sales = await makeUser("sales"); admin = await makeUser("admin"); });

  it("runs a purchase request from draft to approved, with the total worked out by the server", async () => {
    const lines = [{ description: "Pallets", unit: "PCS", qty: 3, unit_price: 100.5 }, { description: "Tape", unit: "BOX", qty: 2, unit_price: 40 }];
    expect((await api().post("/api/documents/purchase-request").set(as(sales)).send({ doc_date: "2030-01-02", lines })).status).toBe(403);
    const made = await api().post("/api/documents/purchase-request").set(as(proc)).send({ doc_date: "2030-01-02", party: "Ana", lines, amount: 1 });
    expect(made.status).toBe(201);
    expect(made.body.doc_no).toMatch(/^PR-\d{4}$/);
    const list = await api().get("/api/documents/purchase-request").set(as(proc));
    const doc = list.body.items.find((d: any) => d.id === made.body.id);
    expect(doc.amount).toBe(381.5); // 3 x 100.50 + 2 x 40, regardless of the client's amount
    expect(list.body.canWrite).toBe(true); expect(list.body.canApprove).toBe(false);
    expect((await api().post(`/api/documents/purchase-request/${doc.id}/approve`).set(as(proc))).status).toBe(403);
    expect((await api().post(`/api/documents/purchase-request/${doc.id}/approve`).set(as(mgmt))).status).toBe(200);
    expect((await api().patch(`/api/documents/purchase-request/${doc.id}`).set(as(proc)).send({ doc_date: "2030-01-02", lines })).status).toBe(409);
    expect((await api().post(`/api/documents/purchase-request/${doc.id}/approve`).set(as(mgmt))).status).toBe(409);
  });

  it("numbers documents one after another and keeps types separate", async () => {
    const mk = (t: string, u: TestUser) => api().post(`/api/documents/${t}`).set(as(u)).send({ doc_date: "2030-01-03", party: "Bank", amount: 10, details: {} });
    const a = await mk("deposit", fin), b = await mk("deposit", fin);
    expect(Number(b.body.doc_no.split("-")[1])).toBe(Number(a.body.doc_no.split("-")[1]) + 1);
    expect((await mk("deposit", fin)).status).toBe(201);
    expect((await api().post("/api/documents/deposit").set(as(fin)).send({ doc_date: "2030-01-03", amount: 0 })).status).toBe(400);
  });

  it("a journal voucher must balance, and only approved accounting documents post to GL", async () => {
    const jv = (debit: number, credit: number) => api().post("/api/documents/journal-voucher").set(as(fin)).send({
      doc_date: "2030-01-04", lines: [{ account: "Cash", description: "x", debit, credit: 0 }, { account: "Sales", description: "y", debit: 0, credit }] });
    expect((await jv(100, 90)).status).toBe(400);
    const ok = await jv(100, 100);
    expect(ok.status).toBe(201);
    expect((await api().post("/api/documents/gl/post").set(as(fin)).send({ ids: [ok.body.id] })).body.posted).toBe(0); // still a draft
    await api().post(`/api/documents/journal-voucher/${ok.body.id}/approve`).set(as(mgmt));
    expect((await api().get("/api/documents/gl/queue").set(as(sales))).status).toBe(403);
    expect((await api().get("/api/documents/gl/queue").set(as(fin))).body.items.some((d: any) => d.id === ok.body.id)).toBe(true);
    expect((await api().post("/api/documents/gl/post").set(as(fin)).send({ ids: [ok.body.id] })).body.posted).toBe(1);
    const cancel = await api().post(`/api/documents/journal-voucher/${ok.body.id}/cancel`).set(as(fin)).send({ reason: "mistake" });
    expect(cancel.status).toBe(409); // a posted document can't be cancelled
  });

  it("limits who can see each screen and rejects unknown types", async () => {
    expect((await api().get("/api/documents/journal-voucher").set(as(sales))).status).toBe(403);
    expect((await api().get("/api/documents/daily-attendance").set(as(fin))).status).toBe(403);
    expect((await api().get("/api/documents/daily-attendance").set(as(admin))).status).toBe(200);
    expect((await api().get("/api/documents/nonsense").set(as(admin))).status).toBe(404);
  });
});

describe("document conversion", () => {
  it("turns an approved quotation into a draft customer order with the same lines, and links them", async () => {
    const sales = await makeUser("sales"), mgmt = await makeUser("management"), proc = await makeUser("procurement");
    const lines = [{ description: "Rice 25kg", unit: "SACK", qty: 4, unit_price: 1200 }];
    const q = (await api().post("/api/documents/quotation").set(as(sales)).send({ doc_date: "2030-02-01", party: "Metro Grocers", lines, details: { terms: "30 days" } })).body;
    expect((await api().post(`/api/documents/quotation/${q.id}/convert`).set(as(sales)).send({ to: "customer-order" })).status).toBe(409); // not approved yet
    await api().post(`/api/documents/quotation/${q.id}/approve`).set(as(mgmt));
    expect((await api().post(`/api/documents/quotation/${q.id}/convert`).set(as(sales)).send({ to: "customer-order" }).then((r) => r.status))).toBe(201);
    expect((await api().post(`/api/documents/quotation/${q.id}/convert`).set(as(proc)).send({ to: "customer-order" })).status).toBe(403);
    expect((await api().post(`/api/documents/quotation/${q.id}/convert`).set(as(sales)).send({ to: "deposit" })).status).toBe(400);
    const list = await api().get("/api/documents/customer-order").set(as(sales));
    const co = list.body.items.find((d: any) => d.source_no === q.doc_no);
    expect(co.status).toBe("DRAFT"); expect(co.party).toBe("Metro Grocers"); expect(co.amount).toBe(4800); expect(co.lines[0].qty).toBe(4);
    const back = await api().get("/api/documents/quotation").set(as(sales));
    expect(back.body.items.find((d: any) => d.id === q.id).children[0].doc_no).toBe(co.doc_no);
  });
});

describe("sales overview and reports", () => {
  it("returns chart data to sales, management and finance only", async () => {
    const roles = ["sales", "management", "finance", "admin", "warehouse", "procurement", "logistics"] as const;
    for (const r of roles) {
      const res = await api().get("/api/reports/sales-overview").set(as(await makeUser(r)));
      expect(res.status === 200, `${r} -> ${res.status}`).toBe(["sales", "management", "finance", "admin"].includes(r));
    }
    const body = (await api().get("/api/reports/sales-overview").set(as(await makeUser("finance")))).body;
    for (const k of ["year", "month", "day", "salesman", "customers", "vendorDues", "deposits", "checksOnHand"]) expect(Array.isArray(body[k]), k).toBe(true);
  });

  it("serves the finance reports to finance and management only", async () => {
    const fin = await makeUser("finance"), sales = await makeUser("sales");
    for (const url of ["/api/reports/sales-by-customer", "/api/reports/stock-valuation", "/api/reports/document-register"]) {
      expect((await api().get(url).set(as(fin))).status, url).toBe(200);
      expect((await api().get(url).set(as(sales))).status, url).toBe(403);
    }
    expect((await api().get("/api/reports/document-register?type=nonsense").set(as(fin))).body.rows).toEqual([]);
  });
});
