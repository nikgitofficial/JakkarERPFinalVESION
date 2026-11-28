import crypto from "node:crypto";
import type { PoolClient } from "pg";
import { env } from "../config/env";
import { AppError } from "../lib/errors";
import { logTags } from "./payroll";

const secret = () => env.TIMECLOCK_SECRET ?? crypto.createHmac("sha256", env.JWT_ACCESS_SECRET).update("timeclock-v1").digest("hex");

/** PINs are looked up by their scrambled value, so the scramble must be the same every time (keyed, so a copy of the database alone can't be used to guess them). */
export const hashPin = (pin: string) => crypto.createHmac("sha256", secret()).update(`pin:${pin}`).digest("hex");
export const hashKey = (key: string) => crypto.createHash("sha256").update(key).digest("hex");
export const newDeviceKey = () => `JTC-${crypto.randomBytes(24).toString("base64url")}`;
export const PIN_RE = /^\d{6}$/;

// A short-lived ticket that says "this PIN was checked for this employee on this device", so the PIN is sent once.
interface Ticket { e: string; d: string; k: "IN" | "OUT"; x: number }
export function signTicket(t: Omit<Ticket, "x">, ttlMs = 120_000) {
  const body = Buffer.from(JSON.stringify({ ...t, x: Date.now() + ttlMs })).toString("base64url");
  return `${body}.${crypto.createHmac("sha256", secret()).update(`ticket:${body}`).digest("base64url")}`;
}
const safeEqual = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export function readTicket(token: string): Ticket {
  const [body, sig] = String(token).split(".");
  const expected = body ? crypto.createHmac("sha256", secret()).update(`ticket:${body}`).digest("base64url") : "";
  if (!body || !sig || !safeEqual(sig, expected)) throw new AppError(401, "Start again: enter the PIN once more");
  let t: Ticket;
  try { t = JSON.parse(Buffer.from(body, "base64url").toString()) as Ticket; } catch { throw new AppError(401, "Start again: enter the PIN once more"); }
  if (t.x < Date.now()) throw new AppError(401, "That took too long. Enter the PIN again.");
  return t;
}

/** Random unique 6-digit PIN. */
export async function freshPin(c: Pick<PoolClient, "query">) {
  for (let i = 0; i < 50; i++) {
    const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    if (/^(\d)\1+$/.test(pin) || pin === "123456") continue;               // skip the obvious ones
    const { rows } = await c.query("select 1 from employees where pin_hash = $1", [hashPin(pin)]);
    if (!rows.length) return pin;
  }
  throw new AppError(500, "Could not find a free PIN. Try again.");
}

/** What the next punch for this employee is: OUT while a shift is open (started within 20 hours), otherwise IN. */
export async function nextPunch(c: Pick<PoolClient, "query">, employeeId: string) {
  const { rows: [last] } = await c.query(
    "select id, kind, logged_at, work_date::text as work_date, extract(epoch from (now() - logged_at))::int as age_s from time_logs where employee_id = $1 order by logged_at desc limit 1", [employeeId]);
  const kind: "IN" | "OUT" = last && last.kind === "IN" && last.age_s < 20 * 3600 ? "OUT" : "IN";
  return { kind, last: last ?? null };
}


/** Writes the punch into the attendance sheet, unless that day is already paid or on leave. Returns the reason when it did not. */
export async function applyToAttendance(c: PoolClient, emp: { id: string; shift_start: string; shift_end: string; break_minutes: number }, kind: "IN" | "OUT", workDate: string, clock: string, inClock: string | null = null) {
  const { rows: [paid] } = await c.query(
    `select p.period_no from payslips s join payroll_periods p on p.id = s.period_id where s.employee_id = $1 and p.status = 'FINALIZED' and $2::date between p.date_from and p.date_to limit 1`, [emp.id, workDate]);
  if (paid) return { applied: false, note: `Already paid in ${paid.period_no}`, late: 0, worked: null as number | null };
  const { rows: [cur] } = await c.query("select status, leave_request_id, to_char(time_in,'HH24:MI:SS') as time_in, to_char(time_out,'HH24:MI:SS') as time_out from attendance where employee_id = $1 and work_date = $2", [emp.id, workDate]);
  if (cur && (cur.leave_request_id || cur.status.startsWith("LEAVE"))) return { applied: false, note: "Approved leave on that day", late: 0, worked: null as number | null };
  const timeIn = kind === "IN" ? (cur?.status === "PRESENT" && cur.time_in ? cur.time_in : clock) : (cur?.time_in ?? inClock);
  const timeOut = kind === "OUT" ? clock : null;
  // A present day is always a full day. Late, undertime and overtime are entered by HR, so an existing entry is kept as it is.
  const { rows: [hp] } = await c.query("select hours_per_day::float8 as hpd from employees where id = $1", [emp.id]);
  const tag = timeIn ? logTags(emp.shift_start, emp.shift_end, timeIn, timeOut) : { late: 0, under: 0, over: 0 };
  await c.query(
    `insert into attendance (employee_id, work_date, status, time_in, time_out, late_minutes, undertime_minutes, worked_hours, remarks)
     values ($1,$2,'PRESENT',$3,$4,0,0,$5,'Time clock')
     on conflict (employee_id, work_date) do update set status = 'PRESENT', time_in = excluded.time_in, time_out = excluded.time_out,
       worked_hours = excluded.worked_hours, remarks = coalesce(attendance.remarks, 'Time clock'), updated_at = now()`,
    [emp.id, workDate, timeIn, timeOut, hp.hpd]);
  return { applied: true, note: null as string | null, late: tag.late, worked: hp.hpd as number | null };
}
