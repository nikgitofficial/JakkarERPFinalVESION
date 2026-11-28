import { describe, expect, it } from "vitest";
import { api, as, makeUser } from "../helpers/app";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
let n = 0;
const mk = async (hr: any) => ok(await api().post("/api/hr/employees").set(as(hr)).send({
  lastName: "Edit", firstName: `Ed${++n}`, birthdate: "1990-01-01", sex: "MALE", dateHired: "2026-01-05", payType: "MONTHLY", basicRate: 26000, payFrequency: "WEEKLY" }), 201, "employee");
const day = async (hr: any, id: string, date: string) => ok(await api().get(`/api/hr/attendance/day?date=${date}`).set(as(hr)), 200, "day").items.find((x: any) => x.employee_id === id);

describe("editing time logs", () => {
  it("adds, corrects and deletes punches, and attendance follows", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr); const d = "2026-03-10";
    await api().post("/api/hr/time-logs").set(as(hr)).send({ employeeId: e.id, kind: "IN", at: `${d} 08:00`, note: "x" }).expect(400);            // reason too short
    const inn = ok(await api().post("/api/hr/time-logs").set(as(hr)).send({ employeeId: e.id, kind: "IN", at: `${d} 08:30`, note: "Forgot to tap" }), 201, "in");
    expect(inn.synced).toBe(true);
    let a = await day(hr, e.id, d); expect(a.status).toBe("PRESENT"); expect(a.time_in.slice(0, 5)).toBe("08:30"); expect(a.late_minutes).toBe(0);                      // late is typed in by HR, not computed
    expect(a.suggest_late).toBeGreaterThan(0);          // but the logs suggest it
    expect(a.log_in).toBe("08:30");
    const out = ok(await api().post("/api/hr/time-logs").set(as(hr)).send({ employeeId: e.id, kind: "OUT", at: `${d} 17:00`, note: "Forgot to tap" }), 201, "out");
    a = await day(hr, e.id, d); expect(a.time_out.slice(0, 5)).toBe("17:00"); expect(a.worked_hours).toBeGreaterThan(0);
    ok(await api().put(`/api/hr/time-logs/${inn.id}`).set(as(hr)).send({ at: `${d} 08:00`, note: "Boss confirmed" }), 200, "edit");
    a = await day(hr, e.id, d); expect(a.time_in.slice(0, 5)).toBe("08:00"); expect(a.late_minutes).toBe(0);
    const logs = ok(await api().get(`/api/hr/time-logs?from=${d}&to=${d}&employeeId=${e.id}`).set(as(hr)), 200, "list").items;
    expect(logs).toHaveLength(2); expect(logs[0].manual).toBe(true);
    ok(await api().delete(`/api/hr/time-logs/${out.id}`).set(as(hr)), 200, "delete out");
    a = await day(hr, e.id, d); expect(a.time_out).toBeNull();
    const last = ok(await api().delete(`/api/hr/time-logs/${inn.id}`).set(as(hr)), 200, "delete in");
    expect(last.synced).toBe(false);                                                            // nothing left to rebuild from
    await api().post("/api/hr/time-logs").set(as(hr)).send({ employeeId: e.id, kind: "IN", at: "2999-01-01 08:00", note: "future" }).expect(400);
    await api().post("/api/hr/time-logs").set(as(await makeUser("management"))).send({ employeeId: e.id, kind: "IN", at: `${d} 08:00`, note: "nope nope" }).expect(403);
  });
});

