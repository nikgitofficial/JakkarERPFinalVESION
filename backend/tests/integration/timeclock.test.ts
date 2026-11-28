import { beforeEach, describe, expect, it } from "vitest";
import { api, as, makeUser, pool } from "../helpers/app";
import { resetPinLocks } from "../../src/routes/timeclock";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
// A tiny valid-looking JPEG: the server only checks the first bytes and the size.
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]).toString("base64");
const mk = async (hr: any, o: Record<string, unknown> = {}) => ok(await api().post("/api/hr/employees").set(as(hr)).send({
  lastName: "Clock", firstName: "Cora", birthdate: "1990-01-01", sex: "FEMALE", dateHired: "2026-01-05", payType: "MONTHLY", basicRate: 26000, ...o }), 201, "employee");
const device = async (hr: any) => ok(await api().post("/api/hr/timeclock/devices").set(as(hr)).send({ name: "Front desk phone" }), 201, "device");
const dk = (k: string) => ({ "x-device-key": k });
const setPin = async (hr: any, id: string, pin?: string) => ok(await api().put(`/api/hr/employees/${id}/pin`).set(as(hr)).send(pin ? { pin } : {}), 200, "pin").pin as string;
const punch = async (key: string, pin: string, expectKind?: string) => {
  const i = ok(await api().post("/api/timeclock/identify").set(dk(key)).send({ pin }), 200, "identify");
  if (expectKind) expect(i.kind).toBe(expectKind);
  return api().post("/api/timeclock/punch").set(dk(key)).send({ ticket: i.ticket, photo: jpeg });
};

