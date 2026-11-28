import { Router } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { round2 } from "../lib/money";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";
import { rates } from "../services/compensation";
import { reverseEntry } from "../services/ledger";
import { isRestDay } from "../services/payroll";
import { postPayroll } from "../services/payrollJournal";
import { balance } from "./hrTime";

/** 13th-month pay (basic salary earned in the year ÷ 12) and final pay for separated employees. */
export const specialPayRouter = Router();
uuidParams(specialPayRouter, "id");
specialPayRouter.use(requireAuth);
const view = requireRole("hr", "management", "finance");
const write = requireRole("hr");
const post = requireRole("hr", "finance");
const THIRTEENTH_EXEMPT = 90000;     // 13th month and other benefits are tax-free up to this amount a year (TRAIN law)
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
type Line = { kind: "EARNING" | "DEDUCTION"; category: "PAY" | "TAX" | "CONTRIBUTION" | "OTHER"; label: string; amount: number; auto?: boolean };

/** Basic salary actually earned in finalized pay runs ending in the year (after absence and late deductions). */
async function basicEarned(c: Pick<PoolClient, "query">, employeeId: string, year: number) {
  const { rows: [r] } = await c.query(
    `select coalesce(sum(s.basic_pay - s.absence_deduction - s.late_deduction),0)::float8 as v from payslips s join payroll_periods p on p.id = s.period_id
      where s.employee_id = $1 and p.status = 'FINALIZED' and extract(year from p.date_to) = $2`, [employeeId, year]);
  return r.v as number;
}

async function saveItem(c: PoolClient, runId: string, employeeId: string, lines: Line[]) {
  const gross = round2(lines.filter((l) => l.kind === "EARNING").reduce((s, l) => s + l.amount, 0));
  const ded = round2(lines.filter((l) => l.kind === "DEDUCTION").reduce((s, l) => s + l.amount, 0));
  if (ded > gross) throw new AppError(400, "Deductions are more than the pay");
  const { rows: [it] } = await c.query(
    `insert into special_pay_items (run_id, employee_id, gross, deductions, net) values ($1,$2,$3,$4,$5)
     on conflict (run_id, employee_id) do update set gross = excluded.gross, deductions = excluded.deductions, net = excluded.net returning id`, [runId, employeeId, gross, ded, round2(gross - ded)]);
  await c.query("delete from special_pay_lines where item_id = $1", [it.id]);
  for (const l of lines) await c.query("insert into special_pay_lines (item_id, kind, category, label, amount, auto) values ($1,$2,$3,$4,$5,$6)", [it.id, l.kind, l.category, l.label, l.amount, !!l.auto]);
  return it.id as string;
}

specialPayRouter.get("/runs", view, wrap(async (_req, res) => {
  res.json({ items: await query(
    `select r.id, r.run_no, r.kind, r.year, r.pay_date::text as pay_date, r.status, r.note, r.journal_entry_id is not null as posted,
            (select count(*)::int from special_pay_items i where i.run_id = r.id) as employees, (select coalesce(sum(gross),0)::float8 from special_pay_items i where i.run_id = r.id) as gross,
            (select coalesce(sum(net),0)::float8 from special_pay_items i where i.run_id = r.id) as net
       from special_pay_runs r order by r.created_at desc limit 200`) });
}));

specialPayRouter.get("/runs/:id", view, wrap(async (req, res) => {
  const [r] = await query("select r.id, r.run_no, r.kind, r.year, r.pay_date::text as pay_date, r.status, r.note, r.journal_entry_id, j.entry_no from special_pay_runs r left join journal_entries j on j.id = r.journal_entry_id where r.id = $1", [req.params.id]);
  if (!r) throw new AppError(404, "Run not found");
  const items = await query(
    `select i.id, i.employee_id, i.gross::float8 as gross, i.deductions::float8 as deductions, i.net::float8 as net, e.employee_no, e.last_name || ', ' || e.first_name as employee_name
       from special_pay_items i join employees e on e.id = i.employee_id where i.run_id = $1 order by e.last_name, e.first_name`, [r.id]);
  const lines = await query("select l.id, l.item_id, l.kind, l.category, l.label, l.amount::float8 as amount, l.auto from special_pay_lines l join special_pay_items i on i.id = l.item_id where i.run_id = $1 order by l.kind desc, l.label", [r.id]);
  const out = items.map((i: any) => ({ ...i, lines: lines.filter((l: any) => l.item_id === i.id) }));
  const sum = (k: string) => round2(out.reduce((t: number, i: any) => t + i[k], 0));
  res.json({ run: { ...r, posted: !!r.journal_entry_id }, items: out, totals: { gross: sum("gross"), deductions: sum("deductions"), net: sum("net") }, exemptLimit: THIRTEENTH_EXEMPT });
}));

