import { Router } from "express";
import { z } from "zod";
import type { PoolClient } from "pg";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";
import { isRestDay, logTags } from "../services/payroll";

/** Attendance, holidays and leave. HR changes them; management can read. */
export const holidaysRouter = Router();
export const attendanceRouter = Router();
export const leaveRouter = Router();
for (const r of [holidaysRouter, attendanceRouter, leaveRouter]) { uuidParams(r, "id"); r.use(requireAuth, requireRole("hr", "management")); }
const write = requireRole("hr");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");
const optStr = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);
const time = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, "Use HH:MM").nullish().or(z.literal("")).transform((v) => v || null);

// ---- Holidays ---------------------------------------------------------------------
holidaysRouter.get("/", wrap(async (req, res) => {
  const year = z.coerce.number().int().min(2000).max(2100).optional().parse(req.query.year);
  res.json({ items: await query("select id, holiday_date::text as holiday_date, name, kind from holidays where ($1::int is null or extract(year from holiday_date) = $1) order by holiday_date", [year ?? null]) });
}));
holidaysRouter.post("/", write, wrap(async (req, res) => {
  const b = z.object({ holidayDate: date, name: z.string().trim().min(2).max(80), kind: z.enum(["REGULAR", "SPECIAL"]) }).parse(req.body);
  const row = await withTx(async (c) => {
    const { rows: [h] } = await c.query("insert into holidays (holiday_date, name, kind) values ($1,$2,$3) returning id, holiday_date::text as holiday_date, name, kind", [b.holidayDate, b.name, b.kind])
      .catch((e: any) => { throw e?.code === "23505" ? new AppError(409, "That date is already a holiday") : e; });
    await audit(c, { user: req.user!, action: "holiday.create", entityType: "holiday", entityId: h.id, summary: `${h.name} on ${h.holiday_date}` });
    return h;
  });
  res.status(201).json(row);
}));
holidaysRouter.delete("/:id", write, wrap(async (req, res) => {
  const [h] = await query("delete from holidays where id = $1 returning name", [req.params.id]);
  if (!h) throw new AppError(404, "Holiday not found");
  res.json({ ok: true });
}));

// ---- Attendance -------------------------------------------------------------------
/** Dates already paid in a finalized payroll cannot be changed. */
export async function paidLock(c: Pick<PoolClient, "query">, employeeId: string, d: string) {
  const { rows } = await c.query(
    `select p.period_no from payslips s join payroll_periods p on p.id = s.period_id where s.employee_id = $1 and p.status = 'FINALIZED' and $2::date between p.date_from and p.date_to limit 1`, [employeeId, d]);
  return rows[0]?.period_no as string | undefined;
}

attendanceRouter.get("/day", wrap(async (req, res) => {
  const d = date.parse(req.query.date);
  const rows = await query(
    `select e.id as employee_id, e.employee_no, e.last_name || ', ' || e.first_name as name, e.days_per_year, e.hours_per_day::float8 as hours_per_day, to_char(e.shift_start,'HH24:MI') as shift_start, to_char(e.shift_end,'HH24:MI') as shift_end,
            dep.name as department_name, a.id as attendance_id, a.status, to_char(a.time_in,'HH24:MI') as time_in, to_char(a.time_out,'HH24:MI') as time_out,
            a.late_minutes, a.undertime_minutes, a.worked_hours::float8 as worked_hours, a.ot_hours::float8 as ot_hours, a.remarks, a.leave_request_id
       from employees e left join setup_items dep on dep.id = e.department_id left join attendance a on a.employee_id = e.id and a.work_date = $1
      where e.date_hired <= $1 and (e.separation_date is null or e.separation_date >= $1) order by e.last_name, e.first_name`, [d]);
  const [h] = await query("select name, kind from holidays where holiday_date = $1", [d]);
  const logs = await query("select employee_id, kind, to_char(logged_at at time zone 'Asia/Manila','HH24:MI') as clock, logged_at from time_logs where work_date = $1 order by logged_at", [d]);
  const byEmp = new Map<string, any[]>();
  for (const l of logs) (byEmp.get(l.employee_id) ?? byEmp.set(l.employee_id, []).get(l.employee_id)!).push(l);
  res.json({ date: d, holiday: h ?? null, items: rows.map((r: any) => {
    const ls = byEmp.get(r.employee_id) ?? [];
    const first = ls.find((l) => l.kind === "IN");
    const last = first ? [...ls].reverse().find((l) => l.kind === "OUT" && l.logged_at > first.logged_at) : null;
    const log_in: string | null = first?.clock ?? null, log_out: string | null = last?.clock ?? null;
    let suggest = { late: 0, under: 0, over: 0 };
    if (log_in && r.shift_start) suggest = logTags(r.shift_start, r.shift_end, log_in, log_out);
    return { ...r, rest: isRestDay(d, r.days_per_year), log_in, log_out, suggest_late: suggest.late, suggest_under: suggest.under, suggest_over_minutes: suggest.over };
  }) });
}));

