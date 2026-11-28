import { Router } from "express";
import { z } from "zod";
import type { PoolClient } from "pg";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";
import { computePayslip, isRestDay, type PayDay } from "../services/payroll";

/** Payroll runs and payslips. A run is a draft until HR finalizes it; finalizing locks attendance and the payslips. */
export const payrollRouter = Router();
uuidParams(payrollRouter, "id");
payrollRouter.use(requireAuth, requireRole("hr", "management"));
const write = requireRole("hr");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");

const numOrNull = (v: unknown) => (v == null ? null : Number(v));
const addDays = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

/** Works out (or re-works) one employee's payslip for the period, keeping any manual lines. */
async function buildPayslip(c: PoolClient, period: any, e: any) {
  const from = String(period.date_from).slice(0, 10), to = String(period.date_to).slice(0, 10);
  const { rows: att } = await c.query("select work_date::text as d, status, late_minutes, undertime_minutes, ot_hours::float8 as ot, worked_hours::float8 as wh from attendance where employee_id = $1 and work_date between $2 and $3", [e.id, from, to]);
  const { rows: hol } = await c.query("select holiday_date::text as d, kind from holidays where holiday_date between $1 and $2", [from, to]);
  const { rows: existing } = await c.query("select id, absence_manual::float8 as absence_manual, late_manual::float8 as late_manual from payslips where period_id = $1 and employee_id = $2", [period.id, e.id]);
  const am = new Map(att.map((a: any) => [a.d, a])); const hm = new Map(hol.map((h: any) => [h.d, h.kind]));
  const dh = String(e.date_hired).slice(0, 10), sd = e.separation_date ? String(e.separation_date).slice(0, 10) : null;
  const days: PayDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const a = am.get(d) as any;
    days.push({ date: d, employed: d >= dh && (!sd || d <= sd), rest: isRestDay(d, e.days_per_year), holiday: (hm.get(d) as any) ?? null,
      att: a ? { status: a.status, lateMin: a.late_minutes, underMin: a.undertime_minutes, otHours: a.ot, workedHours: a.wh } : null });
  }
  const lines = existing[0] ? (await c.query("select kind, label, amount::float8 as amount, taxable from payslip_lines where payslip_id = $1", [existing[0].id])).rows : [];
  const p = computePayslip({ payType: e.pay_type, rate: Number(e.basic_rate), hoursPerDay: Number(e.hours_per_day), daysPerYear: e.days_per_year, allowanceMonthly: Number(e.allowance_monthly),
    frequency: period.frequency, manualDeductions: !!period.manual_deductions, absenceManual: existing[0]?.absence_manual ?? null, lateManual: existing[0]?.late_manual ?? null, statutoryManual: { sss: numOrNull(e.sss_amount), philhealth: numOrNull(e.philhealth_amount), pagibig: numOrNull(e.pagibig_amount), tax: numOrNull(e.tax_amount) }, deductSss: e.deduct_sss, deductPhilhealth: e.deduct_philhealth, deductPagibig: e.deduct_pagibig, minimumWage: e.minimum_wage_earner, days, lines });
  const vals = [period.id, e.id, e.pay_type, e.basic_rate, p.rates.monthly, p.rates.daily, p.rates.hourly, p.basic, p.overtime, p.premium, p.allowance, p.otherEarnings, p.gross, p.absenceDeduction, p.lateDeduction,
    p.sss, p.philhealth, p.pagibig, p.tax, p.otherDeductions, p.totalDeductions, p.net, p.daysWorked, p.absentDays, p.leaveDays, p.lateMinutes, p.otHours];
  const cols = "period_id, employee_id, pay_type, rate, monthly, daily, hourly, basic_pay, overtime_pay, premium_pay, allowance, other_earnings, gross, absence_deduction, late_deduction, sss, philhealth, pagibig, tax, other_deductions, total_deductions, net, days_worked, absent_days, leave_days, late_minutes, ot_hours";
  const { rows: [row] } = await c.query(
    `insert into payslips (${cols}) values (${vals.map((_, i) => `$${i + 1}`).join(",")})
     on conflict (period_id, employee_id) do update set ${cols.split(", ").slice(2).map((k) => `${k} = excluded.${k}`).join(", ")} returning id`, vals);
  return row.id as string;
}

