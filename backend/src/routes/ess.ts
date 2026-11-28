import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { uuidParams } from "../middleware/validateUuid";
import { essLoginLimiter } from "../middleware/rateLimit";
import { audit } from "../services/audit";
import { requireStaff, signStaffToken } from "../services/essAuth";
import { isRestDay } from "../services/payroll";
import { hashPin, PIN_RE } from "../services/timeclock";
import { balance, leaveDays } from "./hrTime";

/** Employee self-service: what a staff member sees and does for themselves. Everything is scoped to the signed-in employee. */
export const essRouter = Router();
uuidParams(essRouter, "id");

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");
const phToday = async () => (await query("select (now() at time zone 'Asia/Manila')::date::text as d"))[0].d as string;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const safeEqual = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// Wrong sign-ins are counted per email address: 5 misses in 15 minutes locks that address for 15 minutes.
const misses = new Map<string, { n: number; first: number; until: number }>();
const WINDOW = 15 * 60_000, MAX = 5;
const lockedMinutes = (k: string) => { const m = misses.get(k); return m && m.until > Date.now() ? Math.ceil((m.until - Date.now()) / 60_000) : 0; };
function miss(k: string) {
  const now = Date.now(); let m = misses.get(k);
  if (!m || now - m.first > WINDOW) m = { n: 0, first: now, until: 0 };
  m.n++; if (m.n >= MAX) m.until = now + WINDOW; misses.set(k, m);
  if (misses.size > 5000) for (const [key, v] of misses) if (now - v.first > WINDOW && v.until < now) misses.delete(key);
}
export const resetStaffLocks = () => misses.clear();

essRouter.post("/login", essLoginLimiter, wrap(async (req, res) => {
  const b = z.object({ email: z.string().trim().toLowerCase().email("Enter your work email"), pin: z.string().regex(PIN_RE, "Your PIN is 6 digits") }).parse(req.body);
  const wait = lockedMinutes(b.email);
  if (wait) throw new AppError(429, `Too many wrong tries. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`);
  const rows = await query("select id, pin_hash, pin_set_at from employees where lower(email) = $1 and status = 'ACTIVE' and pin_hash is not null", [b.email]);
  // The email must match exactly one active employee; the PIN is compared in constant time. The same message covers every way to fail.
  const e = rows.length === 1 ? rows[0] : null;
  if (!e || !safeEqual(hashPin(b.pin), e.pin_hash)) { miss(b.email); throw new AppError(401, "Email or PIN is incorrect"); }
  misses.delete(b.email);
  res.json({ token: signStaffToken(e.id, e.pin_set_at) });
}));

essRouter.use(requireStaff);

essRouter.get("/me", wrap(async (req, res) => {
  const id = req.staff!.id; const today = await phToday();
  const [e] = await query(
    `select e.id, e.employee_no, e.first_name, e.last_name, e.last_name || ', ' || e.first_name as name, e.email, e.employment_status, e.pay_frequency, e.date_hired::text as date_hired,
            to_char(e.shift_start,'HH24:MI') as shift_start, to_char(e.shift_end,'HH24:MI') as shift_end, dep.name as department_name, pos.name as position_name
       from employees e left join setup_items dep on dep.id = e.department_id left join setup_items pos on pos.id = e.position_id where e.id = $1`, [id]);
  const [a] = await query("select status, to_char(time_in,'HH24:MI') as time_in, to_char(time_out,'HH24:MI') as time_out, late_minutes from attendance where employee_id = $1 and work_date = $2", [id, today]);
  const [pending] = await query("select (select count(*) from leave_requests where employee_id = $1 and status = 'PENDING')::int as leave, (select count(*) from absence_notices where employee_id = $1 and status = 'PENDING')::int as notices", [id]);
  const [pay] = await query(
    `select s.id, p.period_no, p.pay_date::text as pay_date, s.net::float8 as net from payslips s join payroll_periods p on p.id = s.period_id
      where s.employee_id = $1 and p.status = 'FINALIZED' order by p.pay_date desc limit 1`, [id]);
  res.json({ employee: e, today, attendanceToday: a ?? null, pending, latestPayslip: pay ?? null });
}));

