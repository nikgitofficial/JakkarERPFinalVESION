import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { centsToString, fmtPeso, toCents } from "../lib/money";
import { audit } from "./audit";

type Db = { query: (text: string, params?: any[]) => Promise<{ rows: any[] }> };
type User = { id: string; name: string };

/**
 * End-of-trip reconciliation.
 *   Stock: loaded - delivered - returned good - returned damaged - written off = unaccounted (variance).
 *   Cash:  cash collected on the trip against cash handed over to Finance.
 * A trip closes (becomes COMPLETED) only when every difference has a written explanation.
 */
export async function buildSheet(db: Db, tripId: string) {
  const { rows: [trip] } = await db.query(
    `select t.id, t.trip_no, t.trip_date, t.status, t.driver_name, t.salesman_name,
            ro.code as route_code, ro.name as route_name, v.name as vehicle_name
       from trips t join routes ro on ro.id = t.route_id left join locations v on v.id = t.vehicle_id
      where t.id = $1`, [tripId]);
  if (!trip) throw new AppError(404, "Trip not found");

  const { rows: lines } = await db.query(
    `with loaded as (
        select ll.product_id, sum(ll.qty_pcs)::int as pcs
          from trip_loads tl join trip_load_lines ll on ll.load_id = tl.id where tl.trip_id = $1 group by 1),
      deliv as (
        select dl.product_id, sum(dl.delivered_pcs)::int as pcs
          from trip_deliveries d join trip_delivery_lines dl on dl.delivery_id = d.id where d.trip_id = $1 group by 1),
      ret as (
        select rl.product_id,
               sum(case when r.kind = 'TRUCK_RETURN' and rl.disposition = 'GOOD' then rl.qty_pcs else 0 end)::int as good,
               sum(case when r.kind = 'TRUCK_RETURN' and rl.disposition in ('DAMAGED','EXPIRED') then rl.qty_pcs else 0 end)::int as damaged,
               sum(case when r.kind = 'WRITE_OFF' then rl.qty_pcs else 0 end)::int as written_off
          from returns r join return_lines rl on rl.return_id = r.id where r.trip_id = $1 group by 1)
     select p.id as product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box,
            coalesce(l.pcs, 0) as loaded_pcs, coalesce(d.pcs, 0) as delivered_pcs,
            coalesce(r.good, 0) as returned_good_pcs, coalesce(r.damaged, 0) as returned_damaged_pcs,
            coalesce(r.written_off, 0) as written_off_pcs,
            coalesce(l.pcs, 0) - coalesce(d.pcs, 0) - coalesce(r.good, 0) - coalesce(r.damaged, 0) - coalesce(r.written_off, 0) as variance_pcs,
            x.explanation
       from products p
       left join loaded l on l.product_id = p.id
       left join deliv d on d.product_id = p.id
       left join ret r on r.product_id = p.id
       left join trip_reconciliation_lines x on x.trip_id = $1 and x.product_id = p.id
      where l.product_id is not null or r.product_id is not null
      order by p.sku`, [tripId]);

  const { rows: pay } = await db.query(
    `select method, round(sum(amount) * 100)::float8 as cents, count(*)::int as n
       from payments where trip_id = $1 and status = 'POSTED' group by method`, [tripId]);
  const centsOf = (m: string) => pay.find((p) => p.method === m)?.cents ?? 0;

  const { rows: [head] } = await db.query(
    `select r.*, round(r.cash_remitted * 100)::float8 as remitted_c, cu.name as cash_recorded_by_name, cl.name as closed_by_name
       from trip_reconciliations r left join users cu on cu.id = r.cash_recorded_by left join users cl on cl.id = r.closed_by
      where r.trip_id = $1`, [tripId]);

  const { rows: [b] } = await db.query(
    `select (select count(*) from trip_orders x where x.trip_id = $1 and x.is_active)::int as bookings,
            (select count(*) from trip_deliveries d where d.trip_id = $1)::int as recorded`, [tripId]);

  const closed = head?.status === "CLOSED";
  // After closing, the frozen cash figure is the record; before, it follows the payments.
  const expectedC = closed && head.cash_expected != null ? Math.round(Number(head.cash_expected) * 100) : centsOf("CASH");
  const remittedC: number | null = head?.remitted_c ?? null;

  const cash = {
    expected: expectedC / 100,
    cheque: centsOf("CHEQUE") / 100,
    bank_transfer: centsOf("BANK_TRANSFER") / 100,
    remitted: remittedC == null ? null : remittedC / 100,
    difference: remittedC == null ? null : (remittedC - expectedC) / 100,
    explanation: head?.cash_explanation ?? null,
    recorded_by_name: head?.cash_recorded_by_name ?? null,
    recorded_at: head?.cash_recorded_at ?? null,
  };

  const blockers: string[] = [];
  if (trip.status === "DISPATCHED") {
    if (b.recorded < b.bookings) blockers.push(`${b.bookings - b.recorded} booking(s) have no delivery recorded yet`);
    for (const l of lines) {
      if (l.variance_pcs !== 0 && !(l.explanation && l.explanation.trim().length >= 3)) {
        blockers.push(`${l.sku}: ${l.variance_pcs} PCS unaccounted for. Return them, write them off, or explain`);
      }
    }
    if (remittedC == null && expectedC > 0) blockers.push(`Record the cash handed over (${fmtPeso(expectedC)} was collected)`);
    if (remittedC != null && remittedC !== expectedC && !(cash.explanation && cash.explanation.trim().length >= 3)) {
      blockers.push(`Cash is ${fmtPeso(Math.abs(remittedC - expectedC))} ${remittedC < expectedC ? "short" : "over"}. Explain the difference`);
    }
  }

  return {
    trip,
    status: closed ? "CLOSED" : "OPEN",
    notes: head?.notes ?? null,
    closed_at: head?.closed_at ?? null,
    closed_by_name: head?.closed_by_name ?? null,
    bookings: b.bookings as number,
    deliveries_recorded: b.recorded as number,
    lines,
    cash,
    blockers,
    can_close: trip.status === "DISPATCHED" && blockers.length === 0,
  };
}