async function periodEmployees(c: PoolClient, period: any) {
  const { rows } = await c.query(
    `select * from employees where pay_frequency = $1 and date_hired <= $3 and (separation_date is null or separation_date >= $2)
       and id not in (select employee_id from payroll_holds where period_id = $4) order by last_name, first_name`,
    [period.frequency, period.date_from, period.date_to, period.id]);
  return rows;
}

const SLIP_LIST = `select s.id, s.employee_id, e.employee_no, e.last_name || ', ' || e.first_name as name, dep.name as department_name, s.basic_pay::float8 as basic_pay, s.overtime_pay::float8 as overtime_pay,
    s.premium_pay::float8 as premium_pay, s.allowance::float8 as allowance, s.other_earnings::float8 as other_earnings, s.gross::float8 as gross, s.total_deductions::float8 as total_deductions, s.net::float8 as net,
    s.sss::float8 as sss, s.philhealth::float8 as philhealth, s.pagibig::float8 as pagibig, s.tax::float8 as tax,
    s.absence_deduction::float8 as absence_deduction, s.late_deduction::float8 as late_deduction, s.absence_manual::float8 as absence_manual, s.late_manual::float8 as late_manual,
    s.absent_days::float8 as absent_days, s.late_minutes
  from payslips s join employees e on e.id = s.employee_id left join setup_items dep on dep.id = e.department_id`;

payrollRouter.get("/periods", wrap(async (_req, res) => {
  res.json({ items: await query(
    `select p.id, p.period_no, p.date_from::text as date_from, p.date_to::text as date_to, p.pay_date::text as pay_date, p.frequency, p.status, p.finalized_at, p.manual_deductions, p.journal_entry_id is not null as posted,
            (select count(*)::int from payslips s where s.period_id = p.id) as employees, (select coalesce(sum(gross),0)::float8 from payslips s where s.period_id = p.id) as gross,
            (select coalesce(sum(net),0)::float8 from payslips s where s.period_id = p.id) as net
       from payroll_periods p order by p.date_from desc, p.created_at desc limit 200`) });
}));

payrollRouter.post("/periods", write, wrap(async (req, res) => {
  const b = z.object({ dateFrom: date, dateTo: date, payDate: date, frequency: z.enum(["SEMI_MONTHLY", "MONTHLY", "WEEKLY"]), manualDeductions: z.boolean().default(false) }).parse(req.body);
  if (b.dateTo < b.dateFrom) throw new AppError(400, "The end date is before the start date");
  if ((new Date(b.dateTo).getTime() - new Date(b.dateFrom).getTime()) / 86400000 > 31) throw new AppError(400, "A pay period is at most 31 days");
  const out = await withTx(async (c) => {
    const { rows: [dup] } = await c.query("select period_no from payroll_periods where frequency = $1 and date_from <= $3 and date_to >= $2 limit 1", [b.frequency, b.dateFrom, b.dateTo]);
    if (dup) throw new AppError(409, `${dup.period_no} already covers part of those dates`);
    const { rows: [p] } = await c.query("insert into payroll_periods (date_from, date_to, pay_date, frequency, created_by, manual_deductions) values ($1,$2,$3,$4,$5,$6) returning *", [b.dateFrom, b.dateTo, b.payDate, b.frequency, req.user!.id, b.manualDeductions]);
    const emps = await periodEmployees(c, p);
    if (!emps.length) throw new AppError(409, "No active employees are paid on that schedule in those dates");
    for (const e of emps) await buildPayslip(c, p, e);
    await audit(c, { user: req.user!, action: "payroll.create", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no} created for ${emps.length} employees` });
    return { id: p.id, period_no: p.period_no, employees: emps.length };
  });
  res.status(201).json(out);
}));

payrollRouter.get("/periods/:id", wrap(async (req, res) => {
  const [p] = await query("select id, period_no, date_from::text as date_from, date_to::text as date_to, pay_date::text as pay_date, frequency, status, finalized_at, manual_deductions, journal_entry_id is not null as posted from payroll_periods where id = $1", [req.params.id]);
  if (!p) throw new AppError(404, "Payroll period not found");
  const slips = await query(`${SLIP_LIST} where s.period_id = $1 order by e.last_name, e.first_name`, [p.id]);
  const sum = (k: string) => Math.round(slips.reduce((t: number, s: any) => t + s[k], 0) * 100) / 100;
  res.json({ period: p, items: slips, totals: { gross: sum("gross"), deductions: sum("total_deductions"), net: sum("net"), sss: sum("sss"), philhealth: sum("philhealth"), pagibig: sum("pagibig"), tax: sum("tax") } });
}));

// Absence and late/undertime typed in by HR, for the whole run at once. Amount null = back to automatic.
payrollRouter.put("/periods/:id/deductions", write, wrap(async (req, res) => {
  const money = z.union([z.null(), z.coerce.number().min(0).max(100_000_000)]);   // null first: coerce would turn null into 0
  const b = z.object({ manual: z.boolean(), items: z.array(z.object({ payslipId: z.string().uuid(), absence: money, late: money })).max(2000) }).parse(req.body);
  const n = await withTx(async (c) => {
    const p = await openPeriod(c, req.params.id);
    await c.query("update payroll_periods set manual_deductions = $2 where id = $1", [p.id, b.manual]);
    p.manual_deductions = b.manual;
    for (const it of b.items) {
      const { rowCount } = await c.query("update payslips set absence_manual = $3, late_manual = $4 where id = $1 and period_id = $2", [it.payslipId, p.id, it.absence, it.late]);
      if (!rowCount) throw new AppError(404, "A payslip in the list is not part of this run");
    }
    const { rows: slips } = await c.query("select employee_id from payslips where period_id = $1", [p.id]);
    for (const s of slips) { const { rows: [e] } = await c.query("select * from employees where id = $1", [s.employee_id]); await buildPayslip(c, p, e); }
    await audit(c, { user: req.user!, action: "payroll.deductions", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no}: ${b.manual ? "manual" : "automatic"} absence/late deductions, ${b.items.length} payslip(s) updated` });
    return slips.length;
  });
  res.json({ employees: n });
}));