// ---- Attendance -------------------------------------------------------------------
essRouter.get("/attendance", wrap(async (req, res) => {
  const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-11").default((await phToday()).slice(0, 7)).parse(req.query.month);
  const from = `${month}-01`; const to = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
  const [e] = await query("select days_per_year, date_hired::text as date_hired from employees where id = $1", [req.staff!.id]);
  const recs = await query(
    `select work_date::text as work_date, status, to_char(time_in,'HH24:MI') as time_in, to_char(time_out,'HH24:MI') as time_out, late_minutes, undertime_minutes, worked_hours::float8 as worked_hours, ot_hours::float8 as ot_hours, remarks
       from attendance where employee_id = $1 and work_date between $2 and $3 order by work_date`, [req.staff!.id, from, to]);
  const hol = await query("select holiday_date::text as d, name, kind from holidays where holiday_date between $1 and $2", [from, to]);
  const byDate = new Map(recs.map((r: any) => [r.work_date, r])); const hmap = new Map(hol.map((h: any) => [h.d, h]));
  const days: any[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = byDate.get(d) as any; const h = hmap.get(d) as any;
    days.push({ date: d, rest: isRestDay(d, e.days_per_year), holiday: h?.kind ?? null, holiday_name: h?.name ?? null, status: r?.status ?? null, time_in: r?.time_in ?? null, time_out: r?.time_out ?? null,
      late_minutes: r?.late_minutes ?? 0, undertime_minutes: r?.undertime_minutes ?? 0, worked_hours: r?.worked_hours ?? null, ot_hours: r?.ot_hours ?? 0 });
  }
  const sum = (f: (r: any) => number) => recs.reduce((s: number, r: any) => s + f(r), 0);
  res.json({ month, days, totals: {
    present: recs.filter((r: any) => r.status === "PRESENT").length, absent: recs.filter((r: any) => r.status === "ABSENT").length,
    leave: recs.filter((r: any) => String(r.status).startsWith("LEAVE")).length, lateMinutes: sum((r) => r.late_minutes + r.undertime_minutes), otHours: sum((r) => r.ot_hours), workedHours: sum((r) => r.worked_hours ?? 0) } });
}));

// ---- Payslips (only once HR has finalized the run) --------------------------------
essRouter.get("/payslips", wrap(async (req, res) => {
  const items = await query(
    `select s.id, p.period_no, p.date_from::text as date_from, p.date_to::text as date_to, p.pay_date::text as pay_date, s.gross::float8 as gross, s.total_deductions::float8 as total_deductions, s.net::float8 as net
       from payslips s join payroll_periods p on p.id = s.period_id where s.employee_id = $1 and p.status = 'FINALIZED' order by p.pay_date desc, p.date_to desc limit 60`, [req.staff!.id]);
  res.json({ items });
}));

essRouter.get("/payslips/:id", wrap(async (req, res) => {
  const [s] = await query(
    `select s.id, p.period_no, p.date_from::text as date_from, p.date_to::text as date_to, p.pay_date::text as pay_date, p.frequency,
            s.pay_type, s.rate::float8 as rate, s.days_worked::float8 as days_worked, s.absent_days::float8 as absent_days, s.leave_days::float8 as leave_days, s.late_minutes, s.ot_hours::float8 as ot_hours,
            s.basic_pay::float8 as basic_pay, s.overtime_pay::float8 as overtime_pay, s.premium_pay::float8 as premium_pay, s.allowance::float8 as allowance, s.other_earnings::float8 as other_earnings, s.gross::float8 as gross,
            s.absence_deduction::float8 as absence_deduction, s.late_deduction::float8 as late_deduction, s.sss::float8 as sss, s.philhealth::float8 as philhealth, s.pagibig::float8 as pagibig, s.tax::float8 as tax,
            s.other_deductions::float8 as other_deductions, s.total_deductions::float8 as total_deductions, s.net::float8 as net
       from payslips s join payroll_periods p on p.id = s.period_id where s.id = $1 and s.employee_id = $2 and p.status = 'FINALIZED'`, [req.params.id, req.staff!.id]);
  if (!s) throw new AppError(404, "Payslip not found");
  const lines = await query("select kind, label, amount::float8 as amount from payslip_lines where payslip_id = $1 order by kind, label", [s.id]);
  res.json({ payslip: s, lines });
}));

// ---- Leave ------------------------------------------------------------------------
const REQ = `select r.id, r.request_no, r.status, r.date_from::text as date_from, r.date_to::text as date_to, r.days::float8 as days, r.reason, r.created_at, r.decided_at, r.filed_by_employee,
    t.id as type_id, t.code as type_code, t.name as type_name, t.is_paid from leave_requests r join leave_types t on t.id = r.leave_type_id`;

essRouter.get("/leave", wrap(async (req, res) => {
  const id = req.staff!.id; const year = Number((await phToday()).slice(0, 4));
  const types = await query("select id, code, name, days_per_year::float8 as credit, is_paid from leave_types where is_active order by (days_per_year > 0) desc, name");
  const used = await query(
    `select leave_type_id, status, sum(days)::float8 as days from leave_requests where employee_id = $1 and status in ('APPROVED','PENDING') and extract(year from date_from) = $2 group by 1,2`, [id, year]);
  const adj = await query("select leave_type_id, sum(days)::float8 as days from leave_adjustments where employee_id = $1 and year = $2 group by 1", [id, year]);
  const balances = types.map((t: any) => {
    const u = used.find((x: any) => x.leave_type_id === t.id && x.status === "APPROVED")?.days ?? 0;
    const p = used.find((x: any) => x.leave_type_id === t.id && x.status === "PENDING")?.days ?? 0;
    const credit = t.credit > 0 ? Math.max(0, t.credit + (adj.find((x: any) => x.leave_type_id === t.id)?.days ?? 0)) : 0;
    return { ...t, credit, used: u, pending: p, left: t.credit > 0 ? Math.max(0, credit - u - p) : null };
  });
  const requests = await query(`${REQ} where r.employee_id = $1 order by r.date_from desc, r.created_at desc limit 100`, [id]);
  res.json({ year, balances, requests });
}));

