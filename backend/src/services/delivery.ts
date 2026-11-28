import { postInvoiceGL } from "./ledger";
import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { Unit, pcsPerUnit } from "../lib/units";
import { audit } from "./audit";
import { postMovement } from "./inventory";

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface DeliveryInput {
  receivedBy: string | null;
  podRef: string | null;
  notes: string | null;
  lines: { lineId: string; unit: Unit; qty: number; reason: string | null }[];
}

/**
 * Records what the customer actually accepted for one booking on a dispatched trip.
 * Must run inside a transaction. Deducts delivered PCS from the truck and, unless nothing
 * was accepted, issues an invoice for the delivered quantity at the booked price.
 */
export async function confirmDelivery(c: PoolClient, tripId: string, soId: string, userId: string, input: DeliveryInput, userName: string | null = null) {
  const { rows: [trip] } = await c.query("select id, trip_no, status, vehicle_id from trips where id = $1 for update", [tripId]);
  if (!trip) throw new AppError(404, "Trip not found");
  if (trip.status !== "DISPATCHED") throw new AppError(409, "Deliveries can only be recorded while the trip is on the road");
  if (!trip.vehicle_id) throw new AppError(409, "This trip has no vehicle");

  const { rows: [ord] } = await c.query(
    `select o.id, o.so_no, o.customer_id, cu.payment_terms
       from trip_orders x join sales_orders o on o.id = x.so_id join customers cu on cu.id = o.customer_id
      where x.trip_id = $1 and x.so_id = $2 and x.is_active`, [tripId, soId]);
  if (!ord) throw new AppError(404, "That booking is not on this trip");
  const { rows: [dup] } = await c.query("select delivery_no from trip_deliveries where so_id = $1", [soId]);
  if (dup) throw new AppError(409, `This booking was already confirmed on ${dup.delivery_no}`);

  const { rows: soLines } = await c.query(
    `select l.id, l.product_id, l.qty_pcs, l.pcs_per_unit, l.unit_price::float8 as unit_price,
            p.sku, p.name, p.pcs_per_pack, p.packs_per_box
       from sales_order_lines l join products p on p.id = l.product_id where l.so_id = $1`, [soId]);
  const byId = new Map<string, any>(soLines.map((l) => [l.id as string, l] as [string, any]));
  const seen = new Set(input.lines.map((l) => l.lineId));
  if (seen.size !== input.lines.length || input.lines.length !== soLines.length || !soLines.every((l) => seen.has(l.id))) {
    throw new AppError(400, "Enter a delivered quantity for every product on the booking (0 if nothing was accepted)");
  }

  const prepared = input.lines.map((l) => {
    const sl = byId.get(l.lineId)!;
    const per = pcsPerUnit(sl, l.unit);
    const pcs = l.qty * per;
    if (pcs > sl.qty_pcs) throw new AppError(409, `${sl.sku}: more than was ordered (${sl.qty_pcs} PCS)`);
    if (pcs < sl.qty_pcs && (!l.reason || l.reason.trim().length < 3)) {
      throw new AppError(400, `${sl.sku}: give a reason for the ${sl.qty_pcs - pcs} PCS not delivered`);
    }
    const unitPrice = round2((sl.unit_price * per) / sl.pcs_per_unit);
    const amount = round2((pcs * sl.unit_price) / sl.pcs_per_unit);
    return { sl, unit: l.unit, qty: l.qty, per, pcs, reason: pcs < sl.qty_pcs ? l.reason!.trim() : null, unitPrice, amount };
  });

  const delivered = prepared.reduce((s, p) => s + p.pcs, 0);
  const ordered = prepared.reduce((s, p) => s + p.sl.qty_pcs, 0);
  const status = delivered === 0 ? "UNDELIVERED" : delivered === ordered ? "COMPLETE" : "PARTIAL";
  if (status !== "UNDELIVERED" && !input.receivedBy) throw new AppError(400, "Enter who received the goods");

  // Delivered goods must come from what was loaded for THIS trip and not yet handed over at earlier stops.
  const { rows: loaded } = await c.query(
    `select ll.product_id, sum(ll.qty_pcs)::int as pcs from trip_loads tl join trip_load_lines ll on ll.load_id = tl.id
      where tl.trip_id = $1 group by ll.product_id`, [tripId]);
  const { rows: gone } = await c.query(
    `select dl.product_id, sum(dl.delivered_pcs)::int as pcs from trip_deliveries d join trip_delivery_lines dl on dl.delivery_id = d.id
      where d.trip_id = $1 group by dl.product_id`, [tripId]);
  for (const p of prepared) {
    if (p.pcs === 0) continue;
    const left = (loaded.find((r) => r.product_id === p.sl.product_id)?.pcs ?? 0) - (gone.find((r) => r.product_id === p.sl.product_id)?.pcs ?? 0);
    if (p.pcs > left) throw new AppError(409, `${p.sl.sku}: only ${left} PCS loaded for this trip are still on the truck`);
  }

  const { rows: [d] } = await c.query(
    `insert into trip_deliveries (trip_id, so_id, status, received_by_name, pod_ref, notes, confirmed_by)
     values ($1,$2,$3,$4,$5,$6,$7) returning id, delivery_no`,
    [tripId, soId, status, input.receivedBy, input.podRef, input.notes, userId]);

  for (const p of prepared) {
    await c.query(
      `insert into trip_delivery_lines (delivery_id, so_line_id, product_id, ordered_pcs, entered_unit, entered_qty, pcs_per_unit, delivered_pcs, reason, amount)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [d.id, p.sl.id, p.sl.product_id, p.sl.qty_pcs, p.unit, p.qty, p.per, p.pcs, p.reason, p.amount]);
    if (p.pcs > 0) {
      await postMovement(c, {
        productId: p.sl.product_id, locationId: trip.vehicle_id, type: "DELIVERY", direction: "OUT",
        unit: p.unit, qty: p.qty, referenceType: "DELIVERY", referenceNo: d.delivery_no,
        reason: `Delivered ${ord.so_no} on ${trip.trip_no}`, userId,
      });
    }
  }

  let invoice: { id: string; invoice_no: string } | null = null;
  if (status !== "UNDELIVERED") {
    const total = round2(prepared.reduce((s, p) => s + p.amount, 0));
    const days = /(\d+)\s*day/i.exec(ord.payment_terms ?? "")?.[1];
    const { rows: [inv] } = await c.query(
      `insert into invoices (delivery_id, so_id, customer_id, trip_id, total, due_date, created_by)
       values ($1,$2,$3,$4,$5, case when $6::int is null then null else current_date + $6::int end, $7)
       returning id, invoice_no`,
      [d.id, soId, ord.customer_id, tripId, total, days ? Number(days) : null, userId]);
    for (const p of prepared.filter((x) => x.pcs > 0)) {
      await c.query(
        `insert into invoice_lines (invoice_id, product_id, unit, qty, qty_pcs, unit_price, amount) values ($1,$2,$3,$4,$5,$6,$7)`,
        [inv.id, p.sl.product_id, p.unit, p.qty, p.pcs, p.unitPrice, p.amount]);
    }
    await postInvoiceGL(c, inv.id, userId);
    invoice = inv;
  }
  await audit(c, { user: { id: userId, name: userName ?? "" }, action: "delivery.confirm", entityType: "delivery", entityId: d.id,
    summary: `${d.delivery_no} ${status.toLowerCase()} for ${ord.so_no} on ${trip.trip_no}`,
    data: { tripId, soId, status, invoice: invoice?.invoice_no ?? null } });
  return { id: d.id as string, delivery_no: d.delivery_no as string, status, invoice };
}
