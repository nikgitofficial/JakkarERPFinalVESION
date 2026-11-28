import { describe, expect, it } from "vitest";
import { api, makeUser, pool } from "../helpers/app";

const cookiesOf = (res: any): string[] => (res.headers["set-cookie"] as unknown as string[] | undefined) ?? [];
const jar = (res: any) => cookiesOf(res).map((c) => c.split(";")[0]).join("; ");

describe("auth", () => {
  it("signs in, reads the profile, rotates the refresh token and signs out", async () => {
    const u = await makeUser("sales");
    const login = await api().post("/api/auth/login").send({ email: u.email, password: "Passw0rd!Passw0rd" });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ email: u.email, role: "sales" });
    expect(cookiesOf(login).some((c) => c.startsWith("yuna_at=") && /HttpOnly/i.test(c))).toBe(true);
    expect(cookiesOf(login).some((c) => c.startsWith("yuna_rt=") && /HttpOnly/i.test(c))).toBe(true);

    const me = await api().get("/api/auth/me").set("Cookie", jar(login));
    expect(me.status).toBe(200);

    const refreshed = await api().post("/api/auth/refresh").set("Cookie", jar(login));
    expect(refreshed.status).toBe(200);

    // replaying the old refresh token is treated as theft and ends every session
    const replay = await api().post("/api/auth/refresh").set("Cookie", jar(login));
    expect(replay.status).toBe(401);
    const afterReplay = await api().post("/api/auth/refresh").set("Cookie", jar(refreshed));
    expect(afterReplay.status).toBe(401);
  });

  it("refuses a wrong password and an unknown email the same way", async () => {
    const u = await makeUser("sales");
    const wrong = await api().post("/api/auth/login").send({ email: u.email, password: "nope-nope-nope" });
    const unknown = await api().post("/api/auth/login").send({ email: "nobody@test.local", password: "nope-nope-nope" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toBe(unknown.body.error);
  });

  it("a deactivated account can't sign in", async () => {
    const u = await makeUser("sales");
    await pool.query("update users set is_active = false where id = $1", [u.id]);
    const res = await api().post("/api/auth/login").send({ email: u.email, password: "Passw0rd!Passw0rd" });
    expect(res.status).toBe(403);
  });

  it("rejects a tampered or missing token", async () => {
    expect((await api().get("/api/auth/me").set("Cookie", "yuna_at=garbage")).status).toBe(401);
    expect((await api().get("/api/auth/me")).status).toBe(401);
  });

  it("changing the password signs every session out", async () => {
    const u = await makeUser("sales");
    const login = await api().post("/api/auth/login").send({ email: u.email, password: "Passw0rd!Passw0rd" });
    const res = await api().post("/api/auth/change-password").set("Cookie", jar(login)).send({ currentPassword: "Passw0rd!Passw0rd", newPassword: "AnotherLongOne123" });
    expect(res.status).toBe(200);
    expect((await api().post("/api/auth/refresh").set("Cookie", jar(login))).status).toBe(401);
    expect((await api().post("/api/auth/login").send({ email: u.email, password: "AnotherLongOne123" })).status).toBe(200);
  });
});
