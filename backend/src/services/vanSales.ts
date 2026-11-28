import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { round2 } from "../lib/money";
import { Packaging, Unit, pcsPerUnit } from "../lib/units";
import { audit } from "./audit";
import { recordPayment } from "./collections";
import { postInvoiceGL } from "./ledger";
import { postMovement, transferStock } from "./inventory";

type Actor = { id: string; name: string };
type Db = Pick<PoolClient, "query">;

export interface LoadInput { salesmanId: string; warehouseId: string; loadDate: string; notes: string | null; lines: { productId: string; unit: Unit; qty: number }[] }

/** Manual picklist for a route van: moves the chosen stock from the warehouse into the salesman's van. */
export async function createVanLoad(c: PoolClient, user: Actor, i: LoadInput) {
  if (!i.lines.length) throw new AppError(400, "Add at least one product to load");
  if (new Set(i.lines.map((l) => l.productId)).size !== i.lines.length) throw new AppError(400, "Each product can only appear once on a picklist");
  const { rows: [s] } = await c.query("select id, name, kind, is_active, vehicle_id from salesmen where id = $1", [i.salesmanId]);
  if (!s) throw new AppError(404, "Salesman not found");
  if (s.kind !== "ROUTE_VAN") throw new AppError(409, `${s.name} is a booking salesman. Only route van salesmen are loaded this way.`);
  if (!s.is_active) throw new AppError(409, `${s.name} is inactive`);
  if (!s.vehicle_id) throw new AppError(409, `${s.name} has no van. Set it in Setup → Salesmen.`);
  const { rows: [w] } = await c.query("select id from locations where id = $1 and type = 'WAREHOUSE' and is_active", [i.warehouseId]);
  if (!w) throw new AppError(400, "Choose an active warehouse to load from");
  const { rows: [open] } = await c.query("select load_no from van_loads where salesman_id = $1 and status = 'LOADED' limit 1", [i.salesmanId]);
  if (open) throw new AppError(409, `${s.name} still has ${open.load_no} on the van. Remit or cancel it before loading again.`);

  const { rows: [load] } = await c.query(
    "insert into van_loads (salesman_id, warehouse_id, vehicle_id, load_date, notes, created_by) values ($1,$2,$3,$4,$5,$6) returning id, load_no",
    [i.salesmanId, i.warehouseId, s.vehicle_id, i.loadDate, i.notes, user.id]);
  for (const l of i.lines) {
    const { rows: [p] } = await c.query<Packaging & { sku: string }>("select sku, pcs_per_pack, packs_per_box from products where id = $1", [l.productId]);
    if (!p) throw new AppError(404, "Product not found");
    await transferStock(c, { productId: l.productId, fromLocationId: i.warehouseId, toLocationId: s.vehicle_id, unit: l.unit, qty: l.qty, userId: user.id, referenceNo: load.load_no, reason: `Van load ${load.load_no} for ${s.name}` });
    await c.query("insert into van_load_lines (load_id, product_id, unit, qty, qty_pcs) values ($1,$2,$3,$4,$5)", [load.id, l.productId, l.unit, l.qty, l.qty * pcsPerUnit(p, l.unit)]);
  }
  await audit(c, { user, action: "van.load", entityType: "van_load", entityId: load.id, summary: `${load.load_no}: loaded ${i.lines.length} product(s) onto ${s.name}'s van` });
  return load as { id: string; load_no: string };
}

/** Takes an unremitted load back off the van. */
export async function cancelVanLoad(c: PoolClient, user: Actor, loadId: string) {
  const { rows: [l] } = await c.query("select id, load_no, status, warehouse_id, vehicle_id from van_loads where id = $1 for update", [loadId]);
  if (!l) throw new AppError(404, "Van load not found");
  if (l.status !== "LOADED") throw new AppError(409, `${l.load_no} is already ${String(l.status).toLowerCase()}`);
  const { rows: lines } = await c.query("select product_id, qty_pcs from van_load_lines where load_id = $1", [loadId]);
  for (const x of lines) {
    await transferStock(c, { productId: x.product_id, fromLocationId: l.vehicle_id, toLocationId: l.warehouse_id, unit: "PCS", qty: x.qty_pcs, userId: user.id, referenceNo: l.load_no, reason: `Cancelled ${l.load_no}` });
  }
  await c.query("update van_loads set status = 'CANCELLED' where id = $1", [loadId]);
  await audit(c, { user, action: "van.cancel", entityType: "van_load", entityId: loadId, summary: `${l.load_no} cancelled; stock returned to the warehouse` });
}

