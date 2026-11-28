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

/** Inventory adjustments: a count session per place. Differences are posted only when it is validated. */
export const countsRouter = Router();
uuidParams(countsRouter, "id");
countsRouter.use(requireAuth, requireRole("warehouse", "logistics", "management", "finance"));
const write = requireRole("warehouse");
const approve = requireRole("warehouse", "management");
const uuid = z.string().uuid();

const HEAD = `select c.id, c.count_no, c.status, c.scope, c.category, c.cutoff_date::text as cutoff_date, c.notes, c.created_at, c.validated_at,
    l.id as location_id, l.name as location_name, p.name as product_name, u.name as created_by_name, v.name as validated_by_name,
    (select count(*)::int from inventory_count_lines x where x.count_id = c.id) as line_count,
    (select count(*)::int from inventory_count_lines x where x.count_id = c.id and x.counted_pcs is not null) as counted_count,
    (select count(*)::int from inventory_count_lines x where x.count_id = c.id and x.counted_pcs is not null and x.counted_pcs <> x.theoretical_pcs) as diff_count
  from inventory_counts c join locations l on l.id = c.location_id left join products p on p.id = c.product_id
  join users u on u.id = c.created_by left join users v on v.id = c.validated_by`;

countsRouter.get("/", wrap(async (req, res) => {
  const status = z.enum(["IN_PROGRESS", "DONE", "CANCELLED"]).optional().parse(req.query.status);
  res.json({ items: await query(`${HEAD} where ($1::text is null or c.status = $1) order by c.created_at desc limit 200`, [status ?? null]) });
}));

countsRouter.get("/categories", wrap(async (_req, res) => {
  const rows = await query("select distinct category from products where is_active and category is not null and category <> '' order by category");
  res.json({ items: rows.map((r: any) => r.category) });
}));

countsRouter.get("/:id", wrap(async (req, res) => {
  const [count] = await query(`${HEAD} where c.id = $1`, [req.params.id]);
  if (!count) throw new AppError(404, "Count not found");
  const lines = await query(
    `select x.id, x.product_id, x.theoretical_pcs, x.counted_pcs, p.sku, p.name, p.category, p.pcs_per_pack, p.packs_per_box, (p.cost_price / (p.pcs_per_pack * p.packs_per_box))::float8 as cost_per_pcs
       from inventory_count_lines x join products p on p.id = x.product_id where x.count_id = $1 order by p.name`, [req.params.id]);
  res.json({ count, lines });
}));

countsRouter.post("/", write, wrap(async (req, res) => {
  const b = z.object({
    locationId: uuid, scope: z.enum(["ALL", "CATEGORY", "PRODUCT"]),
    category: z.string().trim().max(60).nullish().transform((v) => v || null), productId: z.string().uuid().nullish().or(z.literal("")).transform((v) => v || null),
    cutoffDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("")).transform((v) => v || null),
    notes: z.string().trim().max(300).nullish().transform((v) => v || null),
  }).parse(req.body);
  if (b.scope === "CATEGORY" && !b.category) throw new AppError(400, "Choose a category to count");
  if (b.scope === "PRODUCT" && !b.productId) throw new AppError(400, "Choose a product to count");
  const out = await withTx(async (c) => {
    const { rows: [loc] } = await c.query("select is_active from locations where id = $1", [b.locationId]);
    if (!loc?.is_active) throw new AppError(404, "Location not found");
    const { rows: [open] } = await c.query("select count_no from inventory_counts where location_id = $1 and status = 'IN_PROGRESS' and scope = 'ALL' limit 1", [b.locationId]);
    if (open && b.scope === "ALL") throw new AppError(409, `${open.count_no} is already counting everything at this location. Validate or cancel it first.`);
    const { rows: [n] } = await c.query(
      `insert into inventory_counts (location_id, scope, category, product_id, cutoff_date, notes, created_by)
       values ($1,$2,$3,$4, coalesce($5::date, (now() at time zone 'Asia/Manila')::date), $6, $7) returning id, count_no`,
      [b.locationId, b.scope, b.scope === "CATEGORY" ? b.category : null, b.scope === "PRODUCT" ? b.productId : null, b.cutoffDate, b.notes, req.user!.id]);
    const { rowCount } = await c.query(
      `insert into inventory_count_lines (count_id, product_id, theoretical_pcs)
       select $1, p.id, coalesce(sb.qty_pcs, 0) from products p left join stock_balances sb on sb.product_id = p.id and sb.location_id = $2
        where p.is_active and ($3 = 'PRODUCT' and p.id = $5 or $3 <> 'PRODUCT' and coalesce(sb.qty_pcs, 0) > 0 and ($3 = 'ALL' or p.category = $4))`,
      [n.id, b.locationId, b.scope, b.category, b.productId]);
    if (!rowCount) throw new AppError(409, "Nothing is stocked there for that scope, so there is nothing to count.");
    await audit(c, { user: req.user!, action: "count.create", entityType: "inventory_count", entityId: n.id, summary: `${n.count_no} started (${rowCount} products)` });
    return n;
  });
  res.status(201).json(out);
}));