specialPayRouter.post("/runs", write, wrap(async (req, res) => {
  const b = z.object({ kind: z.enum(["THIRTEENTH", "FINAL"]), year: z.coerce.number().int().min(2000).max(2100), payDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), employeeId: z.string().uuid().optional(), note: z.string().trim().max(200).optional() }).parse(req.body);
  const out = await withTx(async (c) => {
    if (b.kind === "THIRTEENTH") {
      const { rows: [dup] } = await c.query("select run_no from special_pay_runs where kind = 'THIRTEENTH' and year = $1", [b.year]);
      if (dup) throw new AppError(409, `${dup.run_no} already covers the ${b.year} 13th month. Delete it first if it's still a draft.`);
    } else if (!b.employeeId) throw new AppError(400, "Choose the employee for the final pay");
    const { rows: [r] } = await c.query("insert into special_pay_runs (kind, year, pay_date, note, created_by) values ($1,$2,$3,$4,$5) returning id, run_no", [b.kind, b.year, b.payDate, b.note ?? null, req.user!.id]);
    let n = 0;
    if (b.kind === "THIRTEENTH") {
      const { rows: emps } = await c.query("select distinct e.id from employees e join payslips s on s.employee_id = e.id join payroll_periods p on p.id = s.period_id where p.status = 'FINALIZED' and extract(year from p.date_to) = $1", [b.year]);
      for (const e of emps) {
        const earned = await basicEarned(c, e.id, b.year); const amount = round2(earned / 12);
        if (amount <= 0) continue;
        await saveItem(c, r.id, e.id, [{ kind: "EARNING", category: "PAY", label: `13th month pay (basic earned ${earned.toLocaleString("en-PH", { minimumFractionDigits: 2 })} ÷ 12)`, amount, auto: true }]); n++;
      }
      if (!n) throw new AppError(409, `There are no finalized payslips in ${b.year}, so there is no 13th month to compute`);
    } else {
      const { rows: [e] } = await c.query("select id, status, separation_date::text as sd, date_hired::text as dh, pay_type, basic_rate::float8 as rate, hours_per_day::float8 as hpd, days_per_year from employees where id = $1", [b.employeeId]);
      if (!e) throw new AppError(404, "Employee not found");
      if (e.status === "ACTIVE" || !e.sd) throw new AppError(409, "Final pay is for separated employees. Record the separation first (Employee → Separate).");
      const { rows: [dupe] } = await c.query("select r2.run_no from special_pay_items i join special_pay_runs r2 on r2.id = i.run_id where i.employee_id = $1 and r2.kind = 'FINAL' and r2.id <> $2", [e.id, r.id]);
      if (dupe) throw new AppError(409, `${dupe.run_no} already holds this employee's final pay`);
      const daily = rates({ payType: e.pay_type, rate: e.rate, hoursPerDay: e.hpd, daysPerYear: e.days_per_year }).daily;
      const { rows: [last] } = await c.query("select max(p.date_to)::text as d from payslips s join payroll_periods p on p.id = s.period_id where s.employee_id = $1 and p.status = 'FINALIZED'", [e.id]);
      const from = last?.d ? addDays(last.d, 1) : e.dh;
      const lines: Line[] = [];
      let unpaid = 0, days = 0;
      if (from <= e.sd) {
        const { rows: att } = await c.query("select work_date::text as d, status from attendance where employee_id = $1 and work_date between $2 and $3", [e.id, from, e.sd]);
        const off = new Map(att.map((a: any) => [a.d, a.status]));
        for (let d = from; d <= e.sd; d = addDays(d, 1)) { if (isRestDay(d, e.days_per_year)) continue; const st = off.get(d); if (st === "ABSENT" || st === "LEAVE_UNPAID") continue; days++; }
        unpaid = round2(days * daily);
        if (unpaid > 0) lines.push({ kind: "EARNING", category: "PAY", label: `Unpaid salary ${from} to ${e.sd} (${days} days × ${daily.toFixed(2)})`, amount: unpaid, auto: true });
      }
      const sepYear = Number(e.sd.slice(0, 4));
      const { rows: [paid13] } = await c.query(
        `select coalesce(sum(i.gross),0)::float8 as v from special_pay_items i join special_pay_runs r2 on r2.id = i.run_id where i.employee_id = $1 and r2.kind = 'THIRTEENTH' and r2.year = $2 and r2.status = 'FINALIZED'`, [e.id, sepYear]);
      const thirteenth = round2(Math.max(0, ((await basicEarned(c, e.id, sepYear)) + unpaid) / 12 - paid13.v));
      if (thirteenth > 0) lines.push({ kind: "EARNING", category: "PAY", label: `Pro-rated 13th month ${sepYear}`, amount: thirteenth, auto: true });
      const { rows: types } = await c.query("select id, name from leave_types where is_active and is_paid and days_per_year > 0 order by name");
      for (const t of types) {
        const bal = await balance(c, e.id, t.id, sepYear);
        if (bal.left > 0) lines.push({ kind: "EARNING", category: "PAY", label: `Unused ${t.name} (${bal.left} days × ${daily.toFixed(2)})`, amount: round2(bal.left * daily), auto: true });
      }
      if (!lines.length) throw new AppError(409, "Nothing is due for this employee yet. Add lines by hand if needed.");
      await saveItem(c, r.id, e.id, lines); n = 1;
    }
    await audit(c, { user: req.user!, action: "specialpay.create", entityType: "special_pay_run", entityId: r.id, summary: `${r.run_no} (${b.kind === "FINAL" ? "final pay" : `13th month ${b.year}`}) created for ${n} employee(s)` });
    return { id: r.id, run_no: r.run_no, employees: n };
  });
  res.status(201).json(out);
}));

