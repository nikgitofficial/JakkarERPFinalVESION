import { Router } from "express";
import { z } from "zod";
import { pool, withTx } from "../db/pool";
import { wrap as asyncHandler } from "../lib/async";
import { AppError as HttpError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";
import { confirmLoad, loadRows } from "../services/loading";

const r = Router();
uuidParams(r, "id");
r.use(requireAuth);
const view = requireRole("warehouse", "logistics", "management");
const act = requireRole("warehouse");

// Queue: trips waiting to load, being loaded, or on the road.
r.get("/loading", view, asyncHandler(async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "";
  const wanted = ["SCHEDULED", "LOADING", "DISPATCHED"].includes(status) ? [status] : ["SCHEDULED", "LOADING"];
  const { rows } = await pool.query(
    `SELECT t.id, t.trip_no, t.trip_date, t.status, ro.code AS route_code, ro.name AS route_name,
            v.name AS vehicle_name, t.driver_name, w.name AS warehouse_name,
            (SELECT COUNT(*)::int FROM trip_orders tor WHERE tor.trip_id = t.id) AS order_count,
            COALESCE((SELECT SUM(sl.qty_pcs) FROM trip_orders tor JOIN sales_order_lines sl ON sl.so_id = tor.so_id
                       WHERE tor.trip_id = t.id), 0)::int AS required_pcs,
            COALESCE((SELECT SUM(ll.qty_pcs) FROM trip_loads tl JOIN trip_load_lines ll ON ll.load_id = tl.id
                       WHERE tl.trip_id = t.id), 0)::int AS loaded_pcs
       FROM trips t
       JOIN routes ro ON ro.id = t.route_id
       LEFT JOIN locations v ON v.id = t.vehicle_id
       LEFT JOIN locations w ON w.id = t.warehouse_id
      WHERE t.status = ANY($1)
      ORDER BY t.trip_date, t.trip_no`, [wanted]);
  res.json({ items: rows });
}));

// Loading sheet.
r.get("/loading/:id", view, asyncHandler(async (req, res) => {
  const { rows: [trip] } = await pool.query(
    `SELECT t.id, t.trip_no, t.status, t.trip_date, ro.code AS route_code, ro.name AS route_name,
            w.name AS warehouse_name, v.name AS vehicle_name, t.driver_name, t.salesman_name
       FROM trips t JOIN routes ro ON ro.id = t.route_id
       LEFT JOIN locations v ON v.id = t.vehicle_id
       LEFT JOIN locations w ON w.id = t.warehouse_id
      WHERE t.id = $1`, [req.params.id]);
  if (!trip) throw new HttpError(404, "Trip not found");
  const load = await loadRows(pool, trip.id);
  const { rows: loads } = await pool.query(
    `SELECT tl.id, tl.load_no, tl.loaded_at, tl.notes, u.name AS loaded_by_name,
            COALESCE(json_agg(json_build_object('sku', p.sku, 'name', p.name, 'unit', ll.entered_unit,
                    'qty', ll.entered_qty, 'qty_pcs', ll.qty_pcs) ORDER BY p.sku), '[]') AS lines
       FROM trip_loads tl
       JOIN users u ON u.id = tl.loaded_by
       JOIN trip_load_lines ll ON ll.load_id = tl.id
       JOIN products p ON p.id = ll.product_id
      WHERE tl.trip_id = $1
      GROUP BY tl.id, u.name
      ORDER BY tl.loaded_at DESC`, [trip.id]);
  res.json({ trip, load, loads });
}));

r.post("/loading/:id/start", act, asyncHandler(async (req, res) => {
  await withTx(async (c) => {
    const { rows: [t] } = await c.query(
      `UPDATE trips SET status = 'LOADING', updated_at = now() WHERE id = $1 AND status = 'SCHEDULED' RETURNING trip_no`, [req.params.id]);
    if (!t) throw new HttpError(409, "Only a scheduled trip can start loading");
    await audit(c, { user: req.user!, action: "trip.start_loading", entityType: "trip", entityId: req.params.id, summary: `${t.trip_no} started loading` });
  });
  res.json({ ok: true });
}));

const confirmBody = z.object({
  notes: z.string().trim().max(300).nullish().transform((v) => v || undefined),
  lines: z.array(z.object({
    productId: z.string().uuid(), unit: z.enum(["BOX", "PACK", "PCS"]),
    qty: z.coerce.number().int("Whole numbers only").min(1).max(1_000_000),
  })).min(1, "Enter at least one quantity").max(200),
});

r.post("/loading/:id/confirm", act, asyncHandler(async (req, res) => {
  const b = confirmBody.parse(req.body);
  const out = await withTx(async (c) => {
    const load = await confirmLoad(c, req.params.id, req.user!.id, b);
    await audit(c, { user: req.user!, action: "trip.load", entityType: "trip", entityId: req.params.id,
      summary: `${load.load_no} confirmed`, data: { lines: b.lines.length } });
    return load;
  });
  res.status(201).json(out);
}));

r.post("/loading/:id/dispatch", act, asyncHandler(async (req, res) => {
  await withTx(async (c) => {
    const { rows: [t] } = await c.query(
      `UPDATE trips SET status = 'DISPATCHED', updated_at = now()
        WHERE id = $1 AND status = 'LOADING'
          AND EXISTS (SELECT 1 FROM trip_loads WHERE trip_id = $1) RETURNING trip_no`, [req.params.id]);
    if (!t) throw new HttpError(409, "Confirm at least one load before dispatching");
    await audit(c, { user: req.user!, action: "trip.dispatch", entityType: "trip", entityId: req.params.id, summary: `${t.trip_no} dispatched` });
  });
  res.json({ ok: true });
}));

export default r;
