import { Router } from "express";
import { z } from "zod";
import { query } from "../db/pool";
import { wrap } from "../lib/async";
import { tinField } from "../lib/validators";
import { AppError } from "../lib/errors";
import { buildPatch } from "../lib/patch";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";

export const suppliersRouter = Router();
uuidParams(suppliersRouter, "id");
suppliersRouter.use(requireAuth, requireRole("procurement", "warehouse", "finance", "management"));

const opt = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);
const body = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, - _ only").transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  contact_name: opt(80), phone: opt(40), email: z.string().trim().email().nullish().or(z.literal("")).transform((v) => v || null),
  address: opt(200), payment_terms: opt(60),
  tin: tinField, vat_type: z.enum(["VATABLE", "NON_VAT", "VAT_EXEMPT"]).default("VATABLE"), default_atc: opt(20),
});

suppliersRouter.get("/", wrap(async (req, res) => {
  const search = z.string().trim().optional().parse(req.query.search);
  const items = await query(
    `select s.*, (select count(*) from purchase_orders o where o.supplier_id = s.id and o.status in ('ORDERED','PARTIAL'))::int as open_orders
       from suppliers s where ($1::text is null or s.name ilike $1 or s.code ilike $1) order by s.is_active desc, s.name`,
    [search ? `%${search}%` : null]);
  res.json({ items });
}));

const write = requireRole("procurement");

suppliersRouter.post("/", write, wrap(async (req, res) => {
  const b = body.parse(req.body);
  const [s] = await query(
    `insert into suppliers (code,name,contact_name,phone,email,address,payment_terms,tin,vat_type,default_atc) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [b.code, b.name, b.contact_name, b.phone, b.email, b.address, b.payment_terms, b.tin, b.vat_type, b.default_atc]);
  res.status(201).json(s);
}));

suppliersRouter.patch("/:id", write, wrap(async (req, res) => {
  const b = body.partial().extend({ is_active: z.boolean().optional() }).parse(req.body);
  const { sets, params } = buildPatch(b, ["code", "name", "contact_name", "phone", "email", "address", "payment_terms", "tin", "vat_type", "default_atc", "is_active"]);
  const [s] = await query(`update suppliers set ${sets}, updated_at = now() where id = $1 returning *`, [req.params.id, ...params]);
  if (!s) throw new AppError(404, "Supplier not found");
  res.json(s);
}));
