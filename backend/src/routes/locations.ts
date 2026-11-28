import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";

export const locationsRouter = Router();
uuidParams(locationsRouter, "id");
locationsRouter.use(requireAuth);

locationsRouter.get("/", wrap(async (_req, res) => {
  res.json({ items: await query("select id, code, name, type, is_active from locations where is_active order by type, name") });
}));

locationsRouter.post("/", requireRole("warehouse", "logistics"), wrap(async (req, res) => {
  const b = z.object({
    code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/).transform((s) => s.toUpperCase()),
    name: z.string().trim().min(2).max(80),
    type: z.enum(["WAREHOUSE", "VEHICLE"]).default("WAREHOUSE"),
    model: z.string().trim().max(60).nullish().transform((v) => v || null),
    plateNo: z.string().trim().max(20).nullish().transform((v) => v || null),
  }).parse(req.body);
  const [l] = await query("insert into locations (code,name,type,model,plate_no) values ($1,$2,$3,$4,$5) returning *", [b.code, b.name, b.type, b.model, b.plateNo]);
  res.status(201).json(l);
}));

// Setup screens (Warehouse, Truck Profile): the full list including inactive ones, and edits.
locationsRouter.get("/manage", wrap(async (req, res) => {
  const type = z.enum(["WAREHOUSE", "VEHICLE"]).parse(req.query.type);
  res.json({ items: await query(
    `select l.id, l.code, l.name, l.type, l.is_active, l.model, l.plate_no,
            coalesce((select sum(qty_pcs) from stock_balances b where b.location_id = l.id), 0)::int as stock_pcs
       from locations l where l.type = $1 order by l.is_active desc, l.name`, [type]) });
}));

locationsRouter.patch("/:id", requireRole("warehouse", "logistics"), wrap(async (req, res) => {
  const nul = z.string().trim().max(60).nullish().transform((v) => v || null);
  const b = z.object({ name: z.string().trim().min(2).max(80).optional(), is_active: z.boolean().optional(), model: nul.optional(), plateNo: nul.optional() }).parse(req.body);
  if (b.name === undefined && b.is_active === undefined && b.model === undefined && b.plateNo === undefined) throw new AppError(400, "Nothing to change");
  const l = await withTx(async (c) => {
    if (b.is_active === false) {
      const { rows: [s] } = await c.query("select coalesce(sum(qty_pcs),0)::int as pcs from stock_balances where location_id = $1", [req.params.id]);
      if (s.pcs > 0) throw new AppError(409, "This location still holds stock. Move it out before deactivating.");
    }
    const { rows: [row] } = await c.query(
      `update locations set name = coalesce($2,name), is_active = coalesce($3,is_active),
              model = case when $4::boolean then $5 else model end, plate_no = case when $6::boolean then $7 else plate_no end
        where id = $1 returning id, code, name, type, is_active, model, plate_no`,
      [req.params.id, b.name ?? null, b.is_active ?? null, b.model !== undefined, b.model ?? null, b.plateNo !== undefined, b.plateNo ?? null]);
    if (!row) throw new AppError(404, "Location not found");
    await audit(c, { user: req.user!, action: "location.update", entityType: "location", entityId: row.id, summary: `${row.code} updated`, data: b });
    return row;
  });
  res.json(l);
}));