async function draftRun(c: PoolClient, id: string) {
  const { rows: [r] } = await c.query("select id, run_no, kind, status, journal_entry_id from special_pay_runs where id = $1 for update", [id]);
  if (!r) throw new AppError(404, "Run not found");
  if (r.status !== "DRAFT") throw new AppError(409, `${r.run_no} is finalized and can't be changed`);
  return r;
}

// HR can edit everything on a draft: auto lines can be changed or removed, and tax or other deductions added.
specialPayRouter.put("/runs/:id/employees/:employeeId", write, wrap(async (req, res) => {
  const emp = z.string().uuid().parse(req.params.employeeId);
  const b = z.object({ lines: z.array(z.object({
    kind: z.enum(["EARNING", "DEDUCTION"]), category: z.enum(["PAY", "TAX", "CONTRIBUTION", "OTHER"]), label: z.string().trim().min(1).max(120), amount: z.coerce.number().min(0).max(100_000_000), auto: z.boolean().optional() })).max(40) }).parse(req.body);
  for (const l of b.lines) if (l.kind === "EARNING" ? l.category !== "PAY" : l.category === "PAY") throw new AppError(400, "Earnings use the Pay category; deductions use Tax, Contribution or Other");
  await withTx(async (c) => {
    const r = await draftRun(c, req.params.id);
    const { rows: [it] } = await c.query("select 1 as ok from special_pay_items where run_id = $1 and employee_id = $2", [r.id, emp]);
    if (!it) throw new AppError(404, "That employee isn't in this run");
    await saveItem(c, r.id, emp, b.lines.filter((l) => l.amount > 0));
    await audit(c, { user: req.user!, action: "specialpay.edit", entityType: "special_pay_run", entityId: r.id, summary: `${r.run_no} lines edited` });
  });
  res.json({ ok: true });
}));

