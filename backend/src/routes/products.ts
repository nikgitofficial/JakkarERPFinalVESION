import { Router } from "express";
import { z } from "zod";
import { query } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { buildPatch } from "../lib/patch";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";

export const productsRouter = Router();
uuidParams(productsRouter, "id");
productsRouter.use(requireAuth);

const body = z.object({
  sku: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9._-]+$/, "Letters, numbers, . _ - only").transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().max(60).nullish().transform((v) => v || null),
  pcs_per_pack: z.coerce.number().int().min(1).max(100000),
  packs_per_box: z.coerce.number().int().min(1).max(100000),
  reorder_level_pcs: z.coerce.number().int().min(0).default(0),
  cost_price: z.coerce.number().min(0).default(0),
});

const select = `p.id, p.sku, p.name, p.category, p.pcs_per_pack, p.packs_per_box, p.reorder_level_pcs,
  p.cost_price::float8 as cost_price, p.is_active,
  coalesce(sum(b.qty_pcs),0)::int as on_hand_pcs`;

productsRouter.get("/", wrap(async (req, res) => {
  const q = z.object({
    search: z.string().trim().optional(),
    includeInactive: z.enum(["true", "false"]).default("false"),
  }).parse(req.query);
  const items = await query(
    `select ${select} from products p left join stock_balances b on b.product_id = p.id
     where ($1::text is null or p.sku ilike $1 or p.name ilike $1 or p.category ilike $1)
       and ($2::boolean or p.is_active)
     group by p.id order by p.name`,
    [q.search ? `%${q.search}%` : null, q.includeInactive === "true"]);
  res.json({ items });
}));

productsRouter.post("/", requireRole("warehouse"), wrap(async (req, res) => {
  const b = body.parse(req.body);
  const [p] = await query(
    `insert into products (sku,name,category,pcs_per_pack,packs_per_box,reorder_level_pcs,cost_price)
     values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [b.sku, b.name, b.category, b.pcs_per_pack, b.packs_per_box, b.reorder_level_pcs, b.cost_price]);
  res.status(201).json(p);
}));

// Changing packaging only affects future movements; past ledger rows keep their snapshot.
productsRouter.patch("/:id", requireRole("warehouse"), wrap(async (req, res) => {
  const b = body.partial().extend({ is_active: z.boolean().optional() }).parse(req.body);
  // Only the fields that were sent change, so an optional field (category) can be cleared.
  const { sets, params } = buildPatch(b, ["sku", "name", "category", "pcs_per_pack", "packs_per_box", "reorder_level_pcs", "cost_price", "is_active"]);
  const [p] = await query(`update products set ${sets}, updated_at = now() where id = $1 returning id`, [req.params.id, ...params]);
  if (!p) throw new AppError(404, "Product not found");
  res.json(p);
}));
