import { Router } from "express";
import { z } from "zod";
import { query } from "../db/pool";
import { wrap } from "../lib/async";
import { isoDate, likeTerm, pagination } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";

export const auditRouter = Router();
auditRouter.use(requireAuth, requireRole()); // admin only

auditRouter.get("/", wrap(async (req, res) => {
  const q = z.object({
    entityType: z.string().trim().max(40).optional(),
    action: z.string().trim().max(60).optional(),
    search: z.string().trim().max(60).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    ...pagination(50),
  }).parse(req.query);
  const params = [q.entityType ?? null, q.action ?? null, likeTerm(q.search), q.from ?? null, q.to ?? null];
  const where = `($1::text is null or entity_type = $1) and ($2::text is null or action = $2)
    and ($3::text is null or actor_name ilike $3 escape '\\' or summary ilike $3 escape '\\')
    and ($4::date is null or at >= $4::date) and ($5::date is null or at < $5::date + 1)`;
  const items = await query(
    `select id, at, actor_name, action, entity_type, entity_id, summary, data, request_id
       from audit_log where ${where} order by at desc, id desc limit $6 offset $7`, [...params, q.limit, q.offset]);
  const [{ total }] = await query(`select count(*)::int as total from audit_log where ${where}`, params);
  const [facets] = await query(
    "select coalesce(array_agg(distinct entity_type), '{}') as entity_types, coalesce(array_agg(distinct action), '{}') as actions from audit_log");
  res.json({ items, total, ...facets });
}));