describe("time clock", () => {
  beforeEach(() => resetPinLocks());

  it("HR sets a PIN (shown once, never returned again) and registers a phone", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr);
    const pin = await setPin(hr, e.id);
    expect(pin).toMatch(/^\d{6}$/);
    const d = ok(await api().get(`/api/hr/employees/${e.id}`).set(as(hr)), 200, "detail");
    expect(d.employee.has_pin).toBe(true); expect(JSON.stringify(d)).not.toContain("pin_hash");
    const other = await mk(hr, { firstName: "Other" });
    await api().put(`/api/hr/employees/${other.id}/pin`).set(as(hr)).send({ pin }).expect(409);      // duplicate PIN
    await api().put(`/api/hr/employees/${other.id}/pin`).set(as(hr)).send({ pin: "12" }).expect(400);
    const dev = await device(hr); expect(dev.key).toMatch(/^JTC-/);
    const list = ok(await api().get("/api/hr/timeclock/devices").set(as(hr)), 200, "devices");
    expect(JSON.stringify(list)).not.toContain(dev.key);
    await api().put(`/api/hr/employees/${e.id}/pin`).set(as(await makeUser("management"))).send({}).expect(403);
  });

  it("IN then OUT with photos writes attendance; a second tap within a minute is held", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr); const pin = await setPin(hr, e.id); const dev = await device(hr);
    const a = ok(await punch(dev.key, pin, "IN"), 201, "in");
    expect(a.kind).toBe("IN"); expect(a.name).toBe("Cora");
    const logs = ok(await api().get("/api/hr/time-logs").set(as(hr)), 200, "logs");
    const mine = logs.items.filter((l: any) => l.employee_id === e.id);
    expect(mine).toHaveLength(1); expect(mine[0].photo).toBeTruthy(); expect(logs.clockedIn.some((c: any) => c.employee_id === e.id)).toBe(true);
    const img = await api().get(mine[0].photo).set(as(hr)); expect(img.status).toBe(200); expect(img.headers["content-type"]).toContain("image/jpeg");
    await api().get(mine[0].photo).set(as(await makeUser("finance"))).expect(403);
    const dup = await api().post("/api/timeclock/identify").set(dk(dev.key)).send({ pin }); expect(dup.status).toBe(409); expect(dup.body.error).toMatch(/already punched in/i);
    await pool.query("update time_logs set logged_at = logged_at - interval '2 minutes' where employee_id = $1", [e.id]);
    const out = ok(await punch(dev.key, pin, "OUT"), 201, "out"); expect(out.kind).toBe("OUT");
    const att = (await pool.query("select status, time_in, time_out, remarks from attendance where employee_id = $1", [e.id])).rows[0];
    expect(att.status).toBe("PRESENT"); expect(att.time_in).toBeTruthy(); expect(att.time_out).toBeTruthy(); expect(att.remarks).toBe("Time clock");
    const again = (await pool.query("select count(*)::int as n from time_logs where employee_id = $1", [e.id])).rows[0].n; expect(again).toBe(2);
  });

  it("rejects wrong PINs, locks the phone after five, and refuses unknown or switched-off phones", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr); const pin = await setPin(hr, e.id); const dev = await device(hr);
    await api().post("/api/timeclock/identify").send({ pin }).expect(401);                           // no device key
    await api().post("/api/timeclock/identify").set(dk("JTC-nope")).send({ pin }).expect(401);
    await api().post("/api/timeclock/identify").set(dk(dev.key)).send({ pin: "12" }).expect(400);
    const wrong = pin === "000001" ? "000002" : "000001";
    for (let i = 0; i < 5; i++) await api().post("/api/timeclock/identify").set(dk(dev.key)).send({ pin: wrong }).expect(401);
    await api().post("/api/timeclock/identify").set(dk(dev.key)).send({ pin }).expect(429);          // locked, even for the right PIN
    resetPinLocks();
    ok(await api().post("/api/timeclock/identify").set(dk(dev.key)).send({ pin }), 200, "ok again");
    ok(await api().patch(`/api/hr/timeclock/devices/${dev.id}`).set(as(hr)).send({ isActive: false }), 200, "off");
    await api().post("/api/timeclock/identify").set(dk(dev.key)).send({ pin }).expect(401);
  });

  it("checks the photo and the ticket", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr); const pin = await setPin(hr, e.id); const dev = await device(hr);
    const i = ok(await api().post("/api/timeclock/identify").set(dk(dev.key)).send({ pin }), 200, "identify");
    await api().post("/api/timeclock/punch").set(dk(dev.key)).send({ ticket: i.ticket, photo: Buffer.alloc(500, 1).toString("base64") }).expect(400);   // not a JPEG
    await api().post("/api/timeclock/punch").set(dk(dev.key)).send({ ticket: i.ticket + "x", photo: jpeg }).expect(401);
    const dev2 = await device(hr);
    await api().post("/api/timeclock/punch").set(dk(dev2.key)).send({ ticket: i.ticket, photo: jpeg }).expect(401);        // ticket belongs to another phone
    ok(await api().post("/api/timeclock/punch").set(dk(dev.key)).send({ ticket: i.ticket, photo: jpeg }), 201, "punch");
    await api().post("/api/timeclock/punch").set(dk(dev.key)).send({ ticket: i.ticket, photo: jpeg }).expect(200);          // replay inside a minute: no second punch
    expect((await pool.query("select count(*)::int as n from time_logs where employee_id = $1", [e.id])).rows[0].n).toBe(1);
  });

  it("an approved leave day or a paid day keeps the log but not the attendance", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr); const pin = await setPin(hr, e.id); const dev = await device(hr);
    const today = (await pool.query("select (now() at time zone 'Asia/Manila')::date::text as d")).rows[0].d;
    await pool.query("insert into attendance (employee_id, work_date, status, remarks) values ($1,$2,'LEAVE_PAID','manual leave')", [e.id, today]);
    await pool.query("update attendance set leave_request_id = null where employee_id = $1", [e.id]);
    // an ordinary row stays editable; make it a real leave row by status
    const r = ok(await punch(dev.key, pin, "IN"), 201, "in");
    expect(r.applied).toBe(false); expect(r.note).toMatch(/leave/i);
    const att = (await pool.query("select status from attendance where employee_id = $1", [e.id])).rows[0]; expect(att.status).toBe("LEAVE_PAID");
  });

  it("a separated employee cannot punch and PIN removal works", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr); const pin = await setPin(hr, e.id); const dev = await device(hr);
    ok(await api().post(`/api/hr/employees/${e.id}/separate`).set(as(hr)).send({ status: "RESIGNED", separationDate: "2026-02-01" }), 200, "separate");
    await api().post("/api/timeclock/identify").set(dk(dev.key)).send({ pin }).expect(403);
    const e2 = await mk(hr, { firstName: "Dee" }); const p2 = await setPin(hr, e2.id);
    ok(await api().delete(`/api/hr/employees/${e2.id}/pin`).set(as(hr)), 200, "remove");
    await api().post("/api/timeclock/identify").set(dk(dev.key)).send({ pin: p2 }).expect(401);
  });
});
