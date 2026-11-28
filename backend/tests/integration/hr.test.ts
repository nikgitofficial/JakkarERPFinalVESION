import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool, uniq } from "../helpers/app";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const emp = (o: Record<string, unknown> = {}) => ({
  lastName: "Dela Cruz", firstName: "Juan", middleName: "Santos", birthdate: "1995-05-17", sex: "MALE", dateHired: "2024-01-15", payType: "MONTHLY", basicRate: 26000, ...o,
});
const digits = () => String(Math.floor(Math.random() * 9e11) + 1e11);

describe("HR employee file", () => {
  it("creates an employee with an automatic number, computed pay and normalized government ids", async () => {
    const hr = await makeUser("hr");
    const tin = digits();
    const c = ok(await api().post("/api/hr/employees").set(as(hr)).send(emp({ tin: `${tin.slice(0, 3)}-${tin.slice(3, 6)}-${tin.slice(6, 9)}-${tin.slice(9)}`, sssNo: "34-1234567-8", motherMaidenName: "Reyes", fatherName: "Pedro Dela Cruz" })), 201, "create");
    expect(c.employee_no).toMatch(/^EMP-\d{4}$/);
    const d = ok(await api().get(`/api/hr/employees/${c.id}`).set(as(hr)), 200, "detail");
    expect(d.employee.tin).toBe(tin); expect(d.employee.sss_no).toBe("3412345678");
    expect(d.employee.monthly_salary).toBe(26000); expect(d.employee.semi_monthly_salary).toBe(13000);
    expect(d.employee.age).toBeGreaterThanOrEqual(30);
    expect(d.rateHistory).toHaveLength(1);
    expect(d.estimate.netMonthly).toBeGreaterThan(0);
  });

  it("rejects bad ids, duplicates, under-age birthdates; tracks rate changes", async () => {
    const hr = await makeUser("hr");
    const tin = digits();
    await api().post("/api/hr/employees").set(as(hr)).send(emp({ tin: "123" })).expect(400);
    await api().post("/api/hr/employees").set(as(hr)).send(emp({ birthdate: `${new Date().getFullYear() - 10}-01-01` })).expect(400);
    await api().post("/api/hr/employees").set(as(hr)).send(emp({ dateHired: "1990-01-01" })).expect(400);
    const a = ok(await api().post("/api/hr/employees").set(as(hr)).send(emp({ tin })), 201, "a");
    expect((await api().post("/api/hr/employees").set(as(hr)).send(emp({ tin, firstName: "Pedro" }))).status).toBe(409);
    ok(await api().patch(`/api/hr/employees/${a.id}`).set(as(hr)).send(emp({ tin, basicRate: 30000, rateReason: "Promotion" })), 200, "raise");
    const d = ok(await api().get(`/api/hr/employees/${a.id}`).set(as(hr)), 200, "detail");
    expect(d.rateHistory).toHaveLength(2); expect(d.rateHistory[0].reason).toBe("Promotion"); expect(d.rateHistory[0].monthly).toBe(30000);
  });

  it("saves family, education, work and documents lists; separation and reinstatement", async () => {
    const hr = await makeUser("hr");
    const a = ok(await api().post("/api/hr/employees").set(as(hr)).send(emp()), 201, "a");
    ok(await api().put(`/api/hr/employees/${a.id}/family`).set(as(hr)).send({ items: [{ relation: "SIBLING", name: "Maria Dela Cruz" }, { relation: "CHILD", name: "Jun", birthdate: "2020-01-01", isDependent: true }] }), 200, "family");
    ok(await api().put(`/api/hr/employees/${a.id}/education`).set(as(hr)).send({ items: [{ level: "COLLEGE", school: "UP", course: "BS Accountancy", yearGraduated: 2016 }] }), 200, "edu");
    ok(await api().put(`/api/hr/employees/${a.id}/work`).set(as(hr)).send({ items: [{ company: "ABC Corp", position: "Clerk", dateFrom: "2017-01-01", dateTo: "2023-12-31" }] }), 200, "work");
    ok(await api().put(`/api/hr/employees/${a.id}/documents`).set(as(hr)).send({ items: [{ docType: "NBI Clearance", status: "SUBMITTED", dateSubmitted: "2024-01-10", expiryDate: "2025-01-10" }] }), 200, "docs");
    let d = ok(await api().get(`/api/hr/employees/${a.id}`).set(as(hr)), 200, "detail");
    expect(d.family).toHaveLength(2); expect(d.education).toHaveLength(1); expect(d.work).toHaveLength(1); expect(d.documents[0].status).toBe("SUBMITTED");
    ok(await api().put(`/api/hr/employees/${a.id}/family`).set(as(hr)).send({ items: [] }), 200, "clear");
    await api().post(`/api/hr/employees/${a.id}/separate`).set(as(hr)).send({ status: "RESIGNED", separationDate: "2023-01-01" }).expect(400);
    ok(await api().post(`/api/hr/employees/${a.id}/separate`).set(as(hr)).send({ status: "RESIGNED", separationDate: "2025-01-31", reason: "Better offer" }), 200, "separate");
    await api().post(`/api/hr/employees/${a.id}/separate`).set(as(hr)).send({ status: "RESIGNED", separationDate: "2025-02-01" }).expect(409);
    d = ok(await api().get(`/api/hr/employees/${a.id}`).set(as(hr)), 200, "detail");
    expect(d.employee.status).toBe("RESIGNED"); expect(d.family).toHaveLength(0);
    ok(await api().post(`/api/hr/employees/${a.id}/reinstate`).set(as(hr)).send({}), 200, "reinstate");
  });

  it("limits access: management views, others are refused, summary works", async () => {
    const hr = await makeUser("hr"); const mgr = await makeUser("management"); const fin = await makeUser("finance"); const wh = await makeUser("warehouse");
    const a = ok(await api().post("/api/hr/employees").set(as(hr)).send(emp({ employmentStatus: "PROBATIONARY", dateHired: "2026-01-02" })), 201, "a");
    ok(await api().get(`/api/hr/employees/${a.id}`).set(as(mgr)), 200, "mgr view");
    await api().post("/api/hr/employees").set(as(mgr)).send(emp()).expect(403);
    await api().get("/api/hr/employees").set(as(fin)).expect(403);
    await api().get("/api/hr/employees").set(as(wh)).expect(403);
    const s = ok(await api().get("/api/hr/summary").set(as(hr)), 200, "summary");
    expect(s.headcount).toBeGreaterThan(0); expect(Array.isArray(s.birthdays)).toBe(true); expect(s.monthlyPayroll).toBeGreaterThan(0);
    const l = ok(await api().get("/api/hr/employees?q=Dela").set(as(hr)), 200, "search");
    expect(l.items.length).toBeGreaterThan(0);
    const e = ok(await api().post("/api/hr/estimate").set(as(hr)).send({ payType: "DAILY", basicRate: 610, hoursPerDay: 8, daysPerYear: 313 }), 200, "estimate");
    expect(e.rates.hourly).toBe(76.25);
  });

  it("HR can add departments and positions in Setup, but not other lists", async () => {
    const hr = await makeUser("hr");
    ok(await api().post("/api/setup/department").set(as(hr)).send({ code: uniq("D").slice(0, 12), name: "Operations" }), 201, "dept");
    ok(await api().post("/api/setup/position").set(as(hr)).send({ code: uniq("P").slice(0, 12), name: "Warehouse Clerk" }), 201, "pos");
    await api().post("/api/setup/banks").set(as(hr)).send({ code: "X1", name: "Bank" }).expect(403);
    void pool;
  });
});
