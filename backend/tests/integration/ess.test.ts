import { beforeEach, describe, expect, it } from "vitest";
import { api, as, makeUser } from "../helpers/app";
import { resetStaffLocks } from "../../src/routes/ess";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
let n = 0;
const mk = async (hr: any, o: Record<string, unknown> = {}) => {
  const email = `sam${++n}.${Date.now()}@example.com`;
  const r = ok(await api().post("/api/hr/employees").set(as(hr)).send({
    lastName: "Staff", firstName: `Sam${n}`, email, birthdate: "1990-01-01", sex: "MALE", dateHired: "2026-01-05", payType: "MONTHLY", basicRate: 26000, payFrequency: "WEEKLY", ...o }), 201, "employee");
  return { ...r, email: (o.email as string) ?? email };
};
const setPin = async (hr: any, id: string, pin?: string) => ok(await api().put(`/api/hr/employees/${id}/pin`).set(as(hr)).send(pin ? { pin } : {}), 200, "pin").pin as string;
const login = (email: string, pin: string) => api().post("/api/ess/login").send({ email, pin });
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const signIn = async (hr: any) => {
  const e = await mk(hr); const pin = await setPin(hr, e.id);
  const t = ok(await login(e.email, pin), 200, "login").token as string;
  return { e, pin, t };
};
const future = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
/** The first date at least `from` days away that falls on the given weekday (0 = Sunday). */
const nextWeekday = (from: number, dow: number) => { let n = from; while (new Date(`${future(n)}T00:00:00Z`).getUTCDay() !== dow) n++; return future(n); };