specialPayRouter.delete("/runs/:id", write, wrap(async (req, res) => {
  await withTx(async (c) => { const r = await draftRun(c, req.params.id); await c.query("delete from special_pay_runs where id = $1", [r.id]); await audit(c, { user: req.user!, action: "specialpay.delete", entityType: "special_pay_run", entityId: r.id, summary: `${r.run_no} deleted` }); });
  res.json({ ok: true });
}));

specialPayRouter.post("/runs/:id/finalize", write, wrap(async (req, res) => {
  await withTx(async (c) => {
    const r = await draftRun(c, req.params.id);
    const { rows: [n] } = await c.query("select count(*)::int as n from special_pay_items where run_id = $1 and gross > 0", [r.id]);
    if (!n.n) throw new AppError(409, "This run has no pay in it");
    await c.query("update special_pay_runs set status = 'FINALIZED', finalized_by = $2, finalized_at = now() where id = $1", [r.id, req.user!.id]);
    await audit(c, { user: req.user!, action: "specialpay.finalize", entityType: "special_pay_run", entityId: r.id, summary: `${r.run_no} finalized` });
  });
  res.json({ ok: true });
}));

specialPayRouter.post("/runs/:id/post", post, wrap(async (req, res) => {
  const b = z.object({ cashAccount: z.enum(["1000", "1010"]).default("1010") }).parse(req.body ?? {});
  const out = await withTx(async (c) => {
    const { rows: [r] } = await c.query("select id, run_no, kind, year, status, pay_date::text as pay_date, journal_entry_id from special_pay_runs where id = $1 for update", [req.params.id]);
    if (!r) throw new AppError(404, "Run not found");
    if (r.status !== "FINALIZED") throw new AppError(409, "Finalize the run first, then post it to the books");
    if (r.journal_entry_id) throw new AppError(409, `${r.run_no} is already posted`);
    const { rows: [t] } = await c.query(
      `select coalesce(sum(case when l.kind = 'EARNING' then l.amount end),0)::float8 as expense,
              coalesce(sum(case when l.kind = 'DEDUCTION' and l.category = 'TAX' then l.amount end),0)::float8 as tax,
              coalesce(sum(case when l.kind = 'DEDUCTION' and l.category = 'CONTRIBUTION' then l.amount end),0)::float8 as contributions,
              coalesce(sum(case when l.kind = 'DEDUCTION' and l.category = 'OTHER' then l.amount end),0)::float8 as other,
              (select coalesce(sum(net),0)::float8 from special_pay_items where run_id = $1) as net
         from special_pay_lines l join special_pay_items i on i.id = l.item_id where i.run_id = $1`, [r.id]);
    const je = await postPayroll(c, { date: r.pay_date, description: `${r.kind === "FINAL" ? "Final pay" : `13th month ${r.year}`} ${r.run_no}`, reference: r.run_no, sourceType: "SPECIAL_PAY", sourceId: r.id, userId: req.user!.id, cashAccount: b.cashAccount, expenseAccount: "6020", t });
    await c.query("update special_pay_runs set journal_entry_id = $2, posted_at = now() where id = $1", [r.id, je.id]);
    await audit(c, { user: req.user!, action: "specialpay.post", entityType: "special_pay_run", entityId: r.id, summary: `${r.run_no} posted as ${je.entry_no}` });
    return { entry_no: je.entry_no };
  });
  res.status(201).json(out);
}));

specialPayRouter.post("/runs/:id/unpost", post, wrap(async (req, res) => {
  await withTx(async (c) => {
    const { rows: [r] } = await c.query("select id, run_no, journal_entry_id from special_pay_runs where id = $1 for update", [req.params.id]);
    if (!r) throw new AppError(404, "Run not found");
    if (!r.journal_entry_id) throw new AppError(409, `${r.run_no} is not posted`);
    await reverseEntry(c, r.journal_entry_id, req.user!.id, `${r.run_no} un-posted`);
    await c.query("update special_pay_runs set journal_entry_id = null, posted_at = null where id = $1", [r.id]);
    await audit(c, { user: req.user!, action: "specialpay.unpost", entityType: "special_pay_run", entityId: r.id, summary: `${r.run_no} removed from the books` });
  });
  res.json({ ok: true });
}));
