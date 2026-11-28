import { Router } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";
import { deletePhoto } from "../services/photoStore";

/** HR fixing the time log by hand: add a missed punch, correct a time, remove a wrong one. The attendance sheet follows the logs. */
export const timeLogEditRouter = Router();
uuidParams(timeLogEditRouter, "id");
const gate = [requireAuth, requireRole("hr")];
const when = z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/, "Use a date and time like 2026-11-26 08:05");

async function lock(c: PoolClient, employeeId: string, d: string) {
  const { rows: [p] } = await c.query("select p.period_no from payslips s join payroll_periods p on p.id = s.period_id where s.employee_id = $1 and p.status = 'FINALIZED' and $2::date between p.date_from and p.date_to limit 1", [employeeId, d]);
  if (p) throw new AppError(409, `That day is already paid in ${p.period_no}. Reopen the payroll run first to change it.`);
}

/** Rebuilds the day's attendance from its logs: first time-in, last time-out after it. Leave days and days with no logs are left alone. */
async function syncDay(c: PoolClient, employeeId: string, workDate: string) {
  const { rows: [e] } = await c.query("select hours_per_day::float8 as hpd from employees where id = $1", [employeeId]);
  const { rows: [cur] } = await c.query("select status, leave_request_id from attendance where employee_id = $1 and work_date = $2", [employeeId, workDate]);
  if (cur && (cur.leave_request_id || String(cur.status).startsWith("LEAVE"))) return { synced: false, note: "That day is approved leave, so attendance was not changed." };
  const { rows: logs } = await c.query("select kind, to_char(logged_at at time zone 'Asia/Manila','HH24:MI:SS') as clock, logged_at from time_logs where employee_id = $1 and work_date = $2 order by logged_at", [employeeId, workDate]);
  const first = logs.find((l: any) => l.kind === "IN");
  if (!first) return { synced: false, note: "No time-in is left for that day. Attendance was left as it was; change it on the Attendance sheet if needed." };
  const out = [...logs].reverse().find((l: any) => l.kind === "OUT" && l.logged_at > first.logged_at);
  const tIn = first.clock as string, tOut = (out?.clock as string | undefined) ?? null;
  // Full day regardless of the clock; late/undertime/overtime stay as HR entered them.
  await c.query(
    `insert into attendance (employee_id, work_date, status, time_in, time_out, late_minutes, undertime_minutes, worked_hours, remarks)
     values ($1,$2,'PRESENT',$3,$4,0,0,$5,'Time log (edited)')
     on conflict (employee_id, work_date) do update set status = 'PRESENT', time_in = excluded.time_in, time_out = excluded.time_out,
       worked_hours = excluded.worked_hours, updated_at = now()`, [employeeId, workDate, tIn, tOut, e.hpd]);
  return { synced: true, note: null as string | null };
}

const localDate = (w: string) => w.slice(0, 10);

timeLogEditRouter.post("/", ...gate, wrap(async (req, res) => {
  const b = z.object({ employeeId: z.string().uuid(), kind: z.enum(["IN", "OUT"]), at: when, workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), note: z.string().trim().min(3, "Say why you are adding it").max(120) }).parse(req.body);
  const out = await withTx(async (c) => {
    const { rows: [e] } = await c.query("select employee_no from employees where id = $1", [b.employeeId]);
    if (!e) throw new AppError(404, "Employee not found");
    const wd = b.workDate ?? localDate(b.at);
    await lock(c, b.employeeId, wd);
    const { rows: [fut] } = await c.query("select ($1::timestamp at time zone 'Asia/Manila') > now() + interval '5 minutes' as future", [b.at.replace("T", " ")]);
    if (fut.future) throw new AppError(400, "That time is in the future");
    const { rows: [log] } = await c.query("insert into time_logs (employee_id, kind, logged_at, work_date, applied, note) values ($1,$2,($3::timestamp at time zone 'Asia/Manila'),$4,true,$5) returning id", [b.employeeId, b.kind, b.at.replace("T", " "), wd, `Added by HR: ${b.note}`]);
    const s = await syncDay(c, b.employeeId, wd);
    await audit(c, { user: req.user!, action: "timelog.add", entityType: "time_log", entityId: log.id, summary: `${e.employee_no}: added ${b.kind} ${b.at} (${b.note})` });
    return { id: log.id, ...s };
  });
  res.status(201).json(out);
}));