essRouter.post("/leave", wrap(async (req, res) => {
  const b = z.object({ leaveTypeId: z.string().uuid(), dateFrom: date, dateTo: date, reason: z.string().trim().min(3, "Tell HR the reason").max(200) }).parse(req.body);
  if (b.dateTo < b.dateFrom) throw new AppError(400, "The end date is before the start date");
  const today = await phToday();
  if (b.dateFrom < addDays(today, -30)) throw new AppError(400, "Leave can be filed up to 30 days after the fact. For older dates, ask HR.");
  if (b.dateFrom > addDays(today, 366)) throw new AppError(400, "That date is too far ahead");
  const row = await withTx(async (c) => {
    const { rows: [t] } = await c.query("select name, is_active, is_paid, days_per_year::float8 as credit from leave_types where id = $1", [b.leaveTypeId]);
    if (!t?.is_active) throw new AppError(404, "Leave type not found");
    const days = await leaveDays(c, req.staff!.id, b.dateFrom, b.dateTo);
    if (!days.length) throw new AppError(400, "There are no working days in that range (rest days and holidays don't count)");
    const { rows: [clash] } = await c.query("select request_no from leave_requests where employee_id = $1 and status in ('PENDING','APPROVED') and date_from <= $3 and date_to >= $2 limit 1", [req.staff!.id, b.dateFrom, b.dateTo]);
    if (clash) throw new AppError(409, `You already have leave on those dates (${clash.request_no})`);
    if (t.is_paid && t.credit > 0) {
      const year = Number(b.dateFrom.slice(0, 4));
      const bal = await balance(c, req.staff!.id, b.leaveTypeId, year);
      const { rows: [p] } = await c.query("select coalesce(sum(days),0)::float8 as d from leave_requests where employee_id = $1 and leave_type_id = $2 and status = 'PENDING' and extract(year from date_from) = $3", [req.staff!.id, b.leaveTypeId, year]);
      const left = bal.left - p.d;
      if (days.length > left) throw new AppError(409, `Not enough ${t.name} credits: ${left} day(s) left, ${days.length} requested`);
    }
    const { rows: [r] } = await c.query(
      "insert into leave_requests (employee_id, leave_type_id, date_from, date_to, days, reason, filed_by_employee) values ($1,$2,$3,$4,$5,$6,true) returning id, request_no",
      [req.staff!.id, b.leaveTypeId, b.dateFrom, b.dateTo, days.length, b.reason]);
    await audit(c, { user: null, action: "leave.create", entityType: "leave_request", entityId: r.id, summary: `${req.staff!.name} filed ${r.request_no} in the employee app (${days.length} days)` });
    return { ...r, days: days.length };
  });
  res.status(201).json(row);
}));

essRouter.post("/leave/:id/cancel", wrap(async (req, res) => {
  const [r] = await query("update leave_requests set status = 'CANCELLED', decided_at = now() where id = $1 and employee_id = $2 and status = 'PENDING' returning id", [req.params.id, req.staff!.id]);
  if (!r) throw new AppError(409, "Only a pending request can be cancelled here. For an approved one, ask HR.");
  res.json({ ok: true });
}));

// ---- Notice of absence ------------------------------------------------------------
essRouter.get("/notices", wrap(async (req, res) => {
  res.json({ items: await query("select id, notice_no, notice_date::text as notice_date, kind, reason, status, hr_note, created_at from absence_notices where employee_id = $1 order by notice_date desc, created_at desc limit 100", [req.staff!.id]) });
}));

essRouter.post("/notices", wrap(async (req, res) => {
  const b = z.object({ noticeDate: date, kind: z.enum(["ABSENT", "LATE", "HALF_DAY"]).default("ABSENT"), reason: z.string().trim().min(3, "Tell HR the reason").max(300) }).parse(req.body);
  const today = await phToday();
  if (b.noticeDate < addDays(today, -7)) throw new AppError(400, "A notice can be sent up to 7 days after the date. For older dates, ask HR.");
  if (b.noticeDate > addDays(today, 60)) throw new AppError(400, "That date is too far ahead");
  const row = await withTx(async (c) => {
    const { rows: [dup] } = await c.query("select notice_no from absence_notices where employee_id = $1 and notice_date = $2 and kind = $3", [req.staff!.id, b.noticeDate, b.kind]);
    if (dup) throw new AppError(409, `You already sent this notice (${dup.notice_no})`);
    const { rows: [n] } = await c.query("insert into absence_notices (employee_id, notice_date, kind, reason) values ($1,$2,$3,$4) returning id, notice_no", [req.staff!.id, b.noticeDate, b.kind, b.reason]);
    await audit(c, { user: null, action: "notice.create", entityType: "absence_notice", entityId: n.id, summary: `${req.staff!.name} sent ${n.notice_no} for ${b.noticeDate}` });
    return n;
  });
  res.status(201).json(row);
}));