describe("auto-fill from time logs", () => {
  it("sets late, undertime and absences for everyone at once, and respects what HR already decided", async () => {
    const hr = await makeUser("hr"); const a = await mk(hr), noClock = await mk(hr);
    const log = (kind: string, at: string) => api().post("/api/hr/time-logs").set(as(hr)).send({ employeeId: a.id, kind, at, note: "test log" }).then((r) => ok(r, 201, "log"));
    await log("IN", "2026-03-16 08:30"); await log("OUT", "2026-03-16 16:30");     // 30 min late, 30 min under
    await log("IN", "2026-03-17 08:00"); await log("OUT", "2026-03-17 17:00");     // on time
    // 18th: no logs at all -> absent. 21st is a Saturday on a 6-day week -> a workday too; 22nd (Sunday) is a rest day.
    const r = ok(await api().post("/api/hr/attendance/auto-fill").set(as(hr)).send({ from: "2026-03-16", to: "2026-03-22" }), 200, "autofill");
    expect(r.late).toBe(1); expect(r.undertime).toBe(1); expect(r.absent).toBe(4);                     // 18, 19, 20, 21
    const d16 = await day(hr, a.id, "2026-03-16"); expect(d16.late_minutes).toBe(30); expect(d16.undertime_minutes).toBe(30); expect(d16.worked_hours).toBe(8);
    expect((await day(hr, a.id, "2026-03-18")).status).toBe("ABSENT");
    expect((await day(hr, a.id, "2026-03-22")).status).toBeNull();                                      // rest day untouched
    expect((await day(hr, noClock.id, "2026-03-18")).status).toBeNull();                                // never uses the clock: not marked absent

    // HR changes the figure by hand; a second run keeps it unless asked to replace
    ok(await api().put("/api/hr/attendance/day").set(as(hr)).send({ date: "2026-03-16", items: [{ employeeId: a.id, status: "PRESENT", timeIn: "08:30", timeOut: "16:30", lateMinutes: 10, undertimeMinutes: 30 }] }), 200, "manual");
    ok(await api().post("/api/hr/attendance/auto-fill").set(as(hr)).send({ from: "2026-03-16", to: "2026-03-22" }), 200, "again");
    expect((await day(hr, a.id, "2026-03-16")).late_minutes).toBe(10);
    ok(await api().post("/api/hr/attendance/auto-fill").set(as(hr)).send({ from: "2026-03-16", to: "2026-03-22", overwrite: true }), 200, "replace");
    expect((await day(hr, a.id, "2026-03-16")).late_minutes).toBe(30);
    await api().post("/api/hr/attendance/auto-fill").set(as(await makeUser("management"))).send({ from: "2026-03-16", to: "2026-03-22" }).expect(403);
  });
});

describe("editing payroll runs", () => {
  it("removes and re-adds one payslip, keeps them out on recompute, and reopens a finalized run", async () => {
    const hr = await makeUser("hr"); const fin = await makeUser("finance"); const e = await mk(hr);
    const p = ok(await api().post("/api/hr/payroll/periods").set(as(hr)).send({ dateFrom: "2030-02-01", dateTo: "2030-02-07", payDate: "2030-02-09", frequency: "WEEKLY" }), 201, "period");
    const slips = async () => ok(await api().get(`/api/hr/payroll/periods/${p.id}`).set(as(hr)), 200, "detail").items;
    const mine = (await slips()).find((s: any) => s.employee_id === e.id); expect(mine).toBeTruthy();
    ok(await api().delete(`/api/hr/payroll/payslips/${mine.id}`).set(as(hr)).send({ reason: "Pay held" }), 200, "remove");
    expect((await slips()).some((s: any) => s.employee_id === e.id)).toBe(false);
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/recompute`).set(as(hr)).send({}), 200, "recompute");
    expect((await slips()).some((s: any) => s.employee_id === e.id)).toBe(false);                 // stays out
    expect(ok(await api().get(`/api/hr/payroll/periods/${p.id}/held`).set(as(hr)), 200, "held").items[0].reason).toBe("Pay held");
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/payslips`).set(as(hr)).send({ employeeId: e.id }), 201, "add back");
    expect((await slips()).some((s: any) => s.employee_id === e.id)).toBe(true);
    await api().post(`/api/hr/payroll/periods/${p.id}/reopen`).set(as(hr)).send({}).expect(409);    // still a draft
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/finalize`).set(as(hr)), 200, "finalize");
    await api().delete(`/api/hr/payroll/payslips/${(await slips())[0].id}`).set(as(hr)).send({}).expect(409);   // finalized
    const j = ok(await api().post(`/api/hr/payroll/periods/${p.id}/post`).set(as(fin)).send({}), 201, "post");
    expect(j.entry_no).toBeTruthy();
    await api().post(`/api/hr/payroll/periods/${p.id}/reopen`).set(as(hr)).send({}).expect(409);    // in the books
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/unpost`).set(as(fin)), 200, "unpost");
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/reopen`).set(as(hr)).send({}), 200, "reopen");
    expect(ok(await api().get(`/api/hr/payroll/periods/${p.id}`).set(as(hr)), 200, "detail2").period.status).toBe("DRAFT");
    ok(await api().delete(`/api/hr/payroll/periods/${p.id}`).set(as(hr)), 200, "delete draft");
  });
});
