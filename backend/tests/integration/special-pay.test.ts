import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool } from "../helpers/app";

const ok = (r: { status: number; body: any }, want: number, what: string) => {
  if (r.status !== want) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
let n = 0;
const mk = async (hr: any) => ok(await api().post("/api/hr/employees").set(as(hr)).send({
  lastName: "Special", firstName: `Sue${++n}`, birthdate: "1990-01-01", sex: "FEMALE", dateHired: "2026-01-05", payType: "MONTHLY", basicRate: 26000, payFrequency: "WEEKLY" }), 201, "employee");
const jtotals = async (entryNo: string) => (await pool.query(
  "select coalesce(sum(l.debit),0)::float8 as d, coalesce(sum(l.credit),0)::float8 as c from journal_lines l join journal_entries j on j.id = l.entry_id where j.entry_no = $1", [entryNo])).rows[0];

describe("payroll posting, 13th month and final pay", () => {
  it("posts a finalized run to the journal once, and can take it back out", async () => {
    const hr = await makeUser("hr"); const fin = await makeUser("finance"); const mgr = await makeUser("management");
    const e = await mk(hr);
    const save = (date: string, it: any) => api().put("/api/hr/attendance/day").set(as(hr)).send({ date, items: [{ employeeId: e.id, ...it }] });
    ok(await save("2028-02-01", { status: "PRESENT", timeIn: "08:00", timeOut: "17:00" }), 200, "present");
    ok(await save("2028-02-02", { status: "ABSENT" }), 200, "absent");
    const p = ok(await api().post("/api/hr/payroll/periods").set(as(hr)).send({ dateFrom: "2028-02-01", dateTo: "2028-02-07", payDate: "2028-02-09", frequency: "WEEKLY" }), 201, "period");
    await api().post(`/api/hr/payroll/periods/${p.id}/post`).set(as(hr)).send({}).expect(409);            // not finalized yet
    ok(await api().put(`/api/hr/payroll/payslips/${ok(await api().get(`/api/hr/payroll/periods/${p.id}`).set(as(hr)), 200, "d").items.find((s: any) => s.employee_id === e.id).id}/lines`).set(as(hr)).send({ items: [{ kind: "DEDUCTION", label: "Loan", amount: 300 }] }), 200, "line");
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/finalize`).set(as(hr)), 200, "finalize");
    await api().post(`/api/hr/payroll/periods/${p.id}/post`).set(as(mgr)).send({}).expect(403);
    const j = ok(await api().post(`/api/hr/payroll/periods/${p.id}/post`).set(as(fin)).send({ cashAccount: "1010" }), 201, "post");
    const t = await jtotals(j.entry_no); expect(t.d).toBeCloseTo(t.c, 2); expect(t.d).toBeGreaterThan(0);
    await api().post(`/api/hr/payroll/periods/${p.id}/post`).set(as(hr)).send({}).expect(409);            // already posted
    expect(ok(await api().get(`/api/hr/payroll/periods/${p.id}/posting`).set(as(hr)), 200, "posting").posted).toBe(true);
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/unpost`).set(as(hr)), 200, "unpost");
    expect(ok(await api().get(`/api/hr/payroll/periods/${p.id}/posting`).set(as(hr)), 200, "posting2").posted).toBe(false);
    ok(await api().post(`/api/hr/payroll/periods/${p.id}/post`).set(as(hr)).send({}), 201, "post again");
  });

  it("13th month is basic earned ÷ 12, editable in draft, locked once finalized, then postable", async () => {
    const hr = await makeUser("hr"); const fin = await makeUser("finance");
    const run = ok(await api().post("/api/hr/special-pay/runs").set(as(hr)).send({ kind: "THIRTEENTH", year: 2028, payDate: "2028-12-15" }), 201, "run");
    expect(run.employees).toBeGreaterThan(0);
    await api().post("/api/hr/special-pay/runs").set(as(hr)).send({ kind: "THIRTEENTH", year: 2028, payDate: "2028-12-15" }).expect(409);   // one a year
    const d = ok(await api().get(`/api/hr/special-pay/runs/${run.id}`).set(as(hr)), 200, "detail");
    const it = d.items[0]; expect(it.gross).toBeGreaterThan(0); expect(it.net).toBe(it.gross);
    expect(it.lines[0].label).toContain("13th month");
    const lines = [{ kind: "EARNING", category: "PAY", label: it.lines[0].label, amount: it.gross }, { kind: "DEDUCTION", category: "TAX", label: "Tax on excess", amount: 10 }];
    ok(await api().put(`/api/hr/special-pay/runs/${run.id}/employees/${it.employee_id}`).set(as(hr)).send({ lines }), 200, "edit");
    await api().put(`/api/hr/special-pay/runs/${run.id}/employees/${it.employee_id}`).set(as(hr)).send({ lines: [{ kind: "EARNING", category: "TAX", label: "bad", amount: 1 }] }).expect(400);
    await api().post(`/api/hr/special-pay/runs/${run.id}/post`).set(as(fin)).send({}).expect(409);        // not finalized
    ok(await api().post(`/api/hr/special-pay/runs/${run.id}/finalize`).set(as(hr)), 200, "finalize");
    await api().put(`/api/hr/special-pay/runs/${run.id}/employees/${it.employee_id}`).set(as(hr)).send({ lines }).expect(409);
    await api().delete(`/api/hr/special-pay/runs/${run.id}`).set(as(hr)).expect(409);
    const j = ok(await api().post(`/api/hr/special-pay/runs/${run.id}/post`).set(as(fin)).send({}), 201, "post");
    const t = await jtotals(j.entry_no); expect(t.d).toBeCloseTo(t.c, 2);
    ok(await api().post(`/api/hr/special-pay/runs/${run.id}/unpost`).set(as(fin)), 200, "unpost");
  });

  it("final pay needs a separated employee and adds unpaid salary, 13th month and unused leave", async () => {
    const hr = await makeUser("hr");
    const e = await mk(hr);
    await api().post("/api/hr/special-pay/runs").set(as(hr)).send({ kind: "FINAL", year: 2029, payDate: "2029-03-01", employeeId: e.id }).expect(409);   // still active
    ok(await api().post(`/api/hr/employees/${e.id}/separate`).set(as(hr)).send({ status: "RESIGNED", separationDate: "2029-02-15", reason: "Test" }), 200, "separate");
    const run = ok(await api().post("/api/hr/special-pay/runs").set(as(hr)).send({ kind: "FINAL", year: 2029, payDate: "2029-03-01", employeeId: e.id }), 201, "final");
    const d = ok(await api().get(`/api/hr/special-pay/runs/${run.id}`).set(as(hr)), 200, "detail");
    const labels = d.items[0].lines.map((l: any) => l.label).join("|");
    expect(labels).toContain("Unpaid salary"); expect(labels).toContain("Unused");
    expect(d.items[0].gross).toBeGreaterThan(0);
    await api().post("/api/hr/special-pay/runs").set(as(hr)).send({ kind: "FINAL", year: 2029, payDate: "2029-03-01", employeeId: e.id }).expect(409);   // already has one
  });
});