// Save counted quantities (in PCS). A null clears a line.
countsRouter.put("/:id/lines", write, wrap(async (req, res) => {
  const b = z.object({ lines: z.array(z.object({ lineId: uuid, countedPcs: z.coerce.number().int().min(0).max(100_000_000).nullable() })).min(1).max(2000) }).parse(req.body);
  await withTx(async (c) => {
    const { rows: [cnt] } = await c.query("select status from inventory_counts where id = $1 for update", [req.params.id]);
    if (!cnt) throw new AppError(404, "Count not found");
    if (cnt.status !== "IN_PROGRESS") throw new AppError(409, "This count is already closed");
    for (const l of b.lines) await c.query("update inventory_count_lines set counted_pcs = $3 where id = $1 and count_id = $2", [l.lineId, req.params.id, l.countedPcs]);
  });
  res.json({ ok: true });
}));

// Validate: counted lines that differ are posted as stock adjustments against the quantity the system had when the count started.
countsRouter.post("/:id/validate", approve, wrap(async (req, res) => {
  const out = await withTx(async (c) => {
    const { rows: [cnt] } = await c.query("select * from inventory_counts where id = $1 for update", [req.params.id]);
    if (!cnt) throw new AppError(404, "Count not found");
    if (cnt.status !== "IN_PROGRESS") throw new AppError(409, `${cnt.count_no} is already ${cnt.status.toLowerCase()}`);
    const { rows: lines } = await c.query("select * from inventory_count_lines where count_id = $1 and counted_pcs is not null for update", [cnt.id]);
    if (!lines.length) throw new AppError(409, "Enter at least one counted quantity before validating");
    let gain = 0, loss = 0;
    for (const l of lines) {
      const diff = l.counted_pcs - l.theoretical_pcs;
      if (diff === 0) continue;
      const m = await postMovement(c, {
        productId: l.product_id, locationId: cnt.location_id, type: "ADJUSTMENT", direction: diff > 0 ? "IN" : "OUT", unit: "PCS", qty: Math.abs(diff),
        referenceType: "COUNT", referenceNo: cnt.count_no, reason: `Inventory count ${cnt.count_no}`, userId: req.user!.id,
      });
      await postStockGL(c, { kind: diff > 0 ? "ADJ_IN" : "ADJ_OUT", lines: [{ productId: l.product_id, qtyPcs: Math.abs(diff) }], description: `Inventory count ${cnt.count_no}`,
        reference: cnt.count_no, sourceType: "STOCK", sourceId: m.id, userId: req.user!.id });
      if (diff > 0) gain++; else loss++;
    }
    await c.query("update inventory_counts set status = 'DONE', validated_by = $2, validated_at = now() where id = $1", [cnt.id, req.user!.id]);
    await audit(c, { user: req.user!, action: "count.validate", entityType: "inventory_count", entityId: cnt.id, summary: `${cnt.count_no} validated: ${gain} gains, ${loss} losses` });
    return { count_no: cnt.count_no, adjusted: gain + loss, gains: gain, losses: loss, uncounted: (await c.query("select count(*)::int as n from inventory_count_lines where count_id = $1 and counted_pcs is null", [cnt.id])).rows[0].n };
  });
  res.json(out);
}));

countsRouter.post("/:id/cancel", write, wrap(async (req, res) => {
  const [c] = await query("update inventory_counts set status = 'CANCELLED' where id = $1 and status = 'IN_PROGRESS' returning id", [req.params.id]);
  if (!c) throw new AppError(409, "Only a count in progress can be cancelled");
  res.json({ ok: true });
}));
