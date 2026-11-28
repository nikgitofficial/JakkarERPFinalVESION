import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { opt, uuid } from "../lib/validators";
import { requireAuth } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";

export const calendarRouter = Router();
uuidParams(calendarRouter, "id");
calendarRouter.use(requireAuth);
const seesAll = (role: string) => role === "admin" || role === "management";

const sel = `e.id, e.title, e.description, e.location, e.start_at, e.end_at, e.all_day, e.owner_id, o.name as owner_name,
  (select coalesce(json_agg(json_build_object('id', u.id, 'name', u.name) order by u.name), '[]'::json)
     from calendar_attendees a join users u on u.id = a.user_id where a.event_id = e.id) as attendees`;

calendarRouter.get("/people", wrap(async (_req, res) => {
  res.json({ items: await query("select id, name from users where is_active order by name") });
}));

/** Events in a window. Everyone sees their own (owner or attendee); administrators and management can ask for everybody's with scope=all. */
calendarRouter.get("/events", wrap(async (req, res) => {
  const q = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }), scope: z.enum(["me", "all"]).default("me"), users: z.string().optional() }).parse(req.query);
  const ids = (q.users ?? "").split(",").filter(Boolean);
  if (ids.some((i) => !uuid.safeParse(i).success)) throw new AppError(400, "Invalid user list");
  const all = q.scope === "all" && seesAll(req.user!.role);
  const who = all ? (ids.length ? ids : null) : [req.user!.id];
  const items = await query(
    `select ${sel} from calendar_events e join users o on o.id = e.owner_id
      where e.start_at < $2 and e.end_at >= $1
        and ($3::uuid[] is null or e.owner_id = any($3) or exists (select 1 from calendar_attendees a where a.event_id = e.id and a.user_id = any($3)))
      order by e.start_at`, [q.from, q.to, who]);
  res.json({ items });
}));

const body = z.object({
  title: z.string().trim().min(2, "Give the event a title").max(120),
  description: opt(1000), location: opt(120),
  start_at: z.string().datetime({ offset: true }), end_at: z.string().datetime({ offset: true }),
  all_day: z.boolean().default(false),
  attendees: z.array(uuid).max(50).default([]),
}).refine((b) => new Date(b.end_at) >= new Date(b.start_at), { message: "The event can't end before it starts", path: ["end_at"] });

async function save(id: string | null, userId: string, b: z.infer<typeof body>) {
  return withTx(async (c) => {
    let eventId = id;
    if (id) await c.query("update calendar_events set title=$2, description=$3, location=$4, start_at=$5, end_at=$6, all_day=$7 where id=$1", [id, b.title, b.description, b.location, b.start_at, b.end_at, b.all_day]);
    else ({ rows: [{ id: eventId }] } = await c.query("insert into calendar_events (title, description, location, start_at, end_at, all_day, owner_id) values ($1,$2,$3,$4,$5,$6,$7) returning id", [b.title, b.description, b.location, b.start_at, b.end_at, b.all_day, userId]));
    await c.query("delete from calendar_attendees where event_id = $1", [eventId]);
    const people = [...new Set([userId, ...b.attendees])];
    const { rows } = await c.query("select id from users where id = any($1) and is_active", [people]);
    for (const r of rows) await c.query("insert into calendar_attendees (event_id, user_id) values ($1,$2)", [eventId, r.id]);
    return eventId as string;
  });
}

calendarRouter.post("/events", wrap(async (req, res) => {
  const id = await save(null, req.user!.id, body.parse(req.body));
  res.status(201).json({ id });
}));

async function ownEvent(req: any) {
  const [e] = await query("select owner_id from calendar_events where id = $1", [req.params.id]);
  if (!e) throw new AppError(404, "Event not found");
  if (e.owner_id !== req.user.id && !seesAll(req.user.role)) throw new AppError(403, "Only the person who made this event can change it");
}
calendarRouter.put("/events/:id", wrap(async (req, res) => {
  await ownEvent(req);
  await save(req.params.id, req.user!.id, body.parse(req.body));
  res.json({ ok: true });
}));
calendarRouter.delete("/events/:id", wrap(async (req, res) => {
  await ownEvent(req);
  await query("delete from calendar_events where id = $1", [req.params.id]);
  res.json({ ok: true });
}));