attendanceRouter.put("/day", write, wrap(async (req, res) => {
  const b = z.object({ date, items: z.array(z.object({
    employeeId: z.string().uuid(), status: z.enum(["PRESENT", "ABSENT", "LEAVE_PAID", "LEAVE_UNPAID"]).nullish().or(z.literal("")).transform((v) => v || null),
    timeIn: time, timeOut: time, otHours: z.coerce.number().min(0).max(24).default(0),
    lateMinutes: z.coerce.number().int().min(0).max(1440).default(0), undertimeMinutes: z.coerce.number().int().min(0).max(1440).default(0), remarks: optStr(120),
  })).max(1000) }).parse(req.body);
  const out = await withTx(async (c) => {
    let saved = 0; const skipped: string[] = [];
    for (const it of b.items) {
      const { rows: [e] } = await c.query("select employee_no, shift_start::text as ss, shift_end::text as se, break_minutes, hours_per_day::float8 as hpd, date_hired::text as dh, separation_date::text as sd from employees where id = $1", [it.employeeId]);
      if (!e) throw new AppError(404, "Employee not found");
      if (b.date < e.dh || (e.sd && b.date > e.sd)) { skipped.push(`${e.employee_no}: not employed on that date`); continue; }
      const lock = await paidLock(c, it.employeeId, b.date);
      if (lock) { skipped.push(`${e.employee_no}: already paid in ${lock}`); continue; }
      const { rows: [cur] } = await c.query("select leave_request_id from attendance where employee_id = $1 and work_date = $2", [it.employeeId, b.date]);
      if (cur?.leave_request_id) { skipped.push(`${e.employee_no}: set by an approved leave`); continue; }
      if (!it.status) { await c.query("delete from attendance where employee_id = $1 and work_date = $2", [it.employeeId, b.date]); continue; }
      // A present day always counts as a full day. Late, undertime and overtime are typed in by HR (the time logs only suggest them).
      const present = it.status === "PRESENT";
      const late = present ? it.lateMinutes : 0, under = present ? it.undertimeMinutes : 0, worked: number | null = present ? e.hpd : null;
      if (it.status !== "PRESENT" && (it.timeIn || it.timeOut)) throw new AppError(400, `${e.employee_no}: clock times only apply to a present day`);
      await c.query(
        `insert into attendance (employee_id, work_date, status, time_in, time_out, late_minutes, undertime_minutes, worked_hours, ot_hours, remarks, updated_by, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now())
         on conflict (employee_id, work_date) do update set status = excluded.status, time_in = excluded.time_in, time_out = excluded.time_out, late_minutes = excluded.late_minutes,
           undertime_minutes = excluded.undertime_minutes, worked_hours = excluded.worked_hours, ot_hours = excluded.ot_hours, remarks = excluded.remarks, updated_by = excluded.updated_by, updated_at = now()`,
        [it.employeeId, b.date, it.status, it.timeIn, it.timeOut, late, under, worked, it.status === "PRESENT" ? it.otHours : 0, it.remarks, req.user!.id]);
      saved++;
    }
    await audit(c, { user: req.user!, action: "attendance.save", entityType: "attendance", summary: `Attendance for ${b.date}: ${saved} saved` });
    return { saved, skipped };
  });
  res.json(out);
}));