const openPeriod = async (c: PoolClient, id: string) => {
  const { rows: [p] } = await c.query("select * from payroll_periods where id = $1 for update", [id]);
  if (!p) throw new AppError(404, "Payroll period not found");
  if (p.status !== "DRAFT") throw new AppError(409, `${p.period_no} is finalized and can't be changed`);
  return p;
};

payrollRouter.post("/periods/:id/recompute", write, wrap(async (req, res) => {
  const n = await withTx(async (c) => {
    const p = await openPeriod(c, req.params.id);
    const emps = await periodEmployees(c, p); const keep = new Set<string>();
    for (const e of emps) { await buildPayslip(c, p, e); keep.add(e.id); }
    await c.query("delete from payslips where period_id = $1 and not (employee_id = any($2::uuid[]))", [p.id, [...keep]]);   // left or never started
    await audit(c, { user: req.user!, action: "payroll.recompute", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no} recomputed` });
    return emps.length;
  });
  res.json({ employees: n });
}));

payrollRouter.post("/periods/:id/finalize", write, wrap(async (req, res) => {
  await withTx(async (c) => {
    const p = await openPeriod(c, req.params.id);
    const { rows: [n] } = await c.query("select count(*)::int as n from payslips where period_id = $1", [p.id]);
    if (!n.n) throw new AppError(409, "This period has no payslips");
    const { rows: [clash] } = await c.query(
      `select e.employee_no, p2.period_no from payslips s join payslips s2 on s2.employee_id = s.employee_id and s2.period_id <> s.period_id join payroll_periods p2 on p2.id = s2.period_id and p2.status = 'FINALIZED'
         join employees e on e.id = s.employee_id where s.period_id = $1 and p2.date_from <= $3 and p2.date_to >= $2 limit 1`, [p.id, p.date_from, p.date_to]);
    if (clash) throw new AppError(409, `${clash.employee_no} is already paid for these dates in ${clash.period_no}`);
    await c.query("update payroll_periods set status = 'FINALIZED', finalized_by = $2, finalized_at = now() where id = $1", [p.id, req.user!.id]);
    await audit(c, { user: req.user!, action: "payroll.finalize", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no} finalized` });
  });
  res.json({ ok: true });
}));

