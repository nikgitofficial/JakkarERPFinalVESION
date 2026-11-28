import { Router } from "express";
import { z } from "zod";
import { query } from "../db/pool";
import { wrap } from "../lib/async";
import { likeTerm, pagination } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";

export const contactsRouter = Router();
contactsRouter.use(requireAuth, requireRole("sales", "procurement", "finance", "management", "logistics", "warehouse"));

/** One address book: customers and suppliers together. */
contactsRouter.get("/", wrap(async (req, res) => {
  const q = z.object({ search: z.string().trim().optional(), type: z.enum(["CUSTOMER", "SUPPLIER"]).optional(), ...pagination(24) }).parse(req.query);
  const params = [likeTerm(q.search), q.type ?? null];
  const base = `select * from (
      select id, 'CUSTOMER' as type, code, name, contact_name, phone, email, address, is_active from customers
      union all select id, 'SUPPLIER', code, name, contact_name, phone, email, address, is_active from suppliers) c
    where is_active and ($1::text is null or name ilike $1 escape '\\' or code ilike $1 escape '\\' or contact_name ilike $1 escape '\\' or email ilike $1 escape '\\')
      and ($2::text is null or type = $2)`;
  const items = await query(`${base} order by name limit $3 offset $4`, [...params, q.limit, q.offset]);
  const [{ total }] = await query(`select count(*)::int as total from (${base}) x`, params);
  res.json({ items, total });
}));
