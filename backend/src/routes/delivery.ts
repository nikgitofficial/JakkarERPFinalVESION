import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { confirmDelivery } from "../services/delivery";

const uuid = z.string().uuid();
const unit = z.enum(["BOX", "PACK", "PCS"]);
const opt = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);

// ---- Deliveries (trip on the road) ------------------------------------------------

export const deliveryRouter = Router();
uuidParams(deliveryRouter, "id", "soId");
deliveryRouter.use(requireAuth, requireRole("logistics", "warehouse", "sales", "management", "finance"));
const record = requireRole("logistics"); // admin always passes

// Delivered bookings (DR history), newest first.
deliveryRouter.get("/history", wrap(async (req, res) => {
  const q = z.object({ search: z.string().trim().optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
  const items = await query(
    `select d.id, d.delivery_no, d.status, d.confirmed_at, d.received_by_name, o.id as so_id, o.so_no, c.name as customer_name,
            t.trip_no, sm.name as salesman_name, i.id as invoice_id, i.invoice_no, i.total::float8 as invoice_total
       from trip_deliveries d join sales_orders o on o.id = d.so_id join customers c on c.id = o.customer_id join trips t on t.id = d.trip_id
       left join salesmen sm on sm.id = t.salesman_id left join invoices i on i.delivery_id = d.id
      where ($1::text is null or d.delivery_no ilike $1 or o.so_no ilike $1 or c.name ilike $1)
        and ($2::date is null or (d.confirmed_at at time zone 'Asia/Manila')::date = $2)
      order by d.confirmed_at desc limit 200`, [q.search ? `%${q.search}%` : null, q.date ?? null]);
  res.json({ items });
}));

deliveryRouter.get("/trips", wrap(async (req, res) => {
  const s = typeof req.query.status === "string" ? req.query.status : "";
  const wanted = s === "COMPLETED" ? ["COMPLETED"] : ["DISPATCHED"];
  const items = await query(
    `select t.id, t.trip_no, t.trip_date, t.status, ro.code as route_code, ro.name as route_name,
            v.name as vehicle_name, t.driver_name,
            (select count(*) from trip_orders x where x.trip_id = t.id and x.is_active)::int as order_count,
            (select count(*) from trip_deliveries d where d.trip_id = t.id)::int as delivered_count
       from trips t join routes ro on ro.id = t.route_id left join locations v on v.id = t.vehicle_id
      where t.status = any($1) order by t.trip_date, t.trip_no`, [wanted]);
  res.json({ items });
}));

deliveryRouter.get("/trips/:id", wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const [trip] = await query(
    `select t.id, t.trip_no, t.status, t.trip_date, ro.code as route_code, ro.name as route_name,
            v.name as vehicle_name, t.driver_name, t.salesman_name
       from trips t join routes ro on ro.id = t.route_id left join locations v on v.id = t.vehicle_id where t.id = $1`, [id]);
  if (!trip) throw new AppError(404, "Trip not found");
  const stops = await query(
    `select x.stop_no, o.id as so_id, o.so_no, c.name as customer_name, c.area, c.address,
            d.id as delivery_id, d.delivery_no, d.status as delivery_status, d.received_by_name, d.pod_ref, d.confirmed_at,
            i.id as invoice_id, i.invoice_no, i.total::float8 as invoice_total
       from trip_orders x join sales_orders o on o.id = x.so_id join customers c on c.id = o.customer_id
       left join trip_deliveries d on d.so_id = o.id left join invoices i on i.delivery_id = d.id
      where x.trip_id = $1 and x.is_active order by x.stop_no, o.so_no`, [id]);
  const lines = await query(
    `select l.id, l.so_id, l.product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, l.unit, l.qty, l.qty_pcs,
            l.unit_price::float8 as unit_price, dl.delivered_pcs, dl.entered_unit, dl.entered_qty, dl.reason
       from sales_order_lines l join products p on p.id = l.product_id
       left join trip_delivery_lines dl on dl.so_line_id = l.id
      where l.so_id = any($1::uuid[]) order by p.name`, [stops.map((s) => s.so_id)]);
  const truck = await query(
    `select p.id as product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, sum(ll.qty_pcs)::int as loaded_pcs,
            coalesce((select sum(dl.delivered_pcs) from trip_deliveries d join trip_delivery_lines dl on dl.delivery_id = d.id
                       where d.trip_id = $1 and dl.product_id = p.id),0)::int as delivered_pcs
       from trip_loads tl join trip_load_lines ll on ll.load_id = tl.id join products p on p.id = ll.product_id
      where tl.trip_id = $1 group by p.id order by p.sku`, [id]);
  res.json({ trip, stops: stops.map((s) => ({ ...s, lines: lines.filter((l) => l.so_id === s.so_id) })), truck });
}));

