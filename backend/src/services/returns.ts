import { postStockGL } from "./ledger";
import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { Unit, pcsPerUnit } from "../lib/units";
import { audit } from "./audit";
import { lockBalances, postMovement } from "./inventory";

export const QUARANTINE_CODE = "QUAR";
export type Disposition = "GOOD" | "DAMAGED" | "EXPIRED";
type User = { id: string; name: string };

export interface TruckReturnInput {
  reason: string; notes: string | null;
  lines: { productId: string; disposition: Disposition; unit: Unit; qty: number }[];
}
export interface CustomerReturnInput {
  invoiceId: string; reason: string; notes: string | null;
  lines: { invoiceLineId: string; disposition: Disposition; unit: Unit; qty: number }[];
}
export interface WriteOffInput {
  tripId: string | null; reason: string; notes: string | null;
  lines: { productId: string; unit: Unit; qty: number }[];
}

async function quarantineId(c: PoolClient): Promise<string> {
  const { rows: [q] } = await c.query("select id from locations where code = $1 and is_active", [QUARANTINE_CODE]);
  if (!q) throw new AppError(409, "The quarantine location is missing or inactive. Ask an administrator to restore it.");
  return q.id;
}

async function insertReturn(c: PoolClient, r: {
  kind: string; tripId?: string | null; invoiceId?: string | null; customerId?: string | null;
  reason: string; notes: string | null; userId: string;
}) {
  const { rows: [row] } = await c.query(
    `insert into returns (kind, trip_id, invoice_id, customer_id, reason, notes, created_by)
     values ($1,$2,$3,$4,$5,$6,$7) returning id, return_no`,
    [r.kind, r.tripId ?? null, r.invoiceId ?? null, r.customerId ?? null, r.reason, r.notes, r.userId]);
  return row as { id: string; return_no: string };
}

async function insertLine(c: PoolClient, l: {
  returnId: string; productId: string; disposition: string; unit: Unit; qty: number; per: number;
  invoiceLineId?: string | null; fromId?: string | null; toId?: string | null;
  outMovementId?: string | null; inMovementId?: string | null;
}) {
  await c.query(
    `insert into return_lines (return_id, product_id, disposition, entered_unit, entered_qty, pcs_per_unit, qty_pcs,
                               invoice_line_id, from_location_id, to_location_id, out_movement_id, in_movement_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [l.returnId, l.productId, l.disposition, l.unit, l.qty, l.per, l.qty * l.per, l.invoiceLineId ?? null,
     l.fromId ?? null, l.toId ?? null, l.outMovementId ?? null, l.inMovementId ?? null]);
}

/** What is still physically on a trip's truck per product: loaded - delivered - returned - written off. */
export async function truckBalance(c: { query: PoolClient["query"] }, tripId: string): Promise<Map<string, number>> {
  const { rows } = await c.query(
    `select p.id as product_id,
            coalesce((select sum(ll.qty_pcs) from trip_loads tl join trip_load_lines ll on ll.load_id = tl.id
                       where tl.trip_id = $1 and ll.product_id = p.id), 0)::int
          - coalesce((select sum(dl.delivered_pcs) from trip_deliveries d join trip_delivery_lines dl on dl.delivery_id = d.id
                       where d.trip_id = $1 and dl.product_id = p.id), 0)::int
          - coalesce((select sum(rl.qty_pcs) from returns r join return_lines rl on rl.return_id = r.id
                       where r.trip_id = $1 and rl.product_id = p.id), 0)::int as left_pcs
       from products p`, [tripId]);
  return new Map(rows.map((r: any) => [r.product_id as string, r.left_pcs as number]));
}

async function lockTripOnRoad(c: PoolClient, tripId: string) {
  const { rows: [trip] } = await c.query(
    "select id, trip_no, status, vehicle_id, warehouse_id from trips where id = $1 for update", [tripId]);
  if (!trip) throw new AppError(404, "Trip not found");
  if (trip.status !== "DISPATCHED") {
    throw new AppError(409, trip.status === "COMPLETED"
      ? `${trip.trip_no} is already reconciled and closed`
      : "Goods can only be returned from a trip that is on the road");
  }
  if (!trip.vehicle_id) throw new AppError(409, "This trip has no vehicle");
  return trip as { id: string; trip_no: string; status: string; vehicle_id: string; warehouse_id: string };
}

async function productsById(c: PoolClient, ids: string[]) {
  const { rows } = await c.query(
    "select id, sku, name, pcs_per_pack, packs_per_box from products where id = any($1::uuid[])", [ids]);
  return new Map<string, any>(rows.map((p: any) => [p.id as string, p] as [string, any]));
}

/** Goods coming back on the truck. Good stock goes to the warehouse, damaged or expired stock to quarantine. */
export async function createTruckReturn(c: PoolClient, tripId: string, user: User, input: TruckReturnInput) {
  const trip = await lockTripOnRoad(c, tripId);
  if (!input.lines.length) throw new AppError(400, "Add at least one product");

  const products = await productsById(c, input.lines.map((l) => l.productId));
  const wanted = new Map<string, number>();
  const prepared = input.lines.map((l) => {
    const p = products.get(l.productId);
    if (!p) throw new AppError(404, "A product no longer exists");
    const per = pcsPerUnit(p, l.unit);
    wanted.set(l.productId, (wanted.get(l.productId) ?? 0) + l.qty * per);
    return { ...l, per, p };
  });

  const onTruck = await truckBalance(c, tripId);
  for (const [productId, pcs] of wanted) {
    const left = onTruck.get(productId) ?? 0;
    if (pcs > left) {
      throw new AppError(409, `${products.get(productId).sku}: ${pcs} PCS entered but only ${left} PCS of this trip's load are still on the truck`);
    }
  }

  const quarantine = await quarantineId(c);
  const ret = await insertReturn(c, { kind: "TRUCK_RETURN", tripId, reason: input.reason, notes: input.notes, userId: user.id });

  for (const l of prepared) {
    const toId = l.disposition === "GOOD" ? trip.warehouse_id : quarantine;
    await lockBalances(c, l.productId, [trip.vehicle_id, toId]);
    const common = {
      productId: l.productId, unit: l.unit, qty: l.qty, type: "RETURN" as const, referenceType: "RETURN",
      referenceNo: ret.return_no, userId: user.id,
      reason: `${l.disposition === "GOOD" ? "Returned in good condition" : `Returned ${l.disposition.toLowerCase()}`} from ${trip.trip_no}: ${input.reason}`,
    };
    const out = await postMovement(c, { ...common, locationId: trip.vehicle_id, direction: "OUT" });
    const inn = await postMovement(c, { ...common, locationId: toId, direction: "IN" });
    await insertLine(c, { returnId: ret.id, productId: l.productId, disposition: l.disposition, unit: l.unit, qty: l.qty,
      per: l.per, fromId: trip.vehicle_id, toId, outMovementId: out.id, inMovementId: inn.id });
  }

  await audit(c, { user, action: "return.truck", entityType: "return", entityId: ret.id,
    summary: `${ret.return_no} from ${trip.trip_no}`, data: { tripId, lines: input.lines, reason: input.reason } });
  return ret;
}

