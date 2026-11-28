import { Router } from "express";
import { PoolClient } from "pg";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { pcsPerUnit } from "../lib/units";
import { requireAuth, requireRole } from "../middleware/auth";
import { postMovement } from "../services/inventory";
import { audit } from "../services/audit";
import { postPurchaseBill, postPurchaseReceiptGL } from "../services/ledger";
import { createPurchaseReturn } from "../services/purchaseReturn";

export const purchasingRouter = Router();
purchasingRouter.use(requireAuth, requireRole("procurement", "warehouse", "finance", "management"));

const uuid = z.string().uuid();
const unit = z.enum(["BOX", "PACK", "PCS"]);
const procure = requireRole("procurement");
const receiving = requireRole("warehouse");

// ---- Purchase requirement: what is running low ---------------------------------

// Rule: a product needs reordering when on-hand plus already-ordered stock is at or below its reorder level.
// Suggested quantity restocks to twice the reorder level, rounded up to whole boxes.
purchasingRouter.get("/requirements", wrap(async (_req, res) => {
  const items = await query(
    `with oh as (select product_id, sum(qty_pcs)::int as qty from stock_balances group by product_id),
          oo as (select l.product_id, sum(l.qty_pcs - l.received_pcs)::int as qty
                   from purchase_order_lines l join purchase_orders o on o.id = l.po_id
                  where o.status in ('ORDERED','PARTIAL') group by l.product_id),
          lp as (select distinct on (l.product_id) l.product_id, o.supplier_id, s.name as supplier_name, l.unit, l.unit_price::float8 as unit_price
                   from purchase_order_lines l join purchase_orders o on o.id = l.po_id join suppliers s on s.id = o.supplier_id
                  where o.status not in ('DRAFT','SENT','CANCELLED') order by l.product_id, o.created_at desc)
     select p.id as product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, p.reorder_level_pcs,
            coalesce(oh.qty,0) as on_hand_pcs, coalesce(oo.qty,0) as on_order_pcs,
            ceil(greatest(p.reorder_level_pcs * 2 - coalesce(oh.qty,0) - coalesce(oo.qty,0), 0)::numeric
                 / (p.pcs_per_pack * p.packs_per_box))::int as suggested_box,
            p.cost_price::float8 as cost_price, lp.supplier_id, lp.supplier_name, lp.unit_price as last_box_price, lp.unit as last_unit
       from products p
       left join oh on oh.product_id = p.id left join oo on oo.product_id = p.id left join lp on lp.product_id = p.id
      where p.is_active and p.reorder_level_pcs > 0 and coalesce(oh.qty,0) + coalesce(oo.qty,0) <= p.reorder_level_pcs
      order by coalesce(oh.qty,0)::float / p.reorder_level_pcs, p.name`);
  res.json({ items });
}));

// ---- Purchase orders --------------------------------------------------------

const lineSchema = z.object({
  productId: uuid, unit, qty: z.coerce.number().int("Whole numbers only").min(1, "Enter at least 1").max(1_000_000),
  unitPrice: z.coerce.number().min(0, "Price can't be negative").max(100_000_000),
});
const poSchema = z.object({
  supplierId: uuid, locationId: uuid,
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("")).transform((v) => v || null),
  vendorRef: z.string().trim().max(60).nullish().transform((v) => v || null),
  orderDeadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("")).transform((v) => v || null),
  notes: z.string().trim().max(500).nullish().transform((v) => v || null),
  lines: z.array(lineSchema).min(1, "Add at least one product").max(200),
  placeOrder: z.boolean().default(false),
}).refine((b) => new Set(b.lines.map((l) => l.productId)).size === b.lines.length, { message: "Each product can appear only once", path: ["lines"] });

async function insertLines(c: PoolClient, poId: string, lines: z.infer<typeof lineSchema>[]) {
  const ids = lines.map((l) => l.productId);
  const { rows: products } = await c.query("select id, sku, pcs_per_pack, packs_per_box, is_active from products where id = any($1::uuid[])", [ids]);
  for (const l of lines) {
    const p = products.find((x) => x.id === l.productId);
    if (!p) throw new AppError(404, "A product on this order no longer exists");
    if (!p.is_active) throw new AppError(409, `${p.sku} is inactive and can't be ordered`);
    const factor = pcsPerUnit(p, l.unit);
    await c.query(
      `insert into purchase_order_lines (po_id, product_id, unit, qty, pcs_per_unit, qty_pcs, unit_price) values ($1,$2,$3,$4,$5,$6,$7)`,
      [poId, l.productId, l.unit, l.qty, factor, l.qty * factor, l.unitPrice]);
  }
}

