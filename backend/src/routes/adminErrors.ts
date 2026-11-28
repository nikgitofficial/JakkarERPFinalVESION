import { Router } from "express";
import { query } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";

/** Server errors the system has caught, newest first. Admins only. */
export const adminErrorsRouter = Router();
uuidParams(adminErrorsRouter, "id");
adminErrorsRouter.use(requireAuth, requireRole());   // admin only

adminErrorsRouter.get("/", wrap(async (req, res) => {
  const all = req.query.all === "1";
  res.json({ items: await query(
    `select id, message, stack, method, path, request_id, occurrences, first_seen, last_seen, resolved_at from error_events ${all ? "" : "where resolved_at is null"} order by last_seen desc limit 200`) });
}));

adminErrorsRouter.post("/:id/resolve", wrap(async (req, res) => {
  const [e] = await query("update error_events set resolved_at = now(), resolved_by = $2 where id = $1 returning id", [req.params.id, req.user!.id]);
  if (!e) throw new AppError(404, "Error not found");
  res.json({ ok: true });
}));