/** Goods a customer sends back after an invoice was issued. Always linked to the invoice lines they came from. */
export async function createCustomerReturn(c: PoolClient, user: User, input: CustomerReturnInput) {
  if (!input.lines.length) throw new AppError(400, "Add at least one product");
  const { rows: [inv] } = await c.query(
    `select i.id, i.invoice_no, i.status, i.customer_id, coalesce(t.warehouse_id, i.van_warehouse_id) as warehouse_id
       from invoices i left join trips t on t.id = i.trip_id where i.id = $1 for update of i`, [input.invoiceId]);
  if (!inv) throw new AppError(404, "Invoice not found");
  if (inv.status === "VOID") throw new AppError(409, `${inv.invoice_no} is void`);

  const ids = input.lines.map((l) => l.invoiceLineId);
  const { rows: invLines } = await c.query(
    `select l.id, l.product_id, l.qty_pcs, p.sku, p.pcs_per_pack, p.packs_per_box,
            coalesce((select sum(rl.qty_pcs) from return_lines rl join returns r on r.id = rl.return_id
                       where rl.invoice_line_id = l.id and r.kind = 'CUSTOMER_RETURN'), 0)::int as returned_pcs
       from invoice_lines l join products p on p.id = l.product_id
      where l.invoice_id = $1 and l.id = any($2::uuid[])`, [input.invoiceId, ids]);
  const byId = new Map<string, any>(invLines.map((l: any) => [l.id as string, l] as [string, any]));

  const wanted = new Map<string, number>();
  const prepared = input.lines.map((l) => {
    const il = byId.get(l.invoiceLineId);
    if (!il) throw new AppError(400, `A product on this return isn't on ${inv.invoice_no}`);
    const per = pcsPerUnit(il, l.unit);
    wanted.set(il.id, (wanted.get(il.id) ?? 0) + l.qty * per);
    return { ...l, per, il };
  });
  for (const [lineId, pcs] of wanted) {
    const il = byId.get(lineId);
    const left = il.qty_pcs - il.returned_pcs;
    if (pcs > left) throw new AppError(409, `${il.sku}: ${pcs} PCS entered but only ${left} PCS of ${inv.invoice_no} can still be returned`);
  }

  const quarantine = await quarantineId(c);
  const ret = await insertReturn(c, { kind: "CUSTOMER_RETURN", invoiceId: inv.id, customerId: inv.customer_id,
    reason: input.reason, notes: input.notes, userId: user.id });

  for (const l of prepared) {
    const toId = l.disposition === "GOOD" ? inv.warehouse_id : quarantine;
    const inn = await postMovement(c, {
      productId: l.il.product_id, locationId: toId, type: "RETURN", direction: "IN", unit: l.unit, qty: l.qty,
      referenceType: "RETURN", referenceNo: ret.return_no, userId: user.id,
      reason: `Customer return on ${inv.invoice_no} (${l.disposition.toLowerCase()}): ${input.reason}`,
    });
    await insertLine(c, { returnId: ret.id, productId: l.il.product_id, disposition: l.disposition, unit: l.unit, qty: l.qty,
      per: l.per, invoiceLineId: l.il.id, toId, inMovementId: inn.id });
  }

  await postStockGL(c, { kind: "RETURN_IN", lines: prepared.map((l) => ({ productId: l.il.product_id, qtyPcs: l.qty * l.per })), description: `Goods returned on ${inv.invoice_no} (${ret.return_no})`,
    reference: ret.return_no, sourceType: "RETURN", sourceId: ret.id, userId: user.id });
  await audit(c, { user, action: "return.customer", entityType: "return", entityId: ret.id,
    summary: `${ret.return_no} on ${inv.invoice_no}`, data: { invoiceId: inv.id, lines: input.lines, reason: input.reason } });
  return { ...ret, customer_id: inv.customer_id as string, invoice_id: inv.id as string };
}