async function checkRefs(c: PoolClient, supplierId: string, locationId: string) {
  const { rows: [s] } = await c.query("select is_active from suppliers where id=$1", [supplierId]);
  if (!s) throw new AppError(404, "Supplier not found");
  if (!s.is_active) throw new AppError(409, "That supplier is inactive");
  const { rows: [l] } = await c.query("select is_active, type from locations where id=$1", [locationId]);
  if (!l || !l.is_active) throw new AppError(404, "Receiving location not found");
  if (l.type !== "WAREHOUSE") throw new AppError(400, "Goods from suppliers are received into a warehouse");
}

const BILLING_SQL = `case
    when o.status in ('DRAFT','SENT','CANCELLED') then null
    when exists (select 1 from purchase_receipts r join purchase_receipt_lines rl on rl.receipt_id = r.id
                  where r.po_id = o.id and r.bill_id is null and rl.qty_pcs > rl.returned_pcs) then 'TO_BILL'
    when exists (select 1 from purchase_receipts r where r.po_id = o.id) then 'BILLED'
    else 'NOTHING' end`;

// RFQ dashboard: what needs sending, what is waiting for the vendor, what is late.
purchasingRouter.get("/rfq-stats", wrap(async (_req, res) => {
  const [s] = await query(
    `with o as (select o.status, o.order_deadline, o.sent_at, o.ordered_at, o.created_at,
                       coalesce((select sum(qty * unit_price) from purchase_order_lines where po_id = o.id), 0)::float8 as total
                  from purchase_orders o)
     select count(*) filter (where status = 'DRAFT')::int as to_send,
            count(*) filter (where status = 'SENT')::int as waiting,
            count(*) filter (where status in ('DRAFT','SENT') and order_deadline < (now() at time zone 'Asia/Manila')::date)::int as late,
            coalesce(sum(total) filter (where ordered_at >= now() - interval '7 days' and status in ('ORDERED','PARTIAL','RECEIVED','CLOSED')),0)::float8 as purchased_7d,
            count(*) filter (where sent_at >= now() - interval '7 days')::int as sent_7d,
            coalesce(avg(total) filter (where status in ('ORDERED','PARTIAL','RECEIVED','CLOSED')),0)::float8 as avg_order_value,
            coalesce(avg(extract(epoch from (ordered_at - created_at)) / 86400) filter (where ordered_at is not null),0)::float8 as lead_days
       from o`);
  res.json(s);
}));

purchasingRouter.get("/orders", wrap(async (req, res) => {
  const q = z.object({
    status: z.enum(["DRAFT", "SENT", "ORDERED", "PARTIAL", "RECEIVED", "CLOSED", "CANCELLED"]).optional(),
    view: z.enum(["rfq", "po"]).optional(),                       // rfq = not confirmed yet, po = confirmed orders and after
    search: z.string().trim().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).default(0),
  }).parse(req.query);
  const params = [q.status ?? null, q.search ? `%${q.search}%` : null, q.view ?? null];
  const where = `($1::text is null or o.status = $1) and ($2::text is null or o.po_no ilike $2 or s.name ilike $2 or o.vendor_ref ilike $2)
    and ($3::text is null or ($3 = 'rfq' and o.status in ('DRAFT','SENT')) or ($3 = 'po' and o.status not in ('DRAFT','SENT')))`;
  const items = await query(
    `select o.id, o.po_no, o.status, o.expected_date, o.order_deadline::text as order_deadline, o.vendor_ref, o.created_at, o.ordered_at, o.sent_at,
            s.name as supplier_name, l.name as location_name, u.name as buyer_name, ${BILLING_SQL} as billing_status,
            count(pl.id)::int as line_count, coalesce(sum(pl.qty * pl.unit_price),0)::float8 as total,
            coalesce(sum(pl.qty_pcs),0)::int as ordered_pcs, coalesce(sum(pl.received_pcs),0)::int as received_pcs
       from purchase_orders o join suppliers s on s.id = o.supplier_id join locations l on l.id = o.location_id join users u on u.id = o.created_by
       left join purchase_order_lines pl on pl.po_id = o.id
      where ${where} group by o.id, s.name, l.name, u.name order by o.created_at desc limit $4 offset $5`, [...params, q.limit, q.offset]);
  const [{ total }] = await query(`select count(*)::int as total from purchase_orders o join suppliers s on s.id = o.supplier_id where ${where}`, params);
  res.json({ items, total });
}));

