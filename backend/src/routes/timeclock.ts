import express, { Router, type Request } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { timeclockLimiter } from "../middleware/rateLimit";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { errFields, logger } from "../lib/logger";
import { deletePhoto, isJpeg, storePhoto } from "../services/photoStore";
import { applyToAttendance, hashKey, hashPin, nextPunch, PIN_RE, readTicket, signTicket } from "../services/timeclock";

/**
 * The phone app's API. It has no user login: each phone carries a device key that HR created, and each employee proves who they are with a PIN
 * plus a photo. The server's clock is the only clock that counts.
 */
export const timeclockRouter = Router();
// Photos arrive as base64 text (a 384px JPEG is about 30 to 60 KB), so these routes get their own, larger body limit.
timeclockRouter.use(timeclockLimiter);
timeclockRouter.use(express.json({ limit: "400kb" }));

declare module "express-serve-static-core" { interface Request { device?: { id: string; name: string } } }

async function requireDevice(req: Request, _res: unknown, next: (e?: unknown) => void) {
  try {
    const key = String(req.headers["x-device-key"] ?? "");
    if (!key) throw new AppError(401, "This phone is not set up as a time clock");
    const [d] = await query("update timeclock_devices set last_seen_at = now() where key_hash = $1 and is_active returning id, name", [hashKey(key)]);
    if (!d) throw new AppError(401, "This phone is not set up as a time clock, or HR switched it off");
    req.device = d;
    next();
  } catch (e) { next(e); }
}

// Wrong PINs are counted per device: 5 misses in 10 minutes locks that phone for 10 minutes.
const misses = new Map<string, { n: number; first: number; until: number }>();
const WINDOW = 10 * 60_000, MAX = 5;
const lockedFor = (id: string) => { const m = misses.get(id); return m && m.until > Date.now() ? Math.ceil((m.until - Date.now()) / 60_000) : 0; };
function miss(id: string) {
  const now = Date.now(); let m = misses.get(id);
  if (!m || now - m.first > WINDOW) m = { n: 0, first: now, until: 0 };
  m.n++; if (m.n >= MAX) m.until = now + WINDOW; misses.set(id, m);
}
export const resetPinLocks = () => misses.clear();

const phTime = (d: Date) => d.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" });

timeclockRouter.get("/ping", requireDevice, wrap(async (req, res) => {
  const [co] = await query("select legal_name, trade_name from company_settings limit 1").catch(() => []);
  res.json({ ok: true, device: req.device!.name, company: co?.trade_name || co?.legal_name || "Jakkar ERP", serverTime: new Date().toISOString() });
}));

timeclockRouter.post("/identify", requireDevice, wrap(async (req, res) => {
  const b = z.object({ pin: z.string().regex(PIN_RE, "The PIN is 6 digits") }).parse(req.body);
  const dev = req.device!;
  const wait = lockedFor(dev.id);
  if (wait) throw new AppError(429, `Too many wrong PINs. Try again in ${wait} minute${wait > 1 ? "s" : ""}.`);
  const [e] = await query("select id, first_name, last_name, status, date_hired::text as date_hired from employees where pin_hash = $1", [hashPin(b.pin)]);
  if (!e) { miss(dev.id); throw new AppError(401, "Wrong PIN"); }
  if (e.status !== "ACTIVE") throw new AppError(403, "This employee is no longer active");
  const { kind, last } = await nextPunch({ query: (t: string, p?: any[]) => query(t, p).then((rows) => ({ rows })) } as any, e.id);
  // A second tap right after a punch is almost always an accident, so it is held for a minute.
  if (last && (Date.now() - new Date(last.logged_at).getTime()) < 60_000)
    throw new AppError(409, `You already punched ${last.kind === "IN" ? "in" : "out"} at ${phTime(new Date(last.logged_at))}. Wait a minute before punching again.`);
  res.json({
    ticket: signTicket({ e: e.id, d: dev.id, k: kind }), kind, name: `${e.first_name} ${e.last_name[0]}.`, firstName: e.first_name,
    last: last ? { kind: last.kind, at: last.logged_at } : null, serverTime: new Date().toISOString(),
  });
}));

timeclockRouter.post("/punch", requireDevice, wrap(async (req, res) => {
  const b = z.object({ ticket: z.string().min(20).max(600), photo: z.string().min(100).max(300_000) }).parse(req.body);
  const dev = req.device!; const t = readTicket(b.ticket);
  if (t.d !== dev.id) throw new AppError(401, "Start again: enter the PIN once more");
  const photo = Buffer.from(b.photo.replace(/^data:image\/\w+;base64,/, ""), "base64");
  if (!isJpeg(photo)) throw new AppError(400, "The photo could not be read. Take it again.");
  if (photo.length > 250_000) throw new AppError(413, "The photo is too large");

  const stored = await storePhoto(`${t.e}-${Date.now()}.jpg`, photo);
  try {
    const out = await withTx(async (c) => {
      const { rows: [emp] } = await c.query(
        "select id, first_name, last_name, status, shift_start::text as shift_start, shift_end::text as shift_end, break_minutes from employees where id = $1 for update", [t.e]);
      if (!emp || emp.status !== "ACTIVE") throw new AppError(403, "This employee is no longer active");
      const { kind, last } = await nextPunch(c, emp.id);
      // Same person tapped twice (or the ticket was replayed): hand back the punch that already exists.
      if (last && last.age_s < 60 && last.kind === t.k) {
        const { rows: [prev] } = await c.query("select id, kind, logged_at, applied, note from time_logs where id = $1", [last.id]);
        return { duplicate: true, log: prev, kind: prev.kind, applied: prev.applied, note: prev.note, late: 0, worked: null as number | null, name: emp.first_name };
      }
      if (kind !== t.k) throw new AppError(409, "Your last punch changed. Enter the PIN again.");
      const { rows: [now] } = await c.query(
        "select now() as at, to_char(now() at time zone 'Asia/Manila','HH24:MI:SS') as clock, (now() at time zone 'Asia/Manila')::date::text as today");
      let workDate = now.today, inClock: string | null = null;
      if (kind === "OUT" && last) {
        workDate = last.work_date;
        const { rows: [i] } = await c.query("select to_char(logged_at at time zone 'Asia/Manila','HH24:MI:SS') as clock from time_logs where id = $1", [last.id]);
        inClock = i?.clock ?? null;
      }
      const res = await applyToAttendance(c, emp, kind, workDate, now.clock, inClock);
      const { rows: [log] } = await c.query(
        `insert into time_logs (employee_id, kind, logged_at, work_date, device_id, photo_key, photo_url, applied, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id, kind, logged_at, applied, note`,
        [emp.id, kind, now.at, workDate, dev.id, stored.key, stored.url, res.applied, res.note]);
      return { duplicate: false, log, kind, applied: res.applied, note: res.note, late: res.late, worked: res.worked, name: emp.first_name };
    });
    if (out.duplicate) await deletePhoto(stored);
    res.status(out.duplicate ? 200 : 201).json({
      id: out.log.id, kind: out.kind, at: out.log.logged_at, time: phTime(new Date(out.log.logged_at)), name: out.name, duplicate: out.duplicate,
      lateMinutes: out.kind === "IN" ? out.late : 0, workedHours: out.worked, applied: out.applied, note: out.note,
    });
  } catch (err) {
    await deletePhoto(stored);                       // no punch was recorded, so don't keep the picture
    logger.debug("punch failed", errFields(err));
    throw err;
  }
}));
