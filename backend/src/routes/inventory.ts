import { postStockGL } from "../services/ledger";
import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { postMovement, transferStock } from "../services/inventory";

export const inventoryRouter = Router();
inventoryRouter.use(requireAuth);

const uuid = z.string().uuid();
const unit = z.enum(["BOX", "PACK", "PCS"]);
const qty = z.coerce.number().int("Whole numbers only").min(1, "Enter at least 1").max(10_000_000);
const text = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);

// ---- Reads ---------------------------------------------------------------

inventoryRouter.get("/balances", wrap(async (req, res) => {
  const q = z.object({
    locationId: uuid.optional(),
    search: z.string().trim().optional(),
    lowOnly: z.enum(["true", "false"]).default("false"),
  }).parse(req.query);
  const items = await query(
    `select p.id as product_id, p.sku, p.name, p.category, p.pcs_per_pack, p.packs_per_box, p.reorder_level_pcs,
            l.id as location_id, l.code as location_code, l.name as location_name, l.type as location_type,
            b.qty_pcs, b.updated_at
       from stock_balances b
       join products p on p.id = b.product_id
       join locations l on l.id = b.location_id
      where ($1::uuid is null or b.location_id = $1)
        and ($2::text is null or p.sku ilike $2 or p.name ilike $2)
        and (not $3::boolean or b.qty_pcs <= p.reorder_level_pcs)
      order by p.name, l.name`,
    [q.locationId ?? null, q.search ? `%${q.search}%` : null, q.lowOnly === "true"]);
  res.json({ items });
}));

inventoryRouter.get("/movements", wrap(async (req, res) => {
  const q = z.object({
    productId: uuid.optional(),
    locationId: uuid.optional(),
    type: z.enum(["RECEIPT", "ADJUSTMENT", "TRANSFER", "DELIVERY", "RETURN", "WRITE_OFF"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).default(0),
  }).parse(req.query);
  const params = [q.productId ?? null, q.locationId ?? null, q.type ?? null];
  const where = `($1::uuid is null or m.product_id = $1) and ($2::uuid is null or m.location_id = $2)
                 and ($3::text is null or m.movement_type = $3)`;
  const items = await query(
    `select m.id, m.movement_type, m.direction, m.entered_unit, m.entered_qty, m.pcs_per_unit, m.qty_pcs,
            m.balance_after, m.reference_type, m.reference_no, m.reason, m.transfer_id, m.created_at,
            p.sku, p.name as product_name, l.code as location_code, l.name as location_name, u.name as user_name
       from stock_movements m
       join products p on p.id = m.product_id join locations l on l.id = m.location_id
       join users u on u.id = m.created_by
      where ${where} order by m.seq desc limit $4 offset $5`,
    [...params, q.limit, q.offset]);
  const [{ total }] = await query(`select count(*)::int as total from stock_movements m where ${where}`, params);
  res.json({ items, total });
}));

inventoryRouter.get("/summary", wrap(async (_req, res) => {
  const [totals] = await query(
    `select (select count(*) from products where is_active)::int as active_products,
            (select coalesce(sum(qty_pcs),0) from stock_balances)::int as total_pcs,
            (select count(*) from stock_movements where created_at >= date_trunc('day', now()))::int as movements_today`);
  const low = await query(
    `select p.id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, p.reorder_level_pcs,
            coalesce(sum(b.qty_pcs),0)::int as on_hand_pcs
       from products p left join stock_balances b on b.product_id = p.id
      where p.is_active and p.reorder_level_pcs > 0
      group by p.id having coalesce(sum(b.qty_pcs),0) <= p.reorder_level_pcs
      order by coalesce(sum(b.qty_pcs),0)::float / p.reorder_level_pcs limit 8`);
  const [{ n }] = await query(
    `select count(*)::int as n from (select p.id from products p left join stock_balances b on b.product_id = p.id
      where p.is_active and p.reorder_level_pcs > 0 group by p.id
      having coalesce(sum(b.qty_pcs),0) <= p.reorder_level_pcs) x`);
  const recent = await query(
    `select m.id, m.movement_type, m.direction, m.entered_unit, m.entered_qty, m.qty_pcs, m.created_at,
            p.sku, p.name as product_name, l.name as location_name
       from stock_movements m join products p on p.id = m.product_id join locations l on l.id = m.location_id
      order by m.created_at desc limit 6`);
  res.json({ ...totals, low_stock_count: n, low_stock: low, recent });
}));

// ---- Writes (warehouse team + admin) ----------------------------------------

const warehouse = requireRole("warehouse");

// Goods received from a supplier (PO reference optional until procurement is wired in).
inventoryRouter.post("/receive", warehouse, wrap(async (req, res) => {
  const b = z.object({
    productId: uuid, locationId: uuid, unit, qty,
    referenceNo: text(60), reason: text(200),
  }).parse(req.body);
  const mv = await withTx(async (c) => {
    const m = await postMovement(c, { ...b, type: "RECEIPT", direction: "IN", referenceType: b.referenceNo ? "PO" : null, userId: req.user!.id });
    await postStockGL(c, { kind: "RECEIPT_NO_PO", lines: [{ productId: m.product_id, qtyPcs: m.qty_pcs }], reference: b.referenceNo ?? null, sourceType: "STOCK", sourceId: m.id, userId: req.user!.id });
    return m;
  });
  res.status(201).json(mv);
}));

// Corrections after a count. Reason is mandatory so every difference can be explained.
inventoryRouter.post("/adjust", warehouse, wrap(async (req, res) => {
  const b = z.object({
    productId: uuid, locationId: uuid, unit, qty,
    direction: z.enum(["IN", "OUT"]),
    reason: z.string().trim().min(3, "Give a reason for the adjustment").max(200),
    referenceNo: text(60),
  }).parse(req.body);
  const mv = await withTx(async (c) => {
    const m = await postMovement(c, { ...b, type: "ADJUSTMENT", referenceType: b.referenceNo ? "COUNT" : null, userId: req.user!.id });
    await postStockGL(c, { kind: b.direction === "IN" ? "ADJ_IN" : "ADJ_OUT", lines: [{ productId: m.product_id, qtyPcs: m.qty_pcs }], description: `Stock adjustment: ${b.reason}`,
      reference: b.referenceNo ?? null, sourceType: "STOCK", sourceId: m.id, userId: req.user!.id });
    return m;
  });
  res.status(201).json(mv);
}));

inventoryRouter.post("/transfer", warehouse, wrap(async (req, res) => {
  const b = z.object({
    productId: uuid, fromLocationId: uuid, toLocationId: uuid, unit, qty, reason: text(200),
  }).parse(req.body);
  if (b.fromLocationId === b.toLocationId) throw new AppError(400, "Choose two different locations");
  // transferStock locks both balance rows in a fixed order, so opposite transfers can't deadlock.
  const result = await withTx((c) => transferStock(c, { ...b, userId: req.user!.id }));
  res.status(201).json(result);
}));