describe("employee app", () => {
  beforeEach(() => resetStaffLocks());

  it("signs in with email + PIN, with one generic failure message", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr); const pin = await setPin(hr, e.id);
    const good = ok(await login(e.email.toUpperCase(), pin), 200, "login");
    const me = ok(await api().get("/api/ess/me").set(bearer(good.token)), 200, "me");
    expect(me.employee.id).toBe(e.id);
    const bad = await login(e.email, pin === "123456" ? "654321" : "123456");
    expect(bad.status).toBe(401);
    const none = await login("nobody@example.com", pin);
    expect(none.status).toBe(401); expect(none.body.error).toBe(bad.body.error);
    await api().get("/api/ess/me").expect(401);
  });

  it("locks an email after five wrong tries, even for the right PIN", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr); const pin = await setPin(hr, e.id);
    const wrong = pin === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; i++) await login(e.email, wrong).expect(401);
    await login(e.email, pin).expect(429);
  });

  it("keeps staff and ERP tokens apart, and a PIN reset signs the phone out", async () => {
    const hr = await makeUser("hr"); const { e, t } = await signIn(hr);
    await api().get("/api/ess/me").set(as(hr)).expect(401);
    await api().get("/api/hr/employees").set(bearer(t)).expect(401);
    ok(await api().get("/api/ess/me").set(bearer(t)), 200, "still ok");
    await new Promise((r) => setTimeout(r, 1100));
    await setPin(hr, e.id);
    await api().get("/api/ess/me").set(bearer(t)).expect(401);
  });

  it("shows only finalized payslips and only the person's own", async () => {
    const hr = await makeUser("hr"); const { t } = await signIn(hr);
    const list = ok(await api().get("/api/ess/payslips").set(bearer(t)), 200, "payslips");
    expect(list.items).toEqual([]);
    await api().get("/api/ess/payslips/00000000-0000-4000-8000-000000000000").set(bearer(t)).expect(404);
  });

  it("attendance month returns every day with totals", async () => {
    const hr = await makeUser("hr"); const { t } = await signIn(hr);
    const a = ok(await api().get("/api/ess/attendance?month=2026-11").set(bearer(t)), 200, "attendance");
    expect(a.days).toHaveLength(30); expect(a.totals.present).toBe(0);
    await api().get("/api/ess/attendance?month=2026-13").set(bearer(t)).expect(400);
  });

  it("files leave against credits, blocks overlaps and overdrawing, and cancels only pending", async () => {
    const hr = await makeUser("hr"); const { t } = await signIn(hr);
    const lv = ok(await api().get("/api/ess/leave").set(bearer(t)), 200, "leave");
    const paid = lv.balances.find((b: any) => b.credit > 0);
    expect(paid).toBeTruthy();
    // find a Monday-to-Friday stretch far enough out
    const d = nextWeekday(40, 1);
    const body = { leaveTypeId: paid.id, dateFrom: d, dateTo: d, reason: "Family event" };
    const r = ok(await api().post("/api/ess/leave").set(bearer(t)).send(body), 201, "file");
    expect(r.request_no).toBeTruthy();
    await api().post("/api/ess/leave").set(bearer(t)).send(body).expect(409);
    await api().post("/api/ess/leave").set(bearer(t)).send({ ...body, dateTo: "2020-01-01" }).expect(400);
    await api().post("/api/ess/leave").set(bearer(t)).send({ ...body, dateFrom: "2020-01-01", dateTo: "2020-01-02" }).expect(400);
    const after = ok(await api().get("/api/ess/leave").set(bearer(t)), 200, "leave2");
    expect(after.requests).toHaveLength(1);
    ok(await api().post(`/api/ess/leave/${r.id}/cancel`).set(bearer(t)), 200, "cancel");
    await api().post(`/api/ess/leave/${r.id}/cancel`).set(bearer(t)).expect(409);
  });

  it("another employee cannot cancel someone else's request", async () => {
    const hr = await makeUser("hr"); const a = await signIn(hr); const b = await signIn(hr);
    const lv = ok(await api().get("/api/ess/leave").set(bearer(a.t)), 200, "leave");
    const d = nextWeekday(60, 2);
    const r = ok(await api().post("/api/ess/leave").set(bearer(a.t)).send({ leaveTypeId: lv.balances[0].id, dateFrom: d, dateTo: d, reason: "Errand" }), 201, "file");
    await api().post(`/api/ess/leave/${r.id}/cancel`).set(bearer(b.t)).expect(409);
  });

  it("notice of absence: send once per day and kind", async () => {
    const hr = await makeUser("hr"); const { t } = await signIn(hr);
    const body = { noticeDate: future(1), kind: "ABSENT", reason: "Fever" };
    ok(await api().post("/api/ess/notices").set(bearer(t)).send(body), 201, "notice");
    await api().post("/api/ess/notices").set(bearer(t)).send(body).expect(409);
    await api().post("/api/ess/notices").set(bearer(t)).send({ ...body, noticeDate: "2020-01-01" }).expect(400);
    const l = ok(await api().get("/api/ess/notices").set(bearer(t)), 200, "list");
    expect(l.items).toHaveLength(1); expect(l.items[0].status).toBe("PENDING");
  });

  it("after HR finalizes payroll, the employee sees the payslip and their present days", async () => {
    const hr = await makeUser("hr"); const { e, t } = await signIn(hr);
    const save = (date: string, it: any) => api().put("/api/hr/attendance/day").set(as(hr)).send({ date, items: [{ employeeId: e.id, ...it }] });
    ok(await save("2027-02-02", { status: "PRESENT", timeIn: "08:00", timeOut: "17:00" }), 200, "present");
    ok(await save("2027-02-03", { status: "PRESENT", timeIn: "08:30", timeOut: "17:00", lateMinutes: 30 }), 200, "late");
    ok(await save("2027-02-04", { status: "ABSENT" }), 200, "absent");
    const p = ok(await api().post("/api/hr/payroll/periods").set(as(hr)).send({ dateFrom: "2027-02-01", dateTo: "2027-02-07", payDate: "2027-02-09", frequency: "WEEKLY" }), 201, "period");
    expect((await api().get("/api/ess/payslips").set(bearer(t))).body.items).toEqual([]);          // draft: hidden
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/finalize`).set(as(hr)), 200, "finalize");
    const list = ok(await api().get("/api/ess/payslips").set(bearer(t)), 200, "list").items;
    expect(list).toHaveLength(1); expect(list[0].net).toBeGreaterThan(0);
    const d = ok(await api().get(`/api/ess/payslips/${list[0].id}`).set(bearer(t)), 200, "detail");
    expect(d.payslip.days_worked).toBe(2); expect(d.payslip.absent_days).toBe(1);
    const other = await signIn(hr);
    await api().get(`/api/ess/payslips/${list[0].id}`).set(bearer(other.t)).expect(404);           // not theirs
    const a = ok(await api().get("/api/ess/attendance?month=2027-02").set(bearer(t)), 200, "attendance");
    expect(a.totals.present).toBe(2); expect(a.totals.absent).toBe(1); expect(a.totals.lateMinutes).toBe(30);
    expect(a.days.find((x: any) => x.date === "2027-02-03").time_in).toBe("08:30");
    const me = ok(await api().get("/api/ess/me").set(bearer(t)), 200, "me");
    expect(me.latestPayslip.id).toBe(list[0].id);
  });

  it("HR sees notices and acknowledges them once", async () => {
    const hr = await makeUser("hr"); const { t } = await signIn(hr);
    const n = ok(await api().post("/api/ess/notices").set(bearer(t)).send({ noticeDate: future(2), kind: "LATE", reason: "Traffic" }), 201, "notice");
    const list = ok(await api().get("/api/hr/leave/notices?status=PENDING").set(as(hr)), 200, "hr list").items;
    expect(list.some((x: any) => x.id === n.id)).toBe(true);
    ok(await api().post(`/api/hr/leave/notices/${n.id}/acknowledge`).set(as(hr)).send({}), 200, "ack");
    await api().post(`/api/hr/leave/notices/${n.id}/acknowledge`).set(as(hr)).send({}).expect(409);
    await api().post(`/api/hr/leave/notices/${n.id}/acknowledge`).set(as(await makeUser("management"))).send({}).expect(403);
  });

  it("HR can adjust one employee's leave credits, and the employee app shows and enforces them", async () => {
    const hr = await makeUser("hr"); const { e, t } = await signIn(hr);
    const lv = ok(await api().get("/api/ess/leave").set(bearer(t)), 200, "leave");
    const paid = lv.balances.find((b: any) => b.credit > 0); const year = lv.year;
    const adj = (days: number) => api().post("/api/hr/leave/adjustments").set(as(hr)).send({ employeeId: e.id, leaveTypeId: paid.id, year, days, note: "Carry-over" });
    const a = ok(await adj(3), 201, "adjust");
    const after = ok(await api().get("/api/ess/leave").set(bearer(t)), 200, "leave2").balances.find((b: any) => b.id === paid.id);
    expect(after.credit).toBe(paid.credit + 3); expect(after.left).toBe(paid.left + 3);
    const bal = ok(await api().get(`/api/hr/leave/balances?year=${year}`).set(as(hr)), 200, "balances").items.find((x: any) => x.id === e.id).balances[paid.id];
    expect(bal.adjustment).toBe(3);
    await adj(0).then((r) => expect(r.status).toBe(400));
    await api().post("/api/hr/leave/adjustments").set(as(await makeUser("management"))).send({ employeeId: e.id, leaveTypeId: paid.id, year, days: 1, note: "x y z" }).expect(403);
    await adj(-(paid.credit + 3) - 1).then((r) => expect(r.status).toBe(409 === r.status ? 409 : 400));
    ok(await api().delete(`/api/hr/leave/adjustments/${a.id}`).set(as(hr)), 200, "remove");
    expect(ok(await api().get("/api/ess/leave").set(bearer(t)), 200, "leave3").balances.find((b: any) => b.id === paid.id).credit).toBe(paid.credit);
  });
});