purchasingRouter.get("/orders/:id", wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const [order] = await query(
    `select o.*, o.order_deadline::text as order_deadline, ${BILLING_SQL} as billing_status,
            s.name as supplier_name, s.code as supplier_code, s.email as supplier_email, l.name as location_name, u.name as created_by_name
       from purchase_orders o join suppliers s on s.id = o.supplier_id join locations l on l.id = o.location_id
       join users u on u.id = o.created_by where o.id = $1`, [id]);
  if (!order) throw new AppError(404, "Purchase order not found");
  const lines = await query(
    `select pl.id, pl.product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, pl.unit, pl.qty, pl.pcs_per_unit, pl.qty_pcs,
            pl.unit_price::float8 as unit_price, (pl.qty * pl.unit_price)::float8 as line_total, pl.received_pcs, pl.returned_pcs
       from purchase_order_lines pl join products p on p.id = pl.product_id where pl.po_id = $1 order by p.name`, [id]);
  const receipts = await query(
    `select r.id, r.receipt_no, r.delivery_ref, r.notes, r.received_at, u.name as received_by_name, r.bill_id, bl.bill_no,
            coalesce(json_agg(json_build_object('sku', p.sku, 'name', p.name, 'unit', rl.unit, 'qty', rl.qty, 'qty_pcs', rl.qty_pcs)
                    order by p.name) filter (where rl.id is not null), '[]') as lines
       from purchase_receipts r join users u on u.id = r.received_by
       left join purchase_receipt_lines rl on rl.receipt_id = r.id left join products p on p.id = rl.product_id
      left join ap_bills bl on bl.id = r.bill_id
      where r.po_id = $1 group by r.id, u.name, bl.bill_no order by r.received_at desc`, [id]);
  const bills = await query(
    `select b.id, b.bill_no, b.bill_date::text as bill_date, b.gross::float8 as gross, b.paid::float8 as paid, b.status
       from ap_bills b where b.po_id = $1 order by b.created_at`, [id]);
  const returns = await query(
    `select r.id, r.return_no, r.reason, r.notes, r.created_at, r.credit_amount::float8 as credit_amount, u.name as created_by_name,
            coalesce(json_agg(json_build_object('sku', p.sku, 'name', p.name, 'unit', rl.unit, 'qty', rl.qty, 'qty_pcs', rl.qty_pcs) order by p.name), '[]') as lines
       from purchase_returns r join users u on u.id = r.created_by join purchase_return_lines rl on rl.return_id = r.id join products p on p.id = rl.product_id
      where r.po_id = $1 group by r.id, u.name order by r.created_at desc`, [id]);
  res.json({ order, lines, receipts, bills, returns });
}));

