import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";
import { postMovement } from "../services/inventory";
import { postStockGL } from "../services/ledger";

/** Scrap orders: damaged or spoiled stock is drafted, then validated to remove it from stock and the books. */
export const scrapRouter = Router();
uuidParams(scrapRouter, "id");
scrapRouter.use(requireAuth, requireRole("warehouse", "logistics", "management", "finance"));
const write = requireRole("warehouse");        // admin always passes
const approve = requireRole("warehouse", "management");
const uuid = z.string().uuid();

const SELECT = `select s.id, s.scrap_no, s.status, s.unit, s.qty, s.reason, s.source_ref, s.created_at, s.validated_at,
    p.id as product_id, p.sku, p.name as product_name, p.pcs_per_pack, p.packs_per_box, l.id as location_id, l.name as location_name,
    u.name as created_by_name, v.name as validated_by_name
  from scrap_orders s join products p on p.id = s.product_id join locations l on l.id = s.location_id join users u on u.id = s.created_by left join users v on v.id = s.validated_by`;

scrapRouter.get("/", wrap(async (req, res) => {
  const q = z.object({ status: z.enum(["DRAFT", "DONE", "CANCELLED"]).optional(), search: z.string().trim().optional() }).parse(req.query);
  const items = await query(
    `${SELECT} where ($1::text is null or s.status = $1) and ($2::text is null or s.scrap_no ilike $2 or p.name ilike $2 or p.sku ilike $2)
      order by s.created_at desc limit 200`, [q.status ?? null, q.search ? `%${q.search}%` : null]);
  res.json({ items });
}));

const body = z.object({
  productId: uuid, locationId: uuid, unit: z.enum(["BOX", "PACK", "PCS"]), qty: z.coerce.number().int("Whole numbers only").min(1, "Enter at least 1").max(1_000_000),
  reason: z.string().trim().min(3, "Give a reason").max(200), sourceRef: z.string().trim().max(60).nullish().transform((v) => v || null),
});

scrapRouter.post("/", write, wrap(async (req, res) => {
  const b = body.parse(req.body);
  const row = await withTx(async (c) => {
    const { rows: [p] } = await c.query("select is_active from products where id = $1", [b.productId]);
    if (!p) throw new AppError(404, "Product not found");
    if (!p.is_active) throw new AppError(409, "That product is inactive");
    const { rows: [l] } = await c.query("select is_active from locations where id = $1", [b.locationId]);
    if (!l?.is_active) throw new AppError(404, "Source location not found");
    const { rows: [s] } = await c.query(
      "insert into scrap_orders (product_id, location_id, unit, qty, reason, source_ref, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id, scrap_no",
      [b.productId, b.locationId, b.unit, b.qty, b.reason, b.sourceRef, req.user!.id]);
    await audit(c, { user: req.user!, action: "scrap.create", entityType: "scrap_order", entityId: s.id, summary: `${s.scrap_no} drafted` });
    return s;
  });
  res.status(201).json(row);
}));

// Validate: the stock leaves the location and the loss is booked.
scrapRouter.post("/:id/validate", approve, wrap(async (req, res) => {
  const out = await withTx(async (c) => {
    const { rows: [s] } = await c.query("select * from scrap_orders where id = $1 for update", [req.params.id]);
    if (!s) throw new AppError(404, "Scrap order not found");
    if (s.status !== "DRAFT") throw new AppError(409, `${s.scrap_no} is already ${s.status.toLowerCase()}`);
    const mv = await postMovement(c, {
      productId: s.product_id, locationId: s.location_id, type: "WRITE_OFF", direction: "OUT", unit: s.unit, qty: s.qty,
      referenceType: "SCRAP", referenceNo: s.scrap_no, reason: `Scrap: ${s.reason}`, userId: req.user!.id,
    });
    await postStockGL(c, { kind: "WRITE_OFF", lines: [{ productId: s.product_id, qtyPcs: mv.qty_pcs }], description: `Scrap ${s.scrap_no}: ${s.reason}`, reference: s.scrap_no, sourceType: "SCRAP", sourceId: s.id, userId: req.user!.id });
    await c.query("update scrap_orders set status = 'DONE', movement_id = $2, validated_by = $3, validated_at = now() where id = $1", [s.id, mv.id, req.user!.id]);
    await audit(c, { user: req.user!, action: "scrap.validate", entityType: "scrap_order", entityId: s.id, summary: `${s.scrap_no} validated`, data: { qtyPcs: mv.qty_pcs } });
    return { id: s.id, scrap_no: s.scrap_no, qty_pcs: mv.qty_pcs };
  });
  res.json(out);
}));

scrapRouter.post("/:id/cancel", write, wrap(async (req, res) => {
  const [s] = await query("update scrap_orders set status = 'CANCELLED' where id = $1 and status = 'DRAFT' returning id", [req.params.id]);
  if (!s) throw new AppError(409, "Only a draft scrap order can be cancelled");
  res.json({ ok: true });
}));

