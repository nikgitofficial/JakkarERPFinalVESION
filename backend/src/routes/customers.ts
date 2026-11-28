import { Router } from "express";
import { z } from "zod";
import { query } from "../db/pool";
import { wrap } from "../lib/async";
import { tinField } from "../lib/validators";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";

export const customersRouter = Router();
customersRouter.use(requireAuth, requireRole("sales", "management", "finance", "logistics", "warehouse"));

const uuid = z.string().uuid();
const opt = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);
const body = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, - _ only").transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  contact_name: opt(80),
  phone: opt(40),
  email: z.string().trim().email().nullish().or(z.literal("")).transform((v) => v || null),
  address: opt(200),
  area: opt(60),
  price_level_id: uuid,
  credit_limit: z.union([z.literal(""), z.coerce.number().min(0).max(1_000_000_000)]).nullish()
    .transform((v) => (v === "" || v == null ? null : v)),
  payment_terms: opt(60),
  tin: tinField,
  vat_type: z.enum(["VATABLE", "VAT_EXEMPT", "ZERO_RATED"]).default("VATABLE"),
});

customersRouter.get("/", wrap(async (req, res) => {
  const q = z.object({
    search: z.string().trim().optional(),
    includeInactive: z.enum(["true", "false"]).default("false"),
  }).parse(req.query);
  const items = await query(
    `select c.id, c.code, c.name, c.contact_name, c.phone, c.email, c.address, c.area, c.price_level_id,
            pl.name as price_level_name, c.credit_limit::float8 as credit_limit, c.payment_terms, c.is_active, c.tin, c.vat_type
       from customers c join price_levels pl on pl.id = c.price_level_id
      where ($1::text is null or c.name ilike $1 or c.code ilike $1 or c.area ilike $1)
        and ($2::boolean or c.is_active)
      order by c.is_active desc, c.name`,
    [q.search ? `%${q.search}%` : null, q.includeInactive === "true"]);
  res.json({ items });
}));

const write = requireRole("sales");

async function assertLevel(id: string) {
  const [l] = await query("select is_active from price_levels where id = $1", [id]);
  if (!l) throw new AppError(404, "Price level not found");
  if (!l.is_active) throw new AppError(409, "That price level is inactive");
}

customersRouter.post("/", write, wrap(async (req, res) => {
  const b = body.parse(req.body);
  await assertLevel(b.price_level_id);
  const [c] = await query(
    `insert into customers (code,name,contact_name,phone,email,address,area,price_level_id,credit_limit,payment_terms,tin,vat_type)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [b.code, b.name, b.contact_name, b.phone, b.email, b.address, b.area, b.price_level_id, b.credit_limit, b.payment_terms, b.tin, b.vat_type]);
  res.status(201).json(c);
}));

// Merge onto the stored row so optional fields (area, credit limit) can be cleared.
customersRouter.patch("/:id", write, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = body.partial().extend({ is_active: z.boolean().optional() }).parse(req.body);
  const [cur] = await query("select * from customers where id = $1", [id]);
  if (!cur) throw new AppError(404, "Customer not found");
  const m: any = { ...cur, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
  if (b.price_level_id && b.price_level_id !== cur.price_level_id) await assertLevel(b.price_level_id);
  await query(
    `update customers set code=$2, name=$3, contact_name=$4, phone=$5, email=$6, address=$7, area=$8,
       price_level_id=$9, credit_limit=$10, payment_terms=$11, is_active=$12, tin=$13, vat_type=$14, updated_at=now() where id=$1`,
    [id, m.code, m.name, m.contact_name, m.phone, m.email, m.address, m.area, m.price_level_id, m.credit_limit, m.payment_terms, m.is_active, m.tin, m.vat_type]);
  res.json({ id });
}));
