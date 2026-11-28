import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool, uniq } from "../helpers/app";
import { approvedOrder, dispatchedTrip, makeWorld, stockAt } from "../helpers/world";

describe("hardening", () => {
  it("answers health checks and echoes a request id", async () => {
    const res = await api().get("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBeTruthy();
    const mine = await api().get("/api/health").set("X-Request-Id", "abc12345-trace");
    expect(mine.headers["x-request-id"]).toBe("abc12345-trace");
    const evil = await api().get("/api/health").set("X-Request-Id", "bad id with spaces!");
    expect(evil.headers["x-request-id"]).not.toBe("bad id with spaces!");
  });

  it("puts the request id in error bodies", async () => {
    const res = await api().get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body.requestId).toBe(res.headers["x-request-id"]);
  });

  it("a malformed id is a 400 everywhere, never a 500", async () => {
    const admin = await makeUser("admin");
    const h = as(admin);
    for (const [method, url] of [
      ["patch", "/api/products/xyz"], ["patch", "/api/suppliers/xyz"], ["patch", "/api/users/xyz"],
      ["get", "/api/warehouse/loading/xyz"], ["post", "/api/warehouse/loading/xyz/start"],
      ["get", "/api/invoices/xyz"], ["get", "/api/credit-notes/xyz"], ["get", "/api/returns/xyz"],
      ["get", "/api/reconciliation/trips/xyz"], ["get", "/api/collections/receivables/xyz"],
    ] as const) {
      const res = await (api() as any)[method](url).set(h).send({});
      expect(res.status, `${method} ${url}`).toBe(400);
    }
  });

  it("rejects invalid JSON with 400", async () => {
    const admin = await makeUser("admin");
    const res = await api().post("/api/products").set(as(admin)).set("Content-Type", "application/json").send("{not json");
    expect(res.status).toBe(400);
  });

  it("PATCH can clear optional fields on products and suppliers", async () => {
    const admin = await makeUser("admin");
    const h = as(admin);
    const sku = uniq("PC");
    const p = await api().post("/api/products").set(h).send({ sku, name: "Clearable", category: "Snacks", pcs_per_pack: 1, packs_per_box: 1 });
    expect(p.status).toBe(201);
    expect((await api().patch(`/api/products/${p.body.id}`).set(h).send({ category: "" })).status).toBe(200);
    expect((await pool.query("select category, name from products where id = $1", [p.body.id])).rows[0]).toEqual({ category: null, name: "Clearable" });
    expect((await api().patch(`/api/products/${p.body.id}`).set(h).send({})).status).toBe(400);

    const s = await api().post("/api/suppliers").set(h).send({ code: uniq("S"), name: "Sup", contact_name: "Ana", phone: "123" });
    expect(s.status).toBe(201);
    expect((await api().patch(`/api/suppliers/${s.body.id}`).set(h).send({ contact_name: null })).status).toBe(200);
    const row = (await pool.query("select contact_name, phone from suppliers where id = $1", [s.body.id])).rows[0];
    expect(row).toEqual({ contact_name: null, phone: "123" });
  });

  it("load numbers stay unique when loads are confirmed at the same moment", async () => {
    const worlds = await Promise.all([makeWorld(5), makeWorld(5), makeWorld(5), makeWorld(5)]);
    const trips: string[] = [];
    for (const w of worlds) {
      const so = await approvedOrder(w, 1);
      const h = as(w.admin);
      const t = await api().post("/api/logistics/trips").set(h).send({ routeId: w.routeId, tripDate: "2032-05-05", vehicleId: w.vehicleId, driverName: "D", orderIds: [so] });
      await api().post(`/api/logistics/trips/${t.body.id}/release`).set(h);
      await api().post(`/api/warehouse/loading/${t.body.id}/start`).set(h);
      trips.push(t.body.id);
    }
    const results = await Promise.all(worlds.map((w, i) =>
      api().post(`/api/warehouse/loading/${trips[i]}/confirm`).set(as(w.admin)).send({ lines: [{ productId: w.productId, unit: "BOX", qty: 1 }] })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(new Set(results.map((r) => r.body.load_no)).size).toBe(4);
  });

  it("opposite transfers at the same time never deadlock", async () => {
    const w = await makeWorld(10); // 1,200 PCS in the warehouse
    const h = as(w.admin);
    await api().post("/api/inventory/transfer").set(h).send({ productId: w.productId, fromLocationId: w.warehouseId, toLocationId: w.vehicleId, unit: "BOX", qty: 5 });
    const calls = Array.from({ length: 24 }, (_, i) => i % 2
      ? api().post("/api/inventory/transfer").set(h).send({ productId: w.productId, fromLocationId: w.warehouseId, toLocationId: w.vehicleId, unit: "PACK", qty: 1 })
      : api().post("/api/inventory/transfer").set(h).send({ productId: w.productId, fromLocationId: w.vehicleId, toLocationId: w.warehouseId, unit: "PACK", qty: 1 }));
    const res = await Promise.all(calls);
    expect(res.filter((r) => r.status >= 500)).toEqual([]);
    expect((await stockAt(w.productId, w.warehouseId)) + (await stockAt(w.productId, w.vehicleId))).toBe(1200);
  });

  it("transfers need two different locations", async () => {
    const w = await makeWorld(1);
    const res = await api().post("/api/inventory/transfer").set(as(w.admin)).send({ productId: w.productId, fromLocationId: w.warehouseId, toLocationId: w.warehouseId, unit: "PCS", qty: 1 });
    expect(res.status).toBe(400);
  });

  it("loading a trip that is not in LOADING is refused", async () => {
    const w = await makeWorld(3);
    const so = await approvedOrder(w, 1);
    const trip = await dispatchedTrip(w, [so], 1);
    const res = await api().post(`/api/warehouse/loading/${trip}/confirm`).set(as(w.admin)).send({ lines: [{ productId: w.productId, unit: "BOX", qty: 1 }] });
    expect(res.status).toBe(409);
  });

  it("audit rows can't be changed or removed", async () => {
    const admin = await makeUser("admin");
    await api().post("/api/users").set(as(admin)).send({ email: `${uniq("a")}@test.local`, name: "Audited", role: "sales", password: "LongEnough123" });
    await expect(pool.query("delete from audit_log")).rejects.toThrow(/append-only/);
    await expect(pool.query("update audit_log set summary = 'x'")).rejects.toThrow(/append-only/);
  });

  it("audit records user changes and the admin can browse them with filters", async () => {
    const admin = await makeUser("admin");
    const email = `${uniq("a")}@test.local`;
    const created = await api().post("/api/users").set(as(admin)).send({ email, name: "Audited Person", role: "sales", password: "LongEnough123" });
    expect(created.status).toBe(201);
    const res = await api().get(`/api/audit?entityType=user&search=${encodeURIComponent(email.split("@")[0].toLowerCase())}`).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ action: "user.create", entity_type: "user", entity_id: created.body.id });
    expect(JSON.stringify(res.body.items[0].data)).not.toMatch(/password/i);
    expect(res.body.entity_types).toContain("user");
    expect((await api().get("/api/audit?from=nonsense").set(as(admin))).status).toBe(400);
  });

  it("an expired refresh token is removed by the maintenance job", async () => {
    const { purgeRefreshTokens } = await import("../../src/jobs/maintenance");
    const u = await makeUser("sales");
    await pool.query("insert into refresh_tokens (user_id, token_hash, expires_at) values ($1,$2, now() - interval '3 days')", [u.id, uniq("h")]);
    await pool.query("insert into refresh_tokens (user_id, token_hash, expires_at) values ($1,$2, now() + interval '3 days')", [u.id, uniq("h")]);
    expect(await purgeRefreshTokens()).toBeGreaterThanOrEqual(1);
    const { rows } = await pool.query("select count(*)::int as n from refresh_tokens where user_id = $1", [u.id]);
    expect(rows[0].n).toBe(1);
  });
});