const confirmBody = z.object({
  receivedBy: opt(80), podRef: opt(60), notes: opt(300),
  lines: z.array(z.object({
    lineId: uuid, unit,
    qty: z.coerce.number().int("Whole numbers only").min(0).max(1_000_000),
    reason: opt(200),
  })).min(1).max(200),
});

deliveryRouter.post("/trips/:id/orders/:soId/confirm", record, wrap(async (req, res) => {
  const b = confirmBody.parse(req.body);
  const out = await withTx((c) => confirmDelivery(c, uuid.parse(req.params.id), uuid.parse(req.params.soId), req.user!.id, b, req.user!.name));
  res.status(201).json(out);
}));

// ---- Invoices -----------------------------------------------------------------------

export const invoicesRouter = Router();
uuidParams(invoicesRouter, "id");
invoicesRouter.use(requireAuth, requireRole("finance", "management", "sales", "logistics"));

invoicesRouter.get("/", wrap(async (req, res) => {
  const q = z.object({
    status: z.enum(["OPEN", "PARTIAL", "PAID", "CREDITED", "VOID"]).optional(),
    search: z.string().trim().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }).parse(req.query);
  const params = [q.status ?? null, q.search ? `%${q.search}%` : null];
  const where = "($1::text is null or i.status = $1) and ($2::text is null or i.invoice_no ilike $2 or c.name ilike $2 or o.so_no ilike $2)";
  const items = await query(
    `select i.id, i.invoice_no, i.status, i.total::float8 as total, i.paid::float8 as paid, i.credited::float8 as credited, i.issued_at, i.due_date,
            c.name as customer_name, o.so_no, t.trip_no, (i.van_remittance_id is not null) as van_sale
       from invoices i join customers c on c.id = i.customer_id left join sales_orders o on o.id = i.so_id left join trips t on t.id = i.trip_id
      where ${where} order by i.issued_at desc limit $3 offset $4`, [...params, q.limit, q.offset]);
  const [{ total }] = await query(
    `select count(*)::int as total from invoices i join customers c on c.id = i.customer_id left join sales_orders o on o.id = i.so_id where ${where}`, params);
  res.json({ items, total });
}));

invoicesRouter.get("/:id", wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const [invoice] = await query(
    `select i.id, i.invoice_no, i.status, i.total::float8 as total, i.paid::float8 as paid, i.credited::float8 as credited, i.issued_at, i.due_date,
            i.vat_type, i.vatable_sales::float8 as vatable_sales, i.vat_exempt_sales::float8 as vat_exempt_sales, i.zero_rated_sales::float8 as zero_rated_sales, i.vat_amount::float8 as vat_amount,
            coalesce(i.bill_to_name, c.name) as bill_to_name, coalesce(i.bill_to_tin, c.tin) as bill_to_tin, coalesce(i.bill_to_address, c.address) as bill_to_address,
            c.id as customer_id, c.name as customer_name, c.code as customer_code, c.payment_terms,
            o.id as so_id, o.so_no, t.id as trip_id, t.trip_no, d.delivery_no, d.received_by_name, d.pod_ref, rm.remit_no, rm.id as remittance_id, rm.load_id, vl.load_no, t.trip_date::text as trip_date
       from invoices i join customers c on c.id = i.customer_id left join sales_orders o on o.id = i.so_id
       left join trips t on t.id = i.trip_id left join trip_deliveries d on d.id = i.delivery_id left join van_remittances rm on rm.id = i.van_remittance_id left join van_loads vl on vl.id = rm.load_id where i.id = $1`, [id]);
  if (!invoice) throw new AppError(404, "Invoice not found");
  const lines = await query(
    `select p.sku, p.name, l.unit, l.qty, l.qty_pcs, l.unit_price::float8 as unit_price, l.amount::float8 as amount
       from invoice_lines l join products p on p.id = l.product_id where l.invoice_id = $1 order by p.name`, [id]);
  const payments = await query(
    `select p.id, p.receipt_no, p.method, p.status, p.received_date, a.amount::float8 as amount
       from payment_allocations a join payments p on p.id = a.payment_id
      where a.invoice_id = $1 order by p.created_at`, [id]);
  const creditNotes = await query(
    `select n.id, n.credit_no, n.status, n.amount::float8 as amount, n.reason, n.issued_at
       from credit_notes n where n.invoice_id = $1 order by n.issued_at`, [id]);
  const returns = await query(
    `select r.id, r.return_no, r.created_at, (select coalesce(sum(qty_pcs), 0) from return_lines l where l.return_id = r.id)::int as total_pcs
       from returns r where r.invoice_id = $1 order by r.created_at`, [id]);
  res.json({ invoice, lines, payments, creditNotes, returns });
}));