// Add one employee back to (or into) a draft run, or take one out. Recompute keeps removed people out.
payrollRouter.post("/periods/:id/payslips", write, wrap(async (req, res) => {
  const b = z.object({ employeeId: z.string().uuid() }).parse(req.body);
  const out = await withTx(async (c) => {
    const p = await openPeriod(c, req.params.id);
    const { rows: [e] } = await c.query("select * from employees where id = $1", [b.employeeId]);
    if (!e) throw new AppError(404, "Employee not found");
    if (e.pay_frequency !== p.frequency) throw new AppError(409, `${e.employee_no} is paid ${String(e.pay_frequency).toLowerCase().replace("_", "-")}, not on this run's schedule`);
    if (String(e.date_hired).slice(0, 10) > String(p.date_to).slice(0, 10) || (e.separation_date && String(e.separation_date).slice(0, 10) < String(p.date_from).slice(0, 10))) throw new AppError(409, `${e.employee_no} wasn't employed in these dates`);
    const { rows: [clash] } = await c.query(
      `select p2.period_no from payslips s join payroll_periods p2 on p2.id = s.period_id where s.employee_id = $1 and p2.id <> $4 and p2.status = 'FINALIZED' and p2.date_from <= $3 and p2.date_to >= $2 limit 1`, [e.id, p.date_from, p.date_to, p.id]);
    if (clash) throw new AppError(409, `${e.employee_no} is already paid for these dates in ${clash.period_no}`);
    await c.query("delete from payroll_holds where period_id = $1 and employee_id = $2", [p.id, e.id]);
    const id = await buildPayslip(c, p, e);
    await audit(c, { user: req.user!, action: "payroll.add", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no}: ${e.employee_no} added` });
    return { id };
  });
  res.status(201).json(out);
}));

payrollRouter.delete("/payslips/:id", write, wrap(async (req, res) => {
  const b = z.object({ reason: z.string().trim().max(120).optional() }).parse(req.body ?? {});
  await withTx(async (c) => {
    const { rows: [s] } = await c.query("select s.id, s.period_id, s.employee_id, e.employee_no from payslips s join employees e on e.id = s.employee_id where s.id = $1", [req.params.id]);
    if (!s) throw new AppError(404, "Payslip not found");
    const p = await openPeriod(c, s.period_id);
    await c.query("delete from payslips where id = $1", [s.id]);
    await c.query("insert into payroll_holds (period_id, employee_id, reason, created_by) values ($1,$2,$3,$4) on conflict do nothing", [p.id, s.employee_id, b.reason ?? null, req.user!.id]);
    await audit(c, { user: req.user!, action: "payroll.remove", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no}: ${s.employee_no} removed from the run${b.reason ? ` (${b.reason})` : ""}` });
  });
  res.json({ ok: true });
}));

payrollRouter.get("/periods/:id/held", wrap(async (req, res) => {
  res.json({ items: await query("select h.employee_id, e.employee_no, e.last_name || ', ' || e.first_name as name, h.reason from payroll_holds h join employees e on e.id = h.employee_id where h.period_id = $1 order by e.last_name", [req.params.id]) });
}));

// Reopen a finalized run to correct it. Not allowed once it's in the books: remove it from the books first.
payrollRouter.post("/periods/:id/reopen", write, wrap(async (req, res) => {
  await withTx(async (c) => {
    const { rows: [p] } = await c.query("select id, period_no, status, journal_entry_id from payroll_periods where id = $1 for update", [req.params.id]);
    if (!p) throw new AppError(404, "Payroll period not found");
    if (p.status !== "FINALIZED") throw new AppError(409, `${p.period_no} is still a draft`);
    if (p.journal_entry_id) throw new AppError(409, `${p.period_no} is posted to the books. Remove it from the books first, then reopen it.`);
    await c.query("update payroll_periods set status = 'DRAFT', finalized_by = null, finalized_at = null where id = $1", [p.id]);
    await audit(c, { user: req.user!, action: "payroll.reopen", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no} reopened for correction` });
  });
  res.json({ ok: true });
}));

payrollRouter.delete("/periods/:id", write, wrap(async (req, res) => {
  await withTx(async (c) => {
    const p = await openPeriod(c, req.params.id);
    await c.query("delete from payroll_periods where id = $1", [p.id]);
    await audit(c, { user: req.user!, action: "payroll.delete", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no} deleted` });
  });
  res.json({ ok: true });
}));

