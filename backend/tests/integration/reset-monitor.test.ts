import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool } from "../helpers/app";
import { captureError } from "../../src/services/monitor";

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

describe("password reset by email", () => {
  it("answers the same for unknown emails, and a real token works exactly once", async () => {
    const u = await makeUser("sales");
    const a = await api().post("/api/auth/forgot").send({ email: "nobody@nowhere.test" }).expect(200);
    const b = await api().post("/api/auth/forgot").send({ email: u.email }).expect(200);
    expect(b.body).toEqual(a.body);
    const { rows } = await pool.query("select id from password_resets where user_id = $1 and used_at is null", [u.id]);
    expect(rows).toHaveLength(1);
    const token = crypto.randomBytes(32).toString("hex");                       // we can't read the emailed one, so plant a known token
    await pool.query("update password_resets set used_at = now() where user_id = $1", [u.id]);
    await pool.query("insert into password_resets (user_id, token_hash, expires_at) values ($1,$2, now() + interval '1 hour')", [u.id, sha(token)]);
    await api().post("/api/auth/reset").send({ token, password: "short" }).expect(400);
    await api().post("/api/auth/reset").send({ token, password: "A-brand-new-pass-1" }).expect(200);
    await api().post("/api/auth/reset").send({ token, password: "Another-new-pass-2" }).expect(400);      // used
    await api().post("/api/auth/login").send({ email: u.email, password: "A-brand-new-pass-1" }).expect(200);
    await api().post("/api/auth/login").send({ email: u.email, password: "Passw0rd!Passw0rd" }).expect(401);
  });

  it("an expired token is refused", async () => {
    const u = await makeUser("sales"); const token = crypto.randomBytes(32).toString("hex");
    await pool.query("insert into password_resets (user_id, token_hash, expires_at) values ($1,$2, now() - interval '1 minute')", [u.id, sha(token)]);
    await api().post("/api/auth/reset").send({ token, password: "A-brand-new-pass-1" }).expect(400);
  });
});

describe("error monitoring", () => {
  it("groups repeats, shows them to admins only, and a resolved error returns when it happens again", async () => {
    const admin = await makeUser("admin");
    const err = new Error("Boom in test " + Date.now());
    await captureError(err, { method: "GET", path: "/api/x/123e4567-e89b-12d3-a456-426614174000" }, true);
    await captureError(err, { method: "GET", path: "/api/x/123e4567-e89b-12d3-a456-426614174111" }, true);
    const list = (await api().get("/api/admin/errors").set(as(admin)).expect(200)).body.items;
    const e = list.find((x: any) => x.message === err.message);
    expect(e.occurrences).toBe(2); expect(e.path).toBe("/api/x/:id");
    await api().get("/api/admin/errors").set(as(await makeUser("hr"))).expect(403);
    await api().post(`/api/admin/errors/${e.id}/resolve`).set(as(admin)).expect(200);
    expect((await api().get("/api/admin/errors").set(as(admin))).body.items.some((x: any) => x.id === e.id)).toBe(false);
    await captureError(err, { method: "GET", path: "/api/x/123e4567-e89b-12d3-a456-426614174222" }, true);
    expect((await api().get("/api/admin/errors").set(as(admin))).body.items.some((x: any) => x.id === e.id)).toBe(true);
  });
});