purchasingRouter.post("/orders", procure, wrap(async (req, res) => {
  const b = poSchema.parse(req.body);
  const id = await withTx(async (c) => {
    await checkRefs(c, b.supplierId, b.locationId);
    const { rows: [po] } = await c.query(
      `insert into purchase_orders (supplier_id, location_id, expected_date, vendor_ref, order_deadline, notes, status, ordered_at, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [b.supplierId, b.locationId, b.expectedDate, b.vendorRef, b.orderDeadline, b.notes, b.placeOrder ? "ORDERED" : "DRAFT", b.placeOrder ? new Date() : null, req.user!.id]);
    await insertLines(c, po.id, b.lines);
    return po.id as string;
  });
  res.status(201).json({ id });
}));

// RFQs only (draft or sent): once confirmed the supplier has the purchase order, so changes need a new order.
purchasingRouter.put("/orders/:id", procure, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = poSchema.parse(req.body);
  await withTx(async (c) => {
    const { rows: [po] } = await c.query("select status from purchase_orders where id=$1 for update", [id]);
    if (!po) throw new AppError(404, "Purchase order not found");
    if (po.status !== "DRAFT" && po.status !== "SENT") throw new AppError(409, "Only RFQs that are not confirmed can be edited");
    await checkRefs(c, b.supplierId, b.locationId);
    await c.query("delete from purchase_order_lines where po_id=$1", [id]);
    await insertLines(c, id, b.lines);
    await c.query(
      `update purchase_orders set supplier_id=$2, location_id=$3, expected_date=$4, notes=$5, status=$6,
         ordered_at=$7, vendor_ref=$8, order_deadline=$9, updated_at=now() where id=$1`,
      [id, b.supplierId, b.locationId, b.expectedDate, b.notes, b.placeOrder ? "ORDERED" : po.status, b.placeOrder ? new Date() : null, b.vendorRef, b.orderDeadline]);
  });
  res.json({ id });
}));

// Send or print the RFQ to the vendor. It stays an RFQ until it is confirmed.
purchasingRouter.post("/orders/:id/send", procure, wrap(async (req, res) => {
  const [po] = await query(
    `update purchase_orders set status='SENT', sent_at=now(), updated_at=now() where id=$1 and status in ('DRAFT','SENT') returning id`,
    [uuid.parse(req.params.id)]);
  if (!po) throw new AppError(409, "Only an RFQ that is not confirmed can be sent");
  res.json({ ok: true });
}));

// Confirm: the RFQ becomes a purchase order.
purchasingRouter.post("/orders/:id/order", procure, wrap(async (req, res) => {
  const [po] = await query(
    `update purchase_orders set status='ORDERED', ordered_at=now(), updated_at=now() where id=$1 and status in ('DRAFT','SENT') returning id`,
    [uuid.parse(req.params.id)]);
  if (!po) throw new AppError(409, "Only an RFQ can be confirmed");
  res.json({ ok: true });
}));

purchasingRouter.post("/orders/:id/cancel", procure, wrap(async (req, res) => {
  const [po] = await query(
    `update purchase_orders set status='CANCELLED', closed_at=now(), updated_at=now()
      where id=$1 and status in ('DRAFT','SENT','ORDERED') returning id`, [uuid.parse(req.params.id)]);
  if (!po) throw new AppError(409, "Only orders with nothing received can be cancelled. Close a partly delivered order instead.");
  res.json({ ok: true });
}));

// Create bill: bills everything received on this order that has not been billed yet.
purchasingRouter.post("/orders/:id/bill", requireRole("finance", "procurement"), wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({
    supplierRef: z.string().trim().max(60).nullish().transform((v) => v || null),
    billDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("")).transform((v) => v || null),
  }).parse(req.body ?? {});
  const bill = await withTx(async (c) => {
    const { rows: [po] } = await c.query("select id, po_no, status from purchase_orders where id=$1 for update", [id]);
    if (!po) throw new AppError(404, "Purchase order not found");
    if (["DRAFT", "SENT", "CANCELLED"].includes(po.status)) throw new AppError(409, "Confirm the order and receive goods before billing");
    const made = await postPurchaseBill(c, { poId: id, supplierRef: b.supplierRef, billDate: b.billDate, userId: req.user!.id });
    if (!made) throw new AppError(409, "Nothing to bill. Receive the goods first, or everything received is already billed.");
    await audit(c, { user: req.user!, action: "purchase.bill", entityType: "ap_bill", entityId: made.id, summary: `${made.bill_no} created from ${po.po_no}` });
    return made;
  });
  res.status(201).json(bill);
}));

// Supplier will not deliver the balance: keep what was received, stop expecting the rest.
purchasingRouter.post("/orders/:id/close", procure, wrap(async (req, res) => {
  const [po] = await query(
    `update purchase_orders set status='CLOSED', closed_at=now(), updated_at=now() where id=$1 and status='PARTIAL' returning id`,
    [uuid.parse(req.params.id)]);
  if (!po) throw new AppError(409, "Only partly received orders can be closed short");
  res.json({ ok: true });
}));

// ---- Receiving against a PO ---------------------------------------------------

purchasingRouter.post("/orders/:id/receive", receiving, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({
    deliveryRef: z.string().trim().max(60).nullish().transform((v) => v || null),
    notes: z.string().trim().max(300).nullish().transform((v) => v || null),
    lines: z.array(z.object({ lineId: uuid, unit, qty: z.coerce.number().int().min(0).max(1_000_000) })).min(1),
  }).parse(req.body);
  const counted = b.lines.filter((l) => l.qty > 0);
  if (!counted.length) throw new AppError(400, "Enter the counted quantity for at least one product");

  const out = await withTx(async (c) => {
    const { rows: [po] } = await c.query("select id, po_no, status, location_id from purchase_orders where id=$1 for update", [id]);
    if (!po) throw new AppError(404, "Purchase order not found");
    if (po.status !== "ORDERED" && po.status !== "PARTIAL") {
      throw new AppError(409, `This order can't receive goods (status: ${po.status.toLowerCase()})`);
    }
    const { rows: [rc] } = await c.query(
      "insert into purchase_receipts (po_id, delivery_ref, notes, received_by) values ($1,$2,$3,$4) returning id, receipt_no",
      [id, b.deliveryRef, b.notes, req.user!.id]);

    for (const l of counted) {
      const { rows: [pl] } = await c.query(
        `select l.*, p.sku from purchase_order_lines l join products p on p.id = l.product_id
          where l.id=$1 and l.po_id=$2 for update of l`, [l.lineId, id]);
      if (!pl) throw new AppError(404, "A line doesn't belong to this order");

      const mv = await postMovement(c, {
        productId: pl.product_id, locationId: po.location_id, type: "RECEIPT", direction: "IN", unit: l.unit, qty: l.qty,
        referenceType: "PO", referenceNo: po.po_no, reason: b.deliveryRef ? `Delivery ${b.deliveryRef}` : null, userId: req.user!.id,
      });
      const remaining = pl.qty_pcs - pl.received_pcs;
      if (mv.qty_pcs > remaining) {
        throw new AppError(409, `${pl.sku}: counted ${mv.qty_pcs} PCS but only ${remaining} PCS are still expected on this order`);
      }
      await c.query("update purchase_order_lines set received_pcs = received_pcs + $2 where id=$1", [pl.id, mv.qty_pcs]);
      await c.query(
        `insert into purchase_receipt_lines (receipt_id, po_line_id, product_id, unit, qty, qty_pcs, movement_id) values ($1,$2,$3,$4,$5,$6,$7)`,
        [rc.id, pl.id, pl.product_id, l.unit, l.qty, mv.qty_pcs, mv.id]);
    }
    await postPurchaseReceiptGL(c, { receiptId: rc.id, userId: req.user!.id });
    const { rows: [t] } = await c.query(
      "select bool_and(received_pcs >= qty_pcs) as done from purchase_order_lines where po_id=$1", [id]);
    const status = t.done ? "RECEIVED" : "PARTIAL";
    await c.query("update purchase_orders set status=$2, closed_at = case when $2='RECEIVED' then now() else null end, updated_at=now() where id=$1", [id, status]);
    return { receiptNo: rc.receipt_no, status };
  });
  res.status(201).json(out);
}));