/**
 * Fills late, undertime and absences for every employee over a date range from the time logs, so HR does not
 * have to do it one person at a time. Paid days, leave days and holidays are never touched.
 */
attendanceRouter.post("/auto-fill", write, wrap(async (req, res) => {
  const b = z.object({ from: date, to: date, markAbsent: z.boolean().default(true), overwrite: z.boolean().default(false) }).parse(req.body);
  if (b.to < b.from) throw new AppError(400, "The end date is before the start date");
  const out = await withTx(async (c) => {
    const { rows: [t] } = await c.query("select (now() at time zone 'Asia/Manila')::date::text as today");
    const last = b.to < t.today ? b.to : t.today;                                   // never mark a day that has not happened yet
    const { rows: emps } = await c.query(
      `select id, employee_no, shift_start::text as ss, shift_end::text as se, hours_per_day::float8 as hpd, days_per_year, date_hired::text as dh, separation_date::text as sd
         from employees where status = 'ACTIVE' or (separation_date is not null and separation_date >= $1)`, [b.from]);
    const { rows: hol } = await c.query("select holiday_date::text as d from holidays where holiday_date between $1 and $2", [b.from, b.to]);
    const holidays = new Set(hol.map((h: any) => h.d));
    const { rows: logs } = await c.query(
      `select employee_id, work_date::text as d, kind, to_char(logged_at at time zone 'Asia/Manila','HH24:MI') as clock, logged_at
         from time_logs where work_date between $1 and $2 order by logged_at`, [b.from, b.to]);
    const byKey = new Map<string, any[]>();
    for (const l of logs) { const k = `${l.employee_id}|${l.d}`; (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(l); }
    const usesClock = new Set<string>(logs.map((l: any) => l.employee_id));
    const { rows: att } = await c.query("select employee_id, work_date::text as d, status, time_in::text as ti, time_out::text as tout, late_minutes, undertime_minutes, leave_request_id from attendance where work_date between $1 and $2", [b.from, b.to]);
    const attBy = new Map<string, any>(att.map((a: any) => [`${a.employee_id}|${a.d}`, a]));
    const { rows: locked } = await c.query(
      `select s.employee_id, p.date_from::text as f, p.date_to::text as t from payslips s join payroll_periods p on p.id = s.period_id
        where p.status = 'FINALIZED' and p.date_from <= $2 and p.date_to >= $1`, [b.from, b.to]);

    let late = 0, under = 0, absent = 0, present = 0, skipped = 0;
    const days: string[] = [];
    for (let d = new Date(`${b.from}T00:00:00Z`); d.toISOString().slice(0, 10) <= last; d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
    for (const e of emps) for (const day of days) {
      if (day < e.dh || (e.sd && day > e.sd)) continue;
      if (locked.some((l: any) => l.employee_id === e.id && day >= l.f && day <= l.t)) { skipped++; continue; }
      const cur = attBy.get(`${e.id}|${day}`);
      if (cur?.leave_request_id) continue;
      const ls = byKey.get(`${e.id}|${day}`) ?? [];
      const first = ls.find((l) => l.kind === "IN");
      if (first) {
        const out = [...ls].reverse().find((l) => l.kind === "OUT" && l.logged_at > first.logged_at);
        const tag = logTags(e.ss.slice(0, 5), e.se.slice(0, 5), first.clock, out?.clock ?? null);
        if (cur && cur.status !== "PRESENT") { skipped++; continue; }              // HR marked it otherwise; leave it
        const keep = cur && !b.overwrite && (cur.late_minutes > 0 || cur.undertime_minutes > 0);
        const L = keep ? cur.late_minutes : tag.late, U = keep ? cur.undertime_minutes : tag.under;
        await c.query(
          `insert into attendance (employee_id, work_date, status, time_in, time_out, late_minutes, undertime_minutes, worked_hours, remarks, updated_by, updated_at)
           values ($1,$2,'PRESENT',$3,$4,$5,$6,$7,'Auto from time logs',$8, now())
           on conflict (employee_id, work_date) do update set time_in = coalesce(attendance.time_in, excluded.time_in), time_out = coalesce(attendance.time_out, excluded.time_out),
             late_minutes = excluded.late_minutes, undertime_minutes = excluded.undertime_minutes, worked_hours = excluded.worked_hours, updated_by = excluded.updated_by, updated_at = now()`,
          [e.id, day, first.clock, out?.clock ?? null, L, U, e.hpd, req.user!.id]);
        if (!cur) present++;
        if (L > 0) late++;
        if (U > 0) under++;
      } else if (b.markAbsent && !cur && usesClock.has(e.id) && !holidays.has(day) && !isRestDay(day, e.days_per_year)) {
        await c.query("insert into attendance (employee_id, work_date, status, worked_hours, remarks, updated_by, updated_at) values ($1,$2,'ABSENT',null,'Auto: no time logs',$3, now())", [e.id, day, req.user!.id]);
        absent++;
      }
    }
    await audit(c, { user: req.user!, action: "attendance.autofill", entityType: "attendance", summary: `Auto-filled ${b.from} to ${b.to}: ${late} late, ${under} undertime, ${absent} absent, ${present} present added` });
    return { late, undertime: under, absent, presentAdded: present, skippedPaidOrOther: skipped };
  });
  res.json(out);
}));

attendanceRouter.get("/employee/:id", wrap(async (req, res) => {
  const q = z.object({ from: date, to: date }).parse(req.query);
  const [e] = await query("select id, employee_no, last_name || ', ' || first_name as name, days_per_year from employees where id = $1", [req.params.id]);
  if (!e) throw new AppError(404, "Employee not found");
  const recs = await query(
    `select work_date::text as work_date, status, to_char(time_in,'HH24:MI') as time_in, to_char(time_out,'HH24:MI') as time_out, late_minutes, undertime_minutes, worked_hours::float8 as worked_hours, ot_hours::float8 as ot_hours, remarks
       from attendance where employee_id = $1 and work_date between $2 and $3 order by work_date`, [e.id, q.from, q.to]);
  const hol = await query("select holiday_date::text as d, name, kind from holidays where holiday_date between $1 and $2", [q.from, q.to]);
  const byDate = new Map(recs.map((r: any) => [r.work_date, r])); const hmap = new Map(hol.map((h: any) => [h.d, h]));
  const days: any[] = []; const start = new Date(`${q.from}T00:00:00Z`), end = new Date(`${q.to}T00:00:00Z`);
  if ((end.getTime() - start.getTime()) / 86400000 > 400) throw new AppError(400, "Choose a range of up to a year");
  for (let t = start; t <= end; t = new Date(t.getTime() + 86400000)) {
    const d = t.toISOString().slice(0, 10); const r = byDate.get(d) as any; const h = hmap.get(d) as any;
    days.push({ date: d, rest: isRestDay(d, e.days_per_year), holiday: h?.kind ?? null, holiday_name: h?.name ?? null, ...(r ?? { status: null }) });
  }
  const sum = (f: (r: any) => number) => recs.reduce((s: number, r: any) => s + f(r), 0);
  res.json({ employee: e, days, totals: { present: recs.filter((r: any) => r.status === "PRESENT").length, absent: recs.filter((r: any) => r.status === "ABSENT").length,
    leave: recs.filter((r: any) => r.status.startsWith("LEAVE")).length, lateMinutes: sum((r) => r.late_minutes + r.undertime_minutes), otHours: sum((r) => r.ot_hours) } });
}));

// ---- Leave ------------------------------------------------------------------------
leaveRouter.get("/types", wrap(async (_req, res) => { res.json({ items: await query("select id, code, name, days_per_year::float8 as days_per_year, is_paid, is_active from leave_types order by is_active desc, name") }); }));
leaveRouter.post("/types", write, wrap(async (req, res) => {
  const b = z.object({ code: z.string().trim().min(2).max(10).transform((s) => s.toUpperCase()), name: z.string().trim().min(2).max(60), daysPerYear: z.coerce.number().min(0).max(366), isPaid: z.boolean().default(true) }).parse(req.body);
  const [t] = await query("insert into leave_types (code, name, days_per_year, is_paid) values ($1,$2,$3,$4) returning id", [b.code, b.name, b.daysPerYear, b.isPaid]).catch((e: any) => { throw e?.code === "23505" ? new AppError(409, "That code is already used") : e; });
  res.status(201).json(t);
}));
leaveRouter.patch("/types/:id", write, wrap(async (req, res) => {
  const b = z.object({ name: z.string().trim().min(2).max(60), daysPerYear: z.coerce.number().min(0).max(366), isPaid: z.boolean(), isActive: z.boolean() }).parse(req.body);
  const [t] = await query("update leave_types set name = $2, days_per_year = $3, is_paid = $4, is_active = $5 where id = $1 returning id", [req.params.id, b.name, b.daysPerYear, b.isPaid, b.isActive]);
  if (!t) throw new AppError(404, "Leave type not found");
  res.json(t);
}));

const REQ_SQL = `select r.id, r.request_no, r.status, r.date_from::text as date_from, r.date_to::text as date_to, r.days::float8 as days, r.reason, r.created_at, r.decided_at,
    e.id as employee_id, e.employee_no, e.last_name || ', ' || e.first_name as employee_name, t.code as type_code, t.name as type_name, t.is_paid, d.name as decided_by_name
  from leave_requests r join employees e on e.id = r.employee_id join leave_types t on t.id = r.leave_type_id left join users d on d.id = r.decided_by`;

leaveRouter.get("/requests", wrap(async (req, res) => {
  const q = z.object({ status: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED"]).optional(), employeeId: z.string().uuid().optional() }).parse(req.query);
  res.json({ items: await query(`${REQ_SQL} where ($1::text is null or r.status = $1) and ($2::uuid is null or r.employee_id = $2) order by r.date_from desc, r.created_at desc limit 300`, [q.status ?? null, q.employeeId ?? null]) });
}));

/** Working days in the range for this employee: rest days and holidays do not count. */
export async function leaveDays(c: Pick<PoolClient, "query">, employeeId: string, from: string, to: string) {
  const { rows: [e] } = await c.query("select days_per_year, date_hired::text as dh from employees where id = $1", [employeeId]);
  if (!e) throw new AppError(404, "Employee not found");
  const { rows: hol } = await c.query("select holiday_date::text as d from holidays where holiday_date between $1 and $2", [from, to]);
  const hs = new Set(hol.map((h: any) => h.d)); const out: string[] = [];
  const start = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`);
  if ((end.getTime() - start.getTime()) / 86400000 > 366) throw new AppError(400, "A leave request can cover at most a year");
  for (let t = start; t <= end; t = new Date(t.getTime() + 86400000)) { const d = t.toISOString().slice(0, 10); if (!isRestDay(d, e.days_per_year) && !hs.has(d)) out.push(d); }
  return out;
}
/** Credit for one employee, one type, one year: the type's yearly days plus any HR adjustments. */
export async function balance(c: Pick<PoolClient, "query">, employeeId: string, typeId: string, year: number) {
  const { rows: [t] } = await c.query("select days_per_year::float8 as credit from leave_types where id = $1", [typeId]);
  const { rows: [a] } = await c.query("select coalesce(sum(days),0)::float8 as adj from leave_adjustments where employee_id = $1 and leave_type_id = $2 and year = $3", [employeeId, typeId, year]);
  const { rows: [u] } = await c.query("select coalesce(sum(days),0)::float8 as used from leave_requests where employee_id = $1 and leave_type_id = $2 and status = 'APPROVED' and extract(year from date_from) = $3", [employeeId, typeId, year]);
  const credit = Math.max(0, t.credit + a.adj) as number;
  return { credit, base: t.credit as number, adjustment: a.adj as number, used: u.used as number, left: credit - u.used };
}

leaveRouter.get("/balances", wrap(async (req, res) => {
  const year = z.coerce.number().int().min(2000).max(2100).default(new Date().getFullYear()).parse(req.query.year);
  const types = await query("select id, code, name, days_per_year::float8 as credit, is_paid from leave_types where is_active and days_per_year > 0 order by name");
  const used = await query("select employee_id, leave_type_id, sum(days)::float8 as used from leave_requests where status = 'APPROVED' and extract(year from date_from) = $1 group by 1,2", [year]);
  const adj = await query("select employee_id, leave_type_id, sum(days)::float8 as adj from leave_adjustments where year = $1 group by 1,2", [year]);
  const emps = await query("select id, employee_no, last_name || ', ' || first_name as name from employees where status = 'ACTIVE' order by last_name, first_name");
  res.json({ year, types, items: emps.map((e: any) => ({ ...e, balances: Object.fromEntries(types.map((t: any) => {
    const u = used.find((x: any) => x.employee_id === e.id && x.leave_type_id === t.id)?.used ?? 0;
    const a = adj.find((x: any) => x.employee_id === e.id && x.leave_type_id === t.id)?.adj ?? 0;
    return [t.id, { used: u, adjustment: a, credit: Math.max(0, t.credit + a), left: Math.max(0, t.credit + a) - u }]; })) })) });
}));

leaveRouter.get("/adjustments", wrap(async (req, res) => {
  const q = z.object({ employeeId: z.string().uuid().optional(), year: z.coerce.number().int().min(2000).max(2100).optional() }).parse(req.query);
  const items = await query(
    `select a.id, a.year, a.days::float8 as days, a.note, a.created_at, e.employee_no, e.last_name || ', ' || e.first_name as employee_name, t.name as type_name, u.name as created_by_name
       from leave_adjustments a join employees e on e.id = a.employee_id join leave_types t on t.id = a.leave_type_id left join users u on u.id = a.created_by
      where ($1::uuid is null or a.employee_id = $1) and ($2::int is null or a.year = $2) order by a.created_at desc limit 200`, [q.employeeId ?? null, q.year ?? null]);
  res.json({ items });
}));

leaveRouter.post("/adjustments", write, wrap(async (req, res) => {
  const b = z.object({ employeeId: z.string().uuid(), leaveTypeId: z.string().uuid(), year: z.coerce.number().int().min(2000).max(2100),
    days: z.coerce.number().refine((n) => n !== 0 && Math.abs(n) <= 60, "Enter days between -60 and 60, not 0"), note: z.string().trim().min(3, "Add a short note").max(200) }).parse(req.body);
  const row = await withTx(async (c) => {
    const { rows: [t] } = await c.query("select name, days_per_year::float8 as credit from leave_types where id = $1", [b.leaveTypeId]);
    if (!t) throw new AppError(404, "Leave type not found");
    if (t.credit <= 0) throw new AppError(400, `${t.name} has no yearly limit, so there are no credits to adjust`);
    const { rows: [e] } = await c.query("select 1 as ok from employees where id = $1", [b.employeeId]);
    if (!e) throw new AppError(404, "Employee not found");
    const bal = await balance(c, b.employeeId, b.leaveTypeId, b.year);
    if (bal.base + bal.adjustment + b.days < bal.used) throw new AppError(409, `That would leave fewer credits (${bal.base + bal.adjustment + b.days}) than the ${bal.used} day(s) already used`);
    const { rows: [r] } = await c.query("insert into leave_adjustments (employee_id, leave_type_id, year, days, note, created_by) values ($1,$2,$3,$4,$5,$6) returning id", [b.employeeId, b.leaveTypeId, b.year, b.days, b.note, req.user!.id]);
    await audit(c, { user: req.user!, action: "leave.adjust", entityType: "leave_adjustment", entityId: r.id, summary: `${t.name} ${b.days > 0 ? "+" : ""}${b.days} day(s) for ${b.year}: ${b.note}` });
    return r;
  });
  res.status(201).json(row);
}));

leaveRouter.delete("/adjustments/:id", write, wrap(async (req, res) => {
  await withTx(async (c) => {
    const { rows: [a] } = await c.query("select id, employee_id, leave_type_id, year, days::float8 as days from leave_adjustments where id = $1 for update", [req.params.id]);
    if (!a) throw new AppError(404, "Adjustment not found");
    const bal = await balance(c, a.employee_id, a.leave_type_id, a.year);
    if (bal.base + bal.adjustment - a.days < bal.used) throw new AppError(409, "Removing this would leave fewer credits than the days already used");
    await c.query("delete from leave_adjustments where id = $1", [a.id]);
    await audit(c, { user: req.user!, action: "leave.adjust.remove", entityType: "leave_adjustment", entityId: a.id, summary: `Removed adjustment of ${a.days} day(s) for ${a.year}` });
  });
  res.json({ ok: true });
}));

leaveRouter.post("/requests", write, wrap(async (req, res) => {
  const b = z.object({ employeeId: z.string().uuid(), leaveTypeId: z.string().uuid(), dateFrom: date, dateTo: date, reason: optStr(200) }).parse(req.body);
  if (b.dateTo < b.dateFrom) throw new AppError(400, "The end date is before the start date");
  const row = await withTx(async (c) => {
    const { rows: [t] } = await c.query("select is_active from leave_types where id = $1", [b.leaveTypeId]);
    if (!t?.is_active) throw new AppError(404, "Leave type not found");
    const days = await leaveDays(c, b.employeeId, b.dateFrom, b.dateTo);
    if (!days.length) throw new AppError(400, "There are no working days in that range");
    const { rows: [r] } = await c.query("insert into leave_requests (employee_id, leave_type_id, date_from, date_to, days, reason, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id, request_no",
      [b.employeeId, b.leaveTypeId, b.dateFrom, b.dateTo, days.length, b.reason, req.user!.id]);
    await audit(c, { user: req.user!, action: "leave.create", entityType: "leave_request", entityId: r.id, summary: `${r.request_no} requested (${days.length} days)` });
    return { ...r, days: days.length };
  });
  res.status(201).json(row);
}));

leaveRouter.post("/requests/:id/approve", write, wrap(async (req, res) => {
  await withTx(async (c) => {
    const { rows: [r] } = await c.query("select r.*, t.is_paid, t.days_per_year::float8 as credit from leave_requests r join leave_types t on t.id = r.leave_type_id where r.id = $1 for update of r", [req.params.id]);
    if (!r) throw new AppError(404, "Leave request not found");
    if (r.status !== "PENDING") throw new AppError(409, `This request is already ${r.status.toLowerCase()}`);
    const dates = await leaveDays(c, r.employee_id, String(r.date_from).slice(0, 10), String(r.date_to).slice(0, 10)); // recount: holidays may have changed
    if (!dates.length) throw new AppError(409, "There are no working days left in that range");
    if (r.is_paid && r.credit > 0) {
      const bal = await balance(c, r.employee_id, r.leave_type_id, new Date(r.date_from).getUTCFullYear());
      if (dates.length > bal.left) throw new AppError(409, `Not enough leave credits: ${bal.left} day(s) left this year, ${dates.length} requested`);
    }
    for (const d of dates) {
      const lock = await paidLock(c, r.employee_id, d); if (lock) throw new AppError(409, `${d} is already paid in ${lock}`);
      const { rows: [ex] } = await c.query("select status, leave_request_id from attendance where employee_id = $1 and work_date = $2", [r.employee_id, d]);
      if (ex && ex.status === "PRESENT") throw new AppError(409, `The employee is marked present on ${d}. Clear that day first.`);
      await c.query(
        `insert into attendance (employee_id, work_date, status, remarks, leave_request_id, updated_by) values ($1,$2,$3,$4,$5,$6)
         on conflict (employee_id, work_date) do update set status = excluded.status, remarks = excluded.remarks, leave_request_id = excluded.leave_request_id, time_in = null, time_out = null,
           late_minutes = 0, undertime_minutes = 0, worked_hours = null, ot_hours = 0, updated_by = excluded.updated_by, updated_at = now()`,
        [r.employee_id, d, r.is_paid ? "LEAVE_PAID" : "LEAVE_UNPAID", r.request_no, r.id, req.user!.id]);
    }
    await c.query("update leave_requests set status = 'APPROVED', days = $2, decided_by = $3, decided_at = now() where id = $1", [r.id, dates.length, req.user!.id]);
    await audit(c, { user: req.user!, action: "leave.approve", entityType: "leave_request", entityId: r.id, summary: `${r.request_no} approved (${dates.length} days)` });
  });
  res.json({ ok: true });
}));

leaveRouter.post("/requests/:id/reject", write, wrap(async (req, res) => {
  const [r] = await query("update leave_requests set status = 'REJECTED', decided_by = $2, decided_at = now() where id = $1 and status = 'PENDING' returning id", [req.params.id, req.user!.id]);
  if (!r) throw new AppError(409, "Only a pending request can be rejected");
  res.json({ ok: true });
}));

leaveRouter.post("/requests/:id/cancel", write, wrap(async (req, res) => {
  await withTx(async (c) => {
    const { rows: [r] } = await c.query("select id, status, employee_id from leave_requests where id = $1 for update", [req.params.id]);
    if (!r) throw new AppError(404, "Leave request not found");
    if (!["PENDING", "APPROVED"].includes(r.status)) throw new AppError(409, "This request is already closed");
    const { rows: days } = await c.query("select work_date::text as d from attendance where leave_request_id = $1", [r.id]);
    for (const d of days) { const lock = await paidLock(c, r.employee_id, d.d); if (lock) throw new AppError(409, `${d.d} is already paid in ${lock}, so this leave can't be cancelled`); }
    await c.query("delete from attendance where leave_request_id = $1", [r.id]);
    await c.query("update leave_requests set status = 'CANCELLED', decided_by = $2, decided_at = now() where id = $1", [r.id, req.user!.id]);
  });
  res.json({ ok: true });
}));