export type Sheet = Awaited<ReturnType<typeof buildSheet>>;

async function lockOpenTrip(c: PoolClient, tripId: string) {
  const { rows: [t] } = await c.query("select id, trip_no, status from trips where id = $1 for update", [tripId]);
  if (!t) throw new AppError(404, "Trip not found");
  if (t.status === "COMPLETED") throw new AppError(409, `${t.trip_no} is already reconciled and closed`);
  if (t.status !== "DISPATCHED") throw new AppError(409, "Only a trip that has been dispatched can be reconciled");
  return t as { id: string; trip_no: string; status: string };
}

/** Saves the typed explanation for each product with a difference, and the overall notes. */
export async function saveExplanations(c: PoolClient, user: User, tripId: string,
  input: { notes: string | null; lines: { productId: string; explanation: string | null }[] }) {
  const trip = await lockOpenTrip(c, tripId);
  const sheet = await buildSheet(c, tripId);
  const known = new Set(sheet.lines.map((l: any) => l.product_id));
  for (const l of input.lines) {
    if (!known.has(l.productId)) throw new AppError(400, "A product isn't part of this trip's load");
  }
  await c.query(
    `insert into trip_reconciliations (trip_id, notes) values ($1,$2)
     on conflict (trip_id) do update set notes = excluded.notes, updated_at = now()`, [tripId, input.notes]);
  for (const l of input.lines) {
    await c.query(
      `insert into trip_reconciliation_lines (trip_id, product_id, explanation, updated_by) values ($1,$2,$3,$4)
       on conflict (trip_id, product_id) do update set explanation = excluded.explanation, updated_by = excluded.updated_by, updated_at = now()`,
      [tripId, l.productId, l.explanation, user.id]);
  }
  await audit(c, { user, action: "trip.reconcile_notes", entityType: "trip", entityId: tripId,
    summary: `Explanations saved for ${trip.trip_no}`, data: { lines: input.lines.length } });
}