// ---- Return goods to the vendor ---------------------------------------------------

purchasingRouter.post("/orders/:id/return", requireRole("procurement", "warehouse"), wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = z.object({
    reason: z.string().trim().min(3, "Give a reason").max(200),
    notes: z.string().trim().max(300).nullish().transform((v) => v || null),
    lines: z.array(z.object({ lineId: uuid, unit, qty: z.coerce.number().int().min(0).max(1_000_000) })).min(1),
  }).parse(req.body);
  const out = await withTx((c) => createPurchaseReturn(c, req.user!, id, b));
  res.status(201).json(out);
}));

purchasingRouter.get("/returns", wrap(async (req, res) => {
  const search = z.string().trim().optional().parse(req.query.search);
  const items = await query(
    `select r.id, r.return_no, r.reason, r.created_at, r.credit_amount::float8 as credit_amount, o.id as po_id, o.po_no, s.name as supplier_name, u.name as created_by_name,
            coalesce(json_agg(json_build_object('sku', p.sku, 'name', p.name, 'unit', rl.unit, 'qty', rl.qty, 'qty_pcs', rl.qty_pcs) order by p.name), '[]') as lines
       from purchase_returns r join purchase_orders o on o.id = r.po_id join suppliers s on s.id = r.supplier_id join users u on u.id = r.created_by
       join purchase_return_lines rl on rl.return_id = r.id join products p on p.id = rl.product_id
      where ($1::text is null or r.return_no ilike $1 or o.po_no ilike $1 or s.name ilike $1)
      group by r.id, o.id, s.name, u.name order by r.created_at desc limit 200`, [search ? `%${search}%` : null]);
  res.json({ items });
}));
