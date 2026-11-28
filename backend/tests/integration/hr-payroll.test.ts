import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool } from "../helpers/app";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const mk = async (hr: any, o: Record<string, unknown> = {}) => ok(await api().post("/api/hr/employees").set(as(hr)).send({
  lastName: "Payroll", firstName: "Pat", birthdate: "1990-01-01", sex: "FEMALE", dateHired: "2026-01-05", payType: "MONTHLY", basicRate: 26000, payFrequency: "WEEKLY", ...o }), 201, "employee");

describe("attendance, leave and payroll", () => {
  it("records attendance with late and undertime from the clock", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr, { payFrequency: "MONTHLY" });
    const r = ok(await api().put("/api/hr/attendance/day").set(as(hr)).send({ date: "2026-10-05", items: [{ employeeId: e.id, status: "PRESENT", timeIn: "08:30", timeOut: "16:30", otHours: 0, lateMinutes: 30, undertimeMinutes: 30 }] }), 200, "save");
    expect(r.saved).toBe(1);
    const d = ok(await api().get("/api/hr/attendance/day?date=2026-10-05").set(as(hr)), 200, "day");
    const row = d.items.find((x: any) => x.employee_id === e.id);
    expect(row.late_minutes).toBe(30); expect(row.undertime_minutes).toBe(30); expect(row.worked_hours).toBe(8);                 // present = full day
    expect(row.log_in).toBeNull(); expect(row.suggest_late).toBe(0);
    await api().put("/api/hr/attendance/day").set(as(hr)).send({ date: "2026-10-05", items: [{ employeeId: e.id, status: "ABSENT", timeIn: "08:00" }] }).expect(400);
    ok(await api().put("/api/hr/attendance/day").set(as(hr)).send({ date: "2026-10-05", items: [{ employeeId: e.id, status: "" }] }), 200, "clear");
    const skipped = ok(await api().put("/api/hr/attendance/day").set(as(hr)).send({ date: "2025-12-01", items: [{ employeeId: e.id, status: "PRESENT" }] }), 200, "before hire");
    expect(skipped.skipped).toHaveLength(1);
  });

  it("leave: request, balance check, approve marks attendance, cancel clears it", async () => {
    const hr = await makeUser("hr"); const e = await mk(hr, { payFrequency: "MONTHLY" });
    const types = ok(await api().get("/api/hr/leave/types").set(as(hr)), 200, "types").items;
    const sil = types.find((t: any) => t.code === "SIL");
    const r = ok(await api().post("/api/hr/leave/requests").set(as(hr)).send({ employeeId: e.id, leaveTypeId: sil.id, dateFrom: "2026-09-07", dateTo: "2026-09-11", reason: "Family" }), 201, "request");
    expect(r.days).toBe(5);
    const big = ok(await api().post("/api/hr/leave/requests").set(as(hr)).send({ employeeId: e.id, leaveTypeId: sil.id, dateFrom: "2026-09-14", dateTo: "2026-09-16" }), 201, "second");
    ok(await api().post(`/api/hr/leave/requests/${r.id}/approve`).set(as(hr)), 200, "approve");
    const a = ok(await api().get(`/api/hr/attendance/employee/${e.id}?from=2026-09-07&to=2026-09-13`).set(as(hr)), 200, "dtr");
    expect(a.totals.leave).toBe(5);
    await api().post(`/api/hr/leave/requests/${big.id}/approve`).set(as(hr)).expect(409);         // 5 credits already used
    const bal = ok(await api().get("/api/hr/leave/balances?year=2026").set(as(hr)), 200, "balances");
    expect(bal.items.find((x: any) => x.id === e.id).balances[sil.id].left).toBe(0);
    ok(await api().post(`/api/hr/leave/requests/${r.id}/cancel`).set(as(hr)), 200, "cancel");
    const b = ok(await api().get(`/api/hr/attendance/employee/${e.id}?from=2026-09-07&to=2026-09-13`).set(as(hr)), 200, "dtr2");
    expect(b.totals.leave).toBe(0);
  });

  it("payroll: draft from attendance, manual lines, finalize locks everything", async () => {
    const hr = await makeUser("hr"); const mgr = await makeUser("management");
    const e = await mk(hr);
    ok(await api().post("/api/hr/holidays").set(as(hr)).send({ holidayDate: "2026-11-06", name: "Test holiday", kind: "REGULAR" }).then((r) => (r.status === 409 ? { status: 201, body: {} } : r)), 201, "holiday");
    const save = (date: string, it: any) => api().put("/api/hr/attendance/day").set(as(hr)).send({ date, items: [{ employeeId: e.id, ...it }] });
    ok(await save("2026-11-03", { status: "ABSENT" }), 200, "absent");
    ok(await save("2026-11-04", { status: "PRESENT", timeIn: "08:30", timeOut: "17:00", lateMinutes: 30 }), 200, "late");
    ok(await save("2026-11-05", { status: "PRESENT", timeIn: "08:00", timeOut: "19:00", otHours: 2 }), 200, "ot");
    ok(await save("2026-11-06", { status: "PRESENT" }), 200, "holiday work");
    const p = ok(await api().post("/api/hr/payroll/periods").set(as(hr)).send({ dateFrom: "2026-11-02", dateTo: "2026-11-08", payDate: "2026-11-10", frequency: "WEEKLY" }), 201, "period");
    await api().post("/api/hr/payroll/periods").set(as(hr)).send({ dateFrom: "2026-11-05", dateTo: "2026-11-11", payDate: "2026-11-12", frequency: "WEEKLY" }).expect(409);   // overlaps
    const d = ok(await api().get(`/api/hr/payroll/periods/${p.id}`).set(as(mgr)), 200, "detail");
    const slip = d.items.find((s: any) => s.employee_id === e.id);
    expect(slip.basic_pay).toBe(6000); expect(slip.overtime_pay).toBeCloseTo(311.5, 0); expect(slip.premium_pay).toBeGreaterThan(900);
    const full = ok(await api().get(`/api/hr/payroll/payslips/${slip.id}`).set(as(mgr)), 200, "slip").payslip;
    expect(full.absence_deduction).toBeCloseTo(996.81, 2); expect(full.late_deduction).toBeCloseTo(62.3, 1); expect(full.net).toBeCloseTo(full.gross - full.total_deductions, 2);
    ok(await api().put(`/api/hr/payroll/payslips/${slip.id}/lines`).set(as(hr)).send({ items: [{ kind: "DEDUCTION", label: "SSS loan", amount: 400 }, { kind: "EARNING", label: "Bonus", amount: 1000, taxable: true }] }), 200, "lines");
    const after = ok(await api().get(`/api/hr/payroll/payslips/${slip.id}`).set(as(hr)), 200, "slip2").payslip;
    expect(after.other_deductions).toBe(400); expect(after.other_earnings).toBe(1000); expect(after.net).toBeCloseTo(after.gross - after.total_deductions, 2);
    await api().post(`/api/hr/payroll/periods/${p.id}/finalize`).set(as(mgr)).expect(403);
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/finalize`).set(as(hr)), 200, "finalize");
    await api().put(`/api/hr/payroll/payslips/${slip.id}/lines`).set(as(hr)).send({ items: [] }).expect(409);
    await api().delete(`/api/hr/payroll/periods/${p.id}`).set(as(hr)).expect(409);
    const locked = ok(await save("2026-11-03", { status: "PRESENT" }), 200, "locked");
    expect(locked.skipped).toHaveLength(1);
    void pool;
  });

  it("absence and late deductions can be entered by hand", async () => {
    const hr = await makeUser("hr"); const mgr = await makeUser("management");
    const e = await mk(hr, { lastName: "Manual" });
    const save = (date: string, it: any) => api().put("/api/hr/attendance/day").set(as(hr)).send({ date, items: [{ employeeId: e.id, ...it }] });
    ok(await save("2026-12-01", { status: "ABSENT" }), 200, "absent"); ok(await save("2026-12-02", { status: "PRESENT", timeIn: "09:00", timeOut: "17:00", lateMinutes: 60 }), 200, "late");
    const p = ok(await api().post("/api/hr/payroll/periods").set(as(hr)).send({ dateFrom: "2026-12-01", dateTo: "2026-12-07", payDate: "2026-12-09", frequency: "WEEKLY" }), 201, "period");
    const get = async () => { const d = ok(await api().get(`/api/hr/payroll/periods/${p.id}`).set(as(hr)), 200, "detail"); return { d, s: d.items.find((x: any) => x.employee_id === e.id) }; };
    let { s: slip } = await get();
    expect(slip.absence_deduction).toBeGreaterThan(0); expect(slip.late_deduction).toBeGreaterThan(0);          // automatic by default
    const put = (manual: boolean, items: any[], who = hr) => api().put(`/api/hr/payroll/periods/${p.id}/deductions`).set(as(who)).send({ manual, items });
    ok(await put(true, []), 200, "manual on");
    ({ s: slip } = await get()); expect(slip.absence_deduction).toBe(0); expect(slip.late_deduction).toBe(0);    // blank = 0
    ok(await put(true, [{ payslipId: slip.id, absence: 750, late: 120.5 }]), 200, "amounts");
    const r = await get(); slip = r.s;
    expect(r.d.period.manual_deductions).toBe(true); expect(slip.absence_deduction).toBe(750); expect(slip.late_deduction).toBe(120.5); expect(slip.absence_manual).toBe(750);
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/recompute`).set(as(hr)).send({}), 200, "recompute");
    expect((await get()).s.absence_deduction).toBe(750);                                                           // survives a recompute
    ok(await api().put(`/api/hr/payroll/payslips/${slip.id}/deductions`).set(as(hr)).send({ absence: 100, late: null }), 200, "one slip");
    slip = (await get()).s; expect(slip.absence_deduction).toBe(100); expect(slip.late_deduction).toBe(0);
    await put(true, [{ payslipId: slip.id, absence: -5, late: null }]).then((x) => expect(x.status).toBe(400));
    await put(true, [], mgr).then((x) => expect(x.status).toBe(403));
    ok(await put(false, [{ payslipId: slip.id, absence: null, late: null }]), 200, "back to automatic");
    slip = (await get()).s; expect(slip.absence_deduction).toBeGreaterThan(0); expect(slip.late_deduction).toBeGreaterThan(0);
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/finalize`).set(as(hr)), 200, "finalize");
    await put(true, []).then((x) => expect(x.status).toBe(409));
  });

  it("SSS, PhilHealth, Pag-IBIG and tax can be typed on the employee", async () => {
    const hr = await makeUser("hr");
    const e = await mk(hr, { lastName: "Fixed", payFrequency: "MONTHLY", sssAmount: 700, philhealthAmount: 450, pagibigAmount: 200, taxAmount: 1000 });
    const emp = ok(await api().get(`/api/hr/employees/${e.id}`).set(as(hr)), 200, "employee");
    expect(emp.employee.sss_amount).toBe(700); expect(emp.estimate.sss.employee).toBe(700); expect(emp.estimate.withholdingTax).toBe(1000);
    const est = ok(await api().post("/api/hr/estimate").set(as(hr)).send({ payType: "MONTHLY", basicRate: 26000, hoursPerDay: 8, daysPerYear: 313, sssAmount: 111, philhealthAmount: "", pagibigAmount: null }), 200, "estimate");
    expect(est.estimate.sss.employee).toBe(111); expect(est.estimate.philhealth.employee).toBeGreaterThan(0);
    const p = ok(await api().post("/api/hr/payroll/periods").set(as(hr)).send({ dateFrom: "2027-02-01", dateTo: "2027-02-28", payDate: "2027-02-28", frequency: "MONTHLY" }), 201, "period");
    const slip = async () => { const d = ok(await api().get(`/api/hr/payroll/periods/${p.id}`).set(as(hr)), 200, "detail"); return d.items.find((x: any) => x.employee_id === e.id); };
    let s = await slip(); expect(s.sss).toBe(700); expect(s.philhealth).toBe(450); expect(s.pagibig).toBe(200); expect(s.tax).toBe(1000);
    // blank everything again: back to the agency tables
    const cur = emp.employee;
    ok(await api().patch(`/api/hr/employees/${e.id}`).set(as(hr)).send({ lastName: cur.last_name, firstName: cur.first_name, birthdate: cur.birthdate, sex: cur.sex, dateHired: cur.date_hired, payType: "MONTHLY", basicRate: 26000, payFrequency: "MONTHLY", sssAmount: "", philhealthAmount: null, pagibigAmount: "", taxAmount: "" }), 200, "clear");
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/recompute`).set(as(hr)).send({}), 200, "recompute");
    s = await slip(); expect(s.sss).not.toBe(700); expect(s.sss).toBeGreaterThan(0);
    await api().patch(`/api/hr/employees/${e.id}`).set(as(hr)).send({ lastName: cur.last_name, firstName: cur.first_name, birthdate: cur.birthdate, sex: cur.sex, dateHired: cur.date_hired, payType: "MONTHLY", basicRate: 26000, sssAmount: -5 }).then((r) => expect(r.status).toBe(400));
  });

  it("access is limited to HR and management", async () => {
    const fin = await makeUser("finance");
    await api().get("/api/hr/payroll/periods").set(as(fin)).expect(403);
    await api().get("/api/hr/attendance/day?date=2026-11-03").set(as(fin)).expect(403);
    await api().get("/api/hr/leave/types").set(as(fin)).expect(403);
  });
});