/** Records the cash the collector handed over, with an explanation when it differs from what was collected. */
export async function recordCashRemittance(c: PoolClient, user: User, tripId: string,
  input: { remitted: number; explanation: string | null }) {
  const trip = await lockOpenTrip(c, tripId);
  const sheet = await buildSheet(c, tripId);
  const expectedC = Math.round(sheet.cash.expected * 100);
  const remittedC = toCents(input.remitted);
  if (remittedC !== expectedC && !(input.explanation && input.explanation.trim().length >= 3)) {
    throw new AppError(400, `Cash is ${fmtPeso(Math.abs(remittedC - expectedC))} ${remittedC < expectedC ? "short" : "over"}. Explain the difference`);
  }
  await c.query(
    `insert into trip_reconciliations (trip_id, cash_remitted, cash_explanation, cash_recorded_by, cash_recorded_at)
     values ($1,$2,$3,$4, now())
     on conflict (trip_id) do update set cash_remitted = excluded.cash_remitted, cash_explanation = excluded.cash_explanation,
       cash_recorded_by = excluded.cash_recorded_by, cash_recorded_at = now(), updated_at = now()`,
    [tripId, centsToString(remittedC), remittedC === expectedC ? null : input.explanation, user.id]);
  await audit(c, { user, action: "trip.cash_remittance", entityType: "trip", entityId: tripId,
    summary: `${trip.trip_no}: ${fmtPeso(remittedC)} remitted against ${fmtPeso(expectedC)} collected`,
    data: { expected: centsToString(expectedC), remitted: centsToString(remittedC), explanation: input.explanation } });
}

/** Freezes the figures, marks the reconciliation CLOSED and completes the trip. */
export async function closeTrip(c: PoolClient, user: User, tripId: string) {
  const trip = await lockOpenTrip(c, tripId);
  const sheet = await buildSheet(c, tripId);
  if (sheet.blockers.length) {
    throw new AppError(409, `${trip.trip_no} can't be closed yet`, { blockers: sheet.blockers });
  }
  for (const l of sheet.lines) {
    await c.query(
      `insert into trip_reconciliation_lines (trip_id, product_id, explanation, loaded_pcs, delivered_pcs, returned_good_pcs,
                                              returned_damaged_pcs, written_off_pcs, variance_pcs, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (trip_id, product_id) do update set loaded_pcs = excluded.loaded_pcs, delivered_pcs = excluded.delivered_pcs,
         returned_good_pcs = excluded.returned_good_pcs, returned_damaged_pcs = excluded.returned_damaged_pcs,
         written_off_pcs = excluded.written_off_pcs, variance_pcs = excluded.variance_pcs,
         updated_by = excluded.updated_by, updated_at = now()`,
      [tripId, l.product_id, l.explanation, l.loaded_pcs, l.delivered_pcs, l.returned_good_pcs, l.returned_damaged_pcs,
       l.written_off_pcs, l.variance_pcs, user.id]);
  }
  await c.query(
    `insert into trip_reconciliations (trip_id, status, cash_expected, closed_by, closed_at)
     values ($1,'CLOSED',$2,$3, now())
     on conflict (trip_id) do update set status = 'CLOSED', cash_expected = excluded.cash_expected,
       closed_by = excluded.closed_by, closed_at = now(), updated_at = now()`,
    [tripId, centsToString(Math.round(sheet.cash.expected * 100)), user.id]);
  await c.query("update trips set status = 'COMPLETED', updated_at = now() where id = $1", [tripId]);
  await audit(c, { user, action: "trip.close", entityType: "trip", entityId: tripId,
    summary: `${trip.trip_no} reconciled and closed`,
    data: { variances: sheet.lines.filter((l: any) => l.variance_pcs !== 0).map((l: any) => ({ sku: l.sku, pcs: l.variance_pcs, why: l.explanation })),
            cash: sheet.cash } });
  return { id: tripId, trip_no: trip.trip_no };
}

/** Trips waiting for reconciliation (dispatched) and recently closed ones. */
export async function listTrips(db: Db, status: "OPEN" | "CLOSED") {
  const { rows } = await db.query(
    `select t.id, t.trip_no, t.trip_date, t.status, ro.name as route_name, v.name as vehicle_name, t.driver_name,
            (select count(*) from trip_orders x where x.trip_id = t.id and x.is_active)::int as bookings,
            (select count(*) from trip_deliveries d where d.trip_id = t.id)::int as delivered,
            r.closed_at
       from trips t join routes ro on ro.id = t.route_id left join locations v on v.id = t.vehicle_id
       left join trip_reconciliations r on r.trip_id = t.id
      where t.status = $1
      order by ${status === "OPEN" ? "t.trip_date, t.trip_no" : "r.closed_at desc nulls last, t.trip_no desc"}
      limit 100`, [status === "OPEN" ? "DISPATCHED" : "COMPLETED"]);
  return rows;
}