export interface RemitInput {
  remittedDate: string | null;
  cashReceived: number;
  notes: string | null;
  sales: { customerId: string; paymentType: "CASH" | "CREDIT"; /** Number from the salesman's own invoice booklet. Left empty, the system numbers it. */ invoiceNo?: string | null; lines: { productId: string; unit: Unit; qty: number; unitPrice?: number | null }[] }[];
}

/**
 * Closes a van load. Every sale becomes an invoice (cash sales are also collected), the sold stock leaves the van,
 * and whatever is left on the van goes back to the warehouse. The cash handed in is compared with the cash sales.
 */
export async function remitVanLoad(c: PoolClient, user: Actor, loadId: string, i: RemitInput) {
  const { rows: [l] } = await c.query("select id, load_no, status, salesman_id, warehouse_id, vehicle_id from van_loads where id = $1 for update", [loadId]);
  if (!l) throw new AppError(404, "Van load not found");
  if (l.status !== "LOADED") throw new AppError(409, `${l.load_no} is already ${String(l.status).toLowerCase()}`);
  const { rows: loaded } = await c.query("select product_id, qty_pcs from van_load_lines where load_id = $1", [loadId]);
  const onVan = new Map<string, number>(loaded.map((x: any) => [x.product_id as string, x.qty_pcs as number]));

  const { rows: [{ d }] } = await c.query("select coalesce($1::date, (now() at time zone 'Asia/Manila')::date)::text as d", [i.remittedDate]);
  const { rows: [rm] } = await c.query("insert into van_remittances (load_id, remitted_date, cash_received, notes, created_by) values ($1,$2,$3,$4,$5) returning id, remit_no",
    [loadId, d, i.cashReceived.toFixed(2), i.notes, user.id]);

  const sold = new Map<string, number>();
  let expectedC = 0, soldPcs = 0;
  const invoices: { id: string; invoice_no: string; total: number; customer: string }[] = [];

  for (const sale of i.sales) {
    if (!sale.lines.length) throw new AppError(400, "A sale needs at least one product");
    const { rows: [cu] } = await c.query(
      "select c.id, c.name, c.payment_terms, c.is_active, c.price_level_id from customers c where c.id = $1", [sale.customerId]);
    if (!cu) throw new AppError(404, "Customer not found");
    if (!cu.is_active) throw new AppError(409, `${cu.name} is inactive`);
    const prepared: { productId: string; unit: Unit; qty: number; pcs: number; unitPrice: number; amount: number }[] = [];
    for (const ln of sale.lines) {
      const { rows: [p] } = await c.query<Packaging & { sku: string; name: string }>("select sku, name, pcs_per_pack, packs_per_box from products where id = $1", [ln.productId]);
      if (!p) throw new AppError(404, "Product not found");
      const per = pcsPerUnit(p, ln.unit), boxPcs = pcsPerUnit(p, "BOX");
      let unitPrice = ln.unitPrice ?? null;
      if (unitPrice === null) {
        const { rows: [pp] } = await c.query("select box_price::float8 as box_price from product_prices where product_id = $1 and price_level_id = $2", [ln.productId, cu.price_level_id]);
        if (!pp) throw new AppError(409, `${p.sku} has no price for ${cu.name}'s price level. Set it under Prices.`);
        unitPrice = round2((pp.box_price * per) / boxPcs);
      }
      const pcs = ln.qty * per;
      sold.set(ln.productId, (sold.get(ln.productId) ?? 0) + pcs);
      if ((sold.get(ln.productId) ?? 0) > (onVan.get(ln.productId) ?? 0)) {
        throw new AppError(409, `${p.sku} ${p.name}: sold ${sold.get(ln.productId)} pcs but only ${onVan.get(ln.productId) ?? 0} pcs were loaded`);
      }
      prepared.push({ productId: ln.productId, unit: ln.unit, qty: ln.qty, pcs, unitPrice, amount: round2(unitPrice * ln.qty) });
    }
    const total = round2(prepared.reduce((s, p) => s + p.amount, 0));
    if (!(total > 0)) throw new AppError(400, `The sale to ${cu.name} has no amount. Check the quantities and prices.`);
    const days = sale.paymentType === "CREDIT" ? /(\d+)\s*day/i.exec(cu.payment_terms ?? "")?.[1] : undefined;
    if (sale.invoiceNo) {
      const { rows: [dup] } = await c.query("select 1 from invoices where lower(invoice_no) = lower($1)", [sale.invoiceNo]);
      if (dup) throw new AppError(409, `Invoice number ${sale.invoiceNo} is already used`);
    }
    const { rows: [inv] } = await c.query(
      `insert into invoices (invoice_no, customer_id, total, due_date, created_by, van_remittance_id, van_warehouse_id, issued_at)
       values (coalesce($8::text, 'INV-' || lpad(nextval('invoice_number_seq')::text, 4, '0')), $1,$2, case when $3::int is null then null else $6::date + $3::int end, $4,$5,$7, $6::date + time '12:00') returning id, invoice_no`,
      [sale.customerId, total, days ? Number(days) : null, user.id, rm.id, d, l.warehouse_id, sale.invoiceNo || null]);
    for (const p of prepared) {
      await c.query("insert into invoice_lines (invoice_id, product_id, unit, qty, qty_pcs, unit_price, amount) values ($1,$2,$3,$4,$5,$6,$7)",
        [inv.id, p.productId, p.unit, p.qty, p.pcs, p.unitPrice, p.amount]);
      await postMovement(c, { productId: p.productId, locationId: l.vehicle_id, type: "DELIVERY", direction: "OUT", unit: p.unit, qty: p.qty,
        referenceType: "VAN_SALE", referenceNo: inv.invoice_no, reason: `Van sale ${inv.invoice_no} (${rm.remit_no})`, userId: user.id });
      soldPcs += p.pcs;
    }
    await postInvoiceGL(c, inv.id, user.id);
    if (sale.paymentType === "CASH") {
      await recordPayment(c, user.id, { customerId: sale.customerId, method: "CASH", amount: total, referenceNo: null, receivedDate: d, tripId: null,
        notes: `Van sale ${rm.remit_no}`, allocations: [{ invoiceId: inv.id, amount: total }] });
      expectedC += Math.round(total * 100);
    }
    invoices.push({ id: inv.id, invoice_no: inv.invoice_no, total, customer: cu.name });
  }

  // Whatever was not sold goes back to the warehouse.
  let returnedPcs = 0;
  for (const [productId, pcs] of onVan) {
    const left = pcs - (sold.get(productId) ?? 0);
    if (left <= 0) continue;
    await transferStock(c, { productId, fromLocationId: l.vehicle_id, toLocationId: l.warehouse_id, unit: "PCS", qty: left, userId: user.id, referenceNo: rm.remit_no, reason: `Unsold on ${l.load_no}` });
    returnedPcs += left;
  }
  const expected = expectedC / 100, variance = round2(i.cashReceived - expected);
  await c.query("update van_remittances set expected_cash = $2, variance = $3, sold_pcs = $4, returned_pcs = $5 where id = $1", [rm.id, expected.toFixed(2), variance.toFixed(2), soldPcs, returnedPcs]);
  await c.query("update van_loads set status = 'REMITTED' where id = $1", [loadId]);
  await audit(c, { user, action: "van.remit", entityType: "van_remittance", entityId: rm.id,
    summary: `${rm.remit_no} for ${l.load_no}: ${invoices.length} invoice(s), cash ₱${i.cashReceived.toFixed(2)} vs ₱${expected.toFixed(2)} expected` });
  return { id: rm.id as string, remit_no: rm.remit_no as string, invoices, expectedCash: expected, cashReceived: i.cashReceived, variance, soldPcs, returnedPcs };
}

/** Van stock right now, for the picklist screen. */
export async function warehouseStock(c: Db, warehouseId: string) {
  const { rows } = await c.query(
    `select p.id as product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, coalesce(b.qty_pcs, 0)::int as on_hand_pcs
       from products p left join stock_balances b on b.product_id = p.id and b.location_id = $1 where p.is_active order by p.name`, [warehouseId]);
  return rows;
}