timeLogEditRouter.put("/:id", ...gate, wrap(async (req, res) => {
  const b = z.object({ kind: z.enum(["IN", "OUT"]).optional(), at: when.optional(), note: z.string().trim().max(120).optional() }).parse(req.body);
  const out = await withTx(async (c) => {
    const { rows: [l] } = await c.query("select l.id, l.employee_id, l.kind, l.work_date::text as wd, to_char(l.logged_at at time zone 'Asia/Manila','YYYY-MM-DD HH24:MI') as at, e.employee_no from time_logs l join employees e on e.id = l.employee_id where l.id = $1 for update of l", [req.params.id]);
    if (!l) throw new AppError(404, "Time log not found");
    await lock(c, l.employee_id, l.wd);
    const kind = b.kind ?? l.kind, at = (b.at ?? l.at).replace("T", " ");
    let wd = l.wd;
    if (b.at) {
      const nd = localDate(at); const diff = Math.abs(Date.parse(`${nd}T00:00:00Z`) - Date.parse(`${l.wd}T00:00:00Z`)) / 86400000;
      wd = kind === "OUT" && diff <= 1 ? l.wd : nd;                      // a time-out after midnight still belongs to the shift's date
      await lock(c, l.employee_id, wd);
      const { rows: [fut] } = await c.query("select ($1::timestamp at time zone 'Asia/Manila') > now() + interval '5 minutes' as future", [at]);
      if (fut.future) throw new AppError(400, "That time is in the future");
    }
    await c.query("update time_logs set kind = $2, logged_at = ($3::timestamp at time zone 'Asia/Manila'), work_date = $4, note = coalesce($5::text, coalesce(note, '') || ' (edited by HR)') where id = $1",
      [l.id, kind, at, wd, b.note ? `Edited by HR: ${b.note}` : null]);
    const a = await syncDay(c, l.employee_id, wd); if (wd !== l.wd) await syncDay(c, l.employee_id, l.wd);
    await audit(c, { user: req.user!, action: "timelog.edit", entityType: "time_log", entityId: l.id, summary: `${l.employee_no}: ${l.kind} ${l.at} → ${kind} ${at}` });
    return a;
  });
  res.json(out);
}));

timeLogEditRouter.delete("/:id", ...gate, wrap(async (req, res) => {
  const photo: { key: string; url: string | null }[] = [];
  const out = await withTx(async (c) => {
    const { rows: [l] } = await c.query("select l.id, l.employee_id, l.kind, l.work_date::text as wd, l.photo_key, l.photo_url, to_char(l.logged_at at time zone 'Asia/Manila','YYYY-MM-DD HH24:MI') as at, e.employee_no from time_logs l join employees e on e.id = l.employee_id where l.id = $1 for update of l", [req.params.id]);
    if (!l) throw new AppError(404, "Time log not found");
    await lock(c, l.employee_id, l.wd);
    await c.query("delete from time_logs where id = $1", [l.id]);
    if (l.photo_key) photo.push({ key: l.photo_key, url: l.photo_url });
    const s = await syncDay(c, l.employee_id, l.wd);
    await audit(c, { user: req.user!, action: "timelog.delete", entityType: "time_log", entityId: l.id, summary: `${l.employee_no}: deleted ${l.kind} ${l.at}` });
    return s;
  });
  for (const p of photo) await deletePhoto(p);
  res.json(out);
}));