// ---- Notices of absence sent from the employee app ----------------------------------
leaveRouter.get("/notices", wrap(async (req, res) => {
  const st = z.enum(["PENDING", "ACKNOWLEDGED"]).optional().parse(req.query.status);
  const items = await query(
    `select n.id, n.notice_no, n.notice_date::text as notice_date, n.kind, n.reason, n.status, n.hr_note, n.created_at, n.acknowledged_at,
            e.employee_no, e.last_name || ', ' || e.first_name as employee_name, u.name as acknowledged_by_name
       from absence_notices n join employees e on e.id = n.employee_id left join users u on u.id = n.acknowledged_by
      where ($1::text is null or n.status = $1) order by (n.status = 'PENDING') desc, n.notice_date desc, n.created_at desc limit 200`, [st ?? null]);
  res.json({ items });
}));

leaveRouter.post("/notices/:id/acknowledge", write, wrap(async (req, res) => {
  const b = z.object({ note: z.string().trim().max(300).optional() }).parse(req.body ?? {});
  const [n] = await query("update absence_notices set status = 'ACKNOWLEDGED', hr_note = $2, acknowledged_by = $3, acknowledged_at = now() where id = $1 and status = 'PENDING' returning id, notice_no", [req.params.id, b.note || null, req.user!.id]);
  if (!n) throw new AppError(409, "That notice was already acknowledged or does not exist");
  await withTx((c) => audit(c, { user: req.user!, action: "notice.acknowledge", entityType: "absence_notice", entityId: n.id, summary: `Acknowledged ${n.notice_no}` }));
  res.json({ ok: true });
}));