/** Removes stock for good: from a trip's truck, or out of the quarantine location when no trip is given. */
export async function createWriteOff(c: PoolClient, user: User, input: WriteOffInput) {
  if (!input.lines.length) throw new AppError(400, "Add at least one product");
  let fromId: string;
  let label: string;
  if (input.tripId) {
    const trip = await lockTripOnRoad(c, input.tripId);
    fromId = trip.vehicle_id;
    label = trip.trip_no;
  } else {
    fromId = await quarantineId(c);
    label = "quarantine";
  }

  const products = await productsById(c, input.lines.map((l) => l.productId));
  const wanted = new Map<string, number>();
  const prepared = input.lines.map((l) => {
    const p = products.get(l.productId);
    if (!p) throw new AppError(404, "A product no longer exists");
    const per = pcsPerUnit(p, l.unit);
    wanted.set(l.productId, (wanted.get(l.productId) ?? 0) + l.qty * per);
    return { ...l, per };
  });
  if (input.tripId) {
    const onTruck = await truckBalance(c, input.tripId);
    for (const [productId, pcs] of wanted) {
      const left = onTruck.get(productId) ?? 0;
      if (pcs > left) throw new AppError(409, `${products.get(productId).sku}: only ${left} PCS of this trip's load are still on the truck`);
    }
  }

  const ret = await insertReturn(c, { kind: "WRITE_OFF", tripId: input.tripId, reason: input.reason, notes: input.notes, userId: user.id });
  for (const l of prepared) {
    const out = await postMovement(c, {
      productId: l.productId, locationId: fromId, type: "WRITE_OFF", direction: "OUT", unit: l.unit, qty: l.qty,
      referenceType: "RETURN", referenceNo: ret.return_no, userId: user.id, reason: `Written off from ${label}: ${input.reason}`,
    });
    await insertLine(c, { returnId: ret.id, productId: l.productId, disposition: "WRITTEN_OFF", unit: l.unit, qty: l.qty,
      per: l.per, fromId, outMovementId: out.id });
  }
  await postStockGL(c, { kind: "WRITE_OFF", lines: prepared.map((l) => ({ productId: l.productId, qtyPcs: l.qty * l.per })), description: `Stock written off from ${label} (${ret.return_no}): ${input.reason}`,
    reference: ret.return_no, sourceType: "RETURN", sourceId: ret.id, userId: user.id });
  await audit(c, { user, action: "return.write_off", entityType: "return", entityId: ret.id,
    summary: `${ret.return_no} written off from ${label}`, data: { tripId: input.tripId, lines: input.lines, reason: input.reason } });
  return ret;
}
