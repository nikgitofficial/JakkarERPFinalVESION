import type { PoolClient } from "pg";
import { AppError as HttpError } from "../lib/errors";
import type { Unit } from "../lib/units";
import { transferStock } from "./inventory";

const T = {
  trips: "trips",
  tripOrders: "trip_orders",
  soLines: "sales_order_lines",
  balances: "stock_balances",
};

type Db = { query: (text: string, params?: any[]) => Promise<{ rows: any[] }> };

export const factor = (p: { pcs_per_pack: number; packs_per_box: number }, u: string) =>
  u === "PCS" ? 1 : u === "PACK" ? p.pcs_per_pack : p.pcs_per_pack * p.packs_per_box;

/** Required (from bookings), loaded (from confirmed loads) and warehouse on-hand, per product. */
export async function loadRows(db: Db, tripId: string) {
  const { rows } = await db.query(
    `SELECT p.id AS product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box,
            r.required_pcs::int AS required_pcs,
            COALESCE(l.loaded_pcs, 0)::int AS loaded_pcs,
            COALESCE(b.qty_pcs, 0)::int AS on_hand_pcs
       FROM (SELECT sl.product_id, SUM(sl.qty_pcs) AS required_pcs
               FROM ${T.tripOrders} tor JOIN ${T.soLines} sl ON sl.so_id = tor.so_id WHERE tor.trip_id = $1
              GROUP BY sl.product_id) r
       JOIN products p ON p.id = r.product_id
       JOIN ${T.trips} t ON t.id = $1
       LEFT JOIN (SELECT ll.product_id, SUM(ll.qty_pcs) AS loaded_pcs
                    FROM trip_loads tl JOIN trip_load_lines ll ON ll.load_id = tl.id
                   WHERE tl.trip_id = $1 GROUP BY ll.product_id) l ON l.product_id = p.id
       LEFT JOIN ${T.balances} b ON b.product_id = p.id AND b.location_id = t.warehouse_id
      ORDER BY p.sku`,
    [tripId],
  );
  return rows;
}

export async function confirmLoad(
  client: PoolClient, tripId: string, userId: string,
  input: { notes?: string; lines: { productId: string; unit: Unit; qty: number }[] },
) {
  const { rows: [trip] } = await client.query(
    `SELECT id, trip_no, status, vehicle_id, warehouse_id FROM ${T.trips} WHERE id = $1 FOR UPDATE`, [tripId]);
  if (!trip) throw new HttpError(404, "Trip not found");
  if (trip.status !== "LOADING") throw new HttpError(409, "Start loading before confirming a load");
  if (!trip.vehicle_id) throw new HttpError(409, "This trip has no vehicle to load onto");
  if (!input.lines.length) throw new HttpError(400, "Enter at least one quantity");

  const rows = await loadRows(client, tripId);
  const byId = new Map<string, any>(rows.map((r: any) => [r.product_id, r] as [string, any]));

  const prepared = input.lines.map((l) => {
    const r = byId.get(l.productId);
    if (!r) throw new HttpError(400, "A product is not on this trip's loading list");
    if (!["BOX", "PACK", "PCS"].includes(l.unit) || !Number.isInteger(l.qty) || l.qty <= 0)
      throw new HttpError(400, `Invalid quantity for ${r.name}`);
    const per = factor(r, l.unit);
    const pcs = l.qty * per;
    if (r.loaded_pcs + pcs > r.required_pcs) throw new HttpError(409, `${r.name}: more than the loading list needs`);
    return { ...l, per, pcs, name: r.name as string };
  });

  const { rows: [{ n }] } = await client.query(`SELECT nextval('load_number_seq')::int AS n`);
  const loadNo = `LD-${String(n).padStart(4, "0")}`;
  const { rows: [load] } = await client.query(
    `INSERT INTO trip_loads (load_no, trip_id, loaded_by, notes) VALUES ($1,$2,$3,$4) RETURNING id`,
    [loadNo, tripId, userId, input.notes?.trim() || null]);

  for (const l of prepared) {
    await client.query(
      `INSERT INTO trip_load_lines (load_id, product_id, entered_unit, entered_qty, pcs_per_unit, qty_pcs)
       VALUES ($1,$2,$3,$4,$5,$6)`, [load.id, l.productId, l.unit, l.qty, l.per, l.pcs]);
    // Throws if the warehouse does not have enough, which rolls the whole load back.
    await transferStock(client, {
      productId: l.productId, fromLocationId: trip.warehouse_id, toLocationId: trip.vehicle_id,
      unit: l.unit, qty: l.qty, userId, referenceNo: trip.trip_no, reason: `Loaded ${loadNo}`,
    });
  }
  return { id: load.id as string, load_no: loadNo };
}
