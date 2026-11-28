import { randomUUID } from "node:crypto";
import { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { Packaging, Unit, pcsPerUnit } from "../lib/units";

export type MovementType = "RECEIPT" | "ADJUSTMENT" | "TRANSFER" | "DELIVERY" | "RETURN" | "WRITE_OFF";

export interface MovementInput {
  productId: string;
  locationId: string;
  type: MovementType;
  direction: "IN" | "OUT";
  unit: Unit;
  qty: number;
  referenceType?: string | null;
  referenceNo?: string | null;
  reason?: string | null;
  transferId?: string | null;
  userId: string;
}

/**
 * The single place where stock changes. Must run inside a transaction.
 * Updates the PCS balance and appends an immutable ledger row with the unit + conversion used.
 */
export async function postMovement(c: PoolClient, i: MovementInput) {
  const { rows: [product] } = await c.query<Packaging & { is_active: boolean; sku: string }>(
    "select sku, pcs_per_pack, packs_per_box, is_active from products where id = $1", [i.productId]);
  if (!product) throw new AppError(404, "Product not found");
  if (!product.is_active) throw new AppError(409, `${product.sku} is inactive and can't be moved`);

  const { rows: [loc] } = await c.query("select is_active from locations where id = $1", [i.locationId]);
  if (!loc) throw new AppError(404, "Location not found");
  if (!loc.is_active) throw new AppError(409, "That location is inactive");

  const factor = pcsPerUnit(product, i.unit);
  const qtyPcs = i.qty * factor;
  let balanceAfter: number;

  if (i.direction === "IN") {
    const { rows: [b] } = await c.query(
      `insert into stock_balances (product_id, location_id, qty_pcs) values ($1,$2,$3)
       on conflict (product_id, location_id)
       do update set qty_pcs = stock_balances.qty_pcs + excluded.qty_pcs, updated_at = now()
       returning qty_pcs`, [i.productId, i.locationId, qtyPcs]);
    balanceAfter = b.qty_pcs;
  } else {
    const { rows: [cur] } = await c.query(
      "select qty_pcs from stock_balances where product_id=$1 and location_id=$2 for update",
      [i.productId, i.locationId]);
    const onHand: number = cur?.qty_pcs ?? 0;
    if (onHand < qtyPcs) {
      throw new AppError(409, `Not enough stock: ${onHand} PCS on hand, ${qtyPcs} PCS requested`);
    }
    const { rows: [b] } = await c.query(
      `update stock_balances set qty_pcs = qty_pcs - $3, updated_at = now()
       where product_id=$1 and location_id=$2 returning qty_pcs`, [i.productId, i.locationId, qtyPcs]);
    balanceAfter = b.qty_pcs;
  }

  const { rows: [mv] } = await c.query(
    `insert into stock_movements
      (product_id, location_id, movement_type, direction, entered_unit, entered_qty, pcs_per_unit, qty_pcs,
       balance_after, reference_type, reference_no, reason, transfer_id, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning *`,
    [i.productId, i.locationId, i.type, i.direction, i.unit, i.qty, factor, qtyPcs, balanceAfter,
     i.referenceType ?? null, i.referenceNo ?? null, i.reason ?? null, i.transferId ?? null, i.userId]);
  return mv;
}

/** Moves stock between two locations as a paired OUT + IN. Used by warehouse loading. */
export async function transferStock(c: PoolClient, i: {
  productId: string; fromLocationId: string; toLocationId: string; unit: Unit; qty: number;
  userId: string; referenceNo?: string | null; reason?: string | null;
}) {
  if (i.fromLocationId === i.toLocationId) throw new AppError(400, "Pick two different locations");
  await lockBalances(c, i.productId, [i.fromLocationId, i.toLocationId]);
  const transferId = randomUUID();
  const base = {
    productId: i.productId, type: "TRANSFER" as const, unit: i.unit, qty: i.qty, reason: i.reason ?? null,
    transferId, referenceType: "TRANSFER", referenceNo: i.referenceNo ?? transferId.slice(0, 8).toUpperCase(), userId: i.userId,
  };
  const out = await postMovement(c, { ...base, locationId: i.fromLocationId, direction: "OUT" });
  const inn = await postMovement(c, { ...base, locationId: i.toLocationId, direction: "IN" });
  return { out, in: inn };
}

/**
 * Locks the balance rows of one product at several locations in a fixed order (by location id).
 * Two transfers running in opposite directions would otherwise lock the same two rows in opposite
 * order and deadlock. Missing rows are simply skipped; they are created by the movement itself.
 */
export async function lockBalances(c: PoolClient, productId: string, locationIds: string[]) {
  await c.query(
    `select 1 from stock_balances where product_id = $1 and location_id = any($2::uuid[])
      order by location_id for update`, [productId, locationIds]);
}