payrollRouter.get("/payslips/:id", wrap(async (req, res) => {
  const [s] = await query(
    `select s.*, s.rate::float8 as rate, s.monthly::float8 as monthly, s.daily::float8 as daily, s.hourly::float8 as hourly, s.basic_pay::float8 as basic_pay, s.overtime_pay::float8 as overtime_pay, s.premium_pay::float8 as premium_pay,
            s.allowance::float8 as allowance, s.other_earnings::float8 as other_earnings, s.gross::float8 as gross, s.absence_deduction::float8 as absence_deduction, s.late_deduction::float8 as late_deduction,
            s.sss::float8 as sss, s.philhealth::float8 as philhealth, s.pagibig::float8 as pagibig, s.tax::float8 as tax, s.other_deductions::float8 as other_deductions, s.total_deductions::float8 as total_deductions,
            s.net::float8 as net, s.days_worked::float8 as days_worked, s.absent_days::float8 as absent_days, s.leave_days::float8 as leave_days, s.ot_hours::float8 as ot_hours,
            s.absence_manual::float8 as absence_manual, s.late_manual::float8 as late_manual, p.manual_deductions,
            e.employee_no, e.last_name || ', ' || e.first_name as name, e.tin, e.sss_no, e.philhealth_no, e.pagibig_no, dep.name as department_name, pos.name as position_name,
            p.period_no, p.date_from::text as date_from, p.date_to::text as date_to, p.pay_date::text as pay_date, p.status as period_status, p.frequency
       from payslips s join employees e on e.id = s.employee_id join payroll_periods p on p.id = s.period_id
       left join setup_items dep on dep.id = e.department_id left join setup_items pos on pos.id = e.position_id where s.id = $1`, [req.params.id]);
  if (!s) throw new AppError(404, "Payslip not found");
  const lines = await query("select id, kind, label, amount::float8 as amount, taxable from payslip_lines where payslip_id = $1 order by kind, label", [s.id]);
  res.json({ payslip: s, lines });
}));

// One payslip's absence and late/undertime amounts typed in by HR (null = automatic).
payrollRouter.put("/payslips/:id/deductions", write, wrap(async (req, res) => {
  const money = z.union([z.null(), z.coerce.number().min(0).max(100_000_000)]);   // null first: coerce would turn null into 0
  const b = z.object({ absence: money, late: money }).parse(req.body);
  await withTx(async (c) => {
    const { rows: [s] } = await c.query("select id, employee_id, period_id from payslips where id = $1", [req.params.id]);
    if (!s) throw new AppError(404, "Payslip not found");
    const p = await openPeriod(c, s.period_id);
    await c.query("update payslips set absence_manual = $2, late_manual = $3 where id = $1", [s.id, b.absence, b.late]);
    const { rows: [e] } = await c.query("select * from employees where id = $1", [s.employee_id]);
    await buildPayslip(c, p, e);
    await audit(c, { user: req.user!, action: "payroll.deductions", entityType: "payslip", entityId: s.id, summary: "Absence / late deductions entered by hand" });
  });
  res.json({ ok: true });
}));

// Manual earnings and deductions (loans, bonuses, adjustments) on one payslip while the period is a draft.
payrollRouter.put("/payslips/:id/lines", write, wrap(async (req, res) => {
  const b = z.object({ items: z.array(z.object({ kind: z.enum(["EARNING", "DEDUCTION"]), label: z.string().trim().min(1).max(80), amount: z.coerce.number().min(0).max(100_000_000), taxable: z.boolean().default(true) })).max(50) }).parse(req.body);
  await withTx(async (c) => {
    const { rows: [s] } = await c.query("select s.id, s.employee_id, s.period_id from payslips s where s.id = $1", [req.params.id]);
    if (!s) throw new AppError(404, "Payslip not found");
    const p = await openPeriod(c, s.period_id);
    await c.query("delete from payslip_lines where payslip_id = $1", [s.id]);
    for (const l of b.items) await c.query("insert into payslip_lines (payslip_id, kind, label, amount, taxable) values ($1,$2,$3,$4,$5)", [s.id, l.kind, l.label, l.amount, l.kind === "EARNING" ? l.taxable : false]);
    const { rows: [e] } = await c.query("select * from employees where id = $1", [s.employee_id]);
    await buildPayslip(c, p, e);
    await audit(c, { user: req.user!, action: "payroll.lines", entityType: "payslip", entityId: s.id, summary: `${b.items.length} adjustment line(s) saved` });
  });
  res.json({ ok: true });
}));
