import { Router } from "express";
import { PoolClient } from "pg";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { pcsPerUnit } from "../lib/units";
import { requireAuth, requireRole } from "../middleware/auth";
import { attachToPicklist, crewOf } from "../services/picklist";

export const salesRouter = Router();
salesRouter.use(requireAuth, requireRole("sales", "management", "finance", "logistics", "warehouse"));

const uuid = z.string().uuid();
const unit = z.enum(["BOX", "PACK", "PCS"]);
const booking = requireRole("sales");      // enters and edits drafts
const decide = requireRole("management");  // approves or rejects (admin always passes)
const pricing = requireRole("management"); // maintains price levels and prices
const round2 = (n: number) => Math.round(n * 100) / 100;

// ---- Price levels ----------------------------------------------------------

salesRouter.get("/price-levels", wrap(async (_req, res) => {
  res.json({ items: await query("select id, code, name, is_default, is_active from price_levels order by is_default desc, name") });
}));

salesRouter.post("/price-levels", pricing, wrap(async (req, res) => {
  const b = z.object({
    code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, - _ only").transform((s) => s.toUpperCase()),
    name: z.string().trim().min(2).max(60),
  }).parse(req.body);
  const [l] = await query("insert into price_levels (code, name) values ($1,$2) returning id", [b.code, b.name]);
  res.status(201).json(l);
}));

salesRouter.patch("/price-levels/:id", pricing, wrap(async (req, res) => {
  const b = z.object({ name: z.string().trim().min(2).max(60).optional(), is_active: z.boolean().optional() }).parse(req.body);
  const [l] = await query(
    "update price_levels set name = coalesce($2,name), is_active = coalesce($3,is_active) where id = $1 returning id",
    [uuid.parse(req.params.id), b.name ?? null, b.is_active ?? null]);
  if (!l) throw new AppError(404, "Price level not found");
  res.json(l);
}));

// ---- Prices (per BOX, per level) -------------------------------------------

salesRouter.get("/prices", wrap(async (req, res) => {
  const { priceLevelId } = z.object({ priceLevelId: uuid }).parse(req.query);
  const items = await query(
    `select p.id as product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, p.cost_price::float8 as cost_price,
            pp.box_price::float8 as box_price
       from products p left join product_prices pp on pp.product_id = p.id and pp.price_level_id = $1
      where p.is_active order by p.name`, [priceLevelId]);
  res.json({ items });
}));

// A null boxPrice removes the price, so the product can no longer be booked at that level.
salesRouter.put("/prices", pricing, wrap(async (req, res) => {
  const b = z.object({
    priceLevelId: uuid,
    prices: z.array(z.object({ productId: uuid, boxPrice: z.number().min(0).max(100_000_000).nullable() })).min(1).max(500),
  }).parse(req.body);
  await withTx(async (c) => {
    for (const p of b.prices) {
      if (p.boxPrice === null) {
        await c.query("delete from product_prices where product_id=$1 and price_level_id=$2", [p.productId, b.priceLevelId]);
      } else {
        await c.query(
          `insert into product_prices (product_id, price_level_id, box_price) values ($1,$2,$3)
           on conflict (product_id, price_level_id) do update set box_price = excluded.box_price, updated_at = now()`,
          [p.productId, b.priceLevelId, p.boxPrice]);
      }
    }
  });
  res.json({ ok: true });
}));

// ---- Bookings -----------------------------------------------------------------

const lineSchema = z.object({
  productId: uuid, unit,
  qty: z.coerce.number().int("Whole numbers only").min(1, "Enter at least 1").max(1_000_000),
  discountPct: z.coerce.number().min(0, "Discount can't be negative").max(100, "Discount can't exceed 100%").default(0),
});
const soSchema = z.object({
  customerId: uuid,
  salesmanId: z.string().uuid().nullish().or(z.literal("")).transform((v) => v || null),
  requestedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("")).transform((v) => v || null),
  notes: z.string().trim().max(500).nullish().transform((v) => v || null),
  lines: z.array(lineSchema).min(1, "Add at least one product").max(200),
}).refine((b) => new Set(b.lines.map((l) => l.productId)).size === b.lines.length, { message: "Each product can appear only once", path: ["lines"] })
  .refine((b) => !b.salesmanId || b.requestedDate, { message: "Choose the delivery date", path: ["requestedDate"] });

/** Copies the salesman's route, truck, driver and helper onto the booking. */
async function crewColumns(c: PoolClient, salesmanId: string | null) {
  if (!salesmanId) return [null, null, null, null, null];
  const k = await crewOf(c, salesmanId);
  return [k.salesmanId, k.routeId, k.vehicleId, k.driverId, k.helperId];
}

async function customerLevel(c: PoolClient, customerId: string): Promise<string> {
  const { rows: [cu] } = await c.query("select price_level_id, is_active from customers where id=$1", [customerId]);
  if (!cu) throw new AppError(404, "Customer not found");
  if (!cu.is_active) throw new AppError(409, "That customer is inactive");
  return cu.price_level_id;
}

// Converts to PCS and applies the customer's price level. The client never sends a price.
async function insertLines(c: PoolClient, soId: string, levelId: string, lines: z.infer<typeof lineSchema>[]) {
  const { rows: products } = await c.query(
    `select p.id, p.sku, p.pcs_per_pack, p.packs_per_box, p.is_active, pp.box_price::float8 as box_price
       from products p left join product_prices pp on pp.product_id = p.id and pp.price_level_id = $2
      where p.id = any($1::uuid[])`, [lines.map((l) => l.productId), levelId]);
  for (const l of lines) {
    const p = products.find((x) => x.id === l.productId);
    if (!p) throw new AppError(404, "A product on this booking no longer exists");
    if (!p.is_active) throw new AppError(409, `${p.sku} is inactive and can't be booked`);
    if (p.box_price == null) throw new AppError(409, `${p.sku} has no price for this customer's price level`);
    const factor = pcsPerUnit(p, l.unit);
    const list = round2((p.box_price * factor) / (p.pcs_per_pack * p.packs_per_box));
    const net = round2(list * (1 - l.discountPct / 100));
    await c.query(
      `insert into sales_order_lines (so_id, product_id, unit, qty, pcs_per_unit, qty_pcs, list_price, discount_pct, unit_price)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [soId, l.productId, l.unit, l.qty, factor, l.qty * factor, list, l.discountPct, net]);
  }
}

salesRouter.get("/orders", wrap(async (req, res) => {
  const q = z.object({
    status: z.enum(["DRAFT", "APPROVED", "REJECTED"]).optional(),
    search: z.string().trim().optional(),
    customerId: uuid.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).default(0),
  }).parse(req.query);
  const params = [q.status ?? null, q.search ? `%${q.search}%` : null, q.customerId ?? null];
  const where = `($1::text is null or o.status = $1) and ($2::text is null or o.so_no ilike $2 or c.name ilike $2)
                 and ($3::uuid is null or o.customer_id = $3)`;
  const items = await query(
    `select o.id, o.so_no, o.status, o.requested_date, o.created_at, c.name as customer_name, c.area, sm.name as salesman_name,
            count(l.id)::int as line_count, coalesce(sum(l.qty * l.unit_price),0)::float8 as total
       from sales_orders o join customers c on c.id = o.customer_id left join sales_order_lines l on l.so_id = o.id
       left join salesmen sm on sm.id = o.salesman_id
      where ${where} group by o.id, c.name, c.area, sm.name order by o.created_at desc limit $4 offset $5`, [...params, q.limit, q.offset]);
  const [{ total }] = await query(`select count(*)::int as total from sales_orders o join customers c on c.id = o.customer_id where ${where}`, params);
  res.json({ items, total });
}));

// What the approver checks: stock for the requested quantity and the customer's credit exposure.
// Stock is a soft check: it counts warehouse stock minus quantities already promised on approved bookings.
async function reviewOf(orderId: string) {
  const [o] = await query(
    `select o.customer_id, c.credit_limit::float8 as credit_limit from sales_orders o join customers c on c.id = o.customer_id where o.id = $1`, [orderId]);
  const stockRows = await query(
    `select p.id as product_id, p.sku, p.name, l.qty_pcs as required_pcs,
            coalesce((select sum(b.qty_pcs) from stock_balances b join locations loc on loc.id = b.location_id
                       where b.product_id = p.id and loc.type = 'WAREHOUSE'),0)::int as on_hand_pcs,
            coalesce((select sum(l2.qty_pcs) from sales_order_lines l2 join sales_orders o2 on o2.id = l2.so_id
                       where l2.product_id = p.id and o2.status = 'APPROVED' and o2.id <> $1),0)::int as committed_pcs
       from sales_order_lines l join products p on p.id = l.product_id where l.so_id = $1 order by p.name`, [orderId]);
  const stock = stockRows.map((r) => {
    const available = r.on_hand_pcs - r.committed_pcs;
    return { ...r, available_pcs: available, short_pcs: Math.max(r.required_pcs - available, 0) };
  });
  // Approved bookings not yet delivered, plus what the customer already owes on unpaid invoices.
  const [{ committed }] = await query(
    `select coalesce(sum(l.qty * l.unit_price),0)::float8 as committed from sales_orders o join sales_order_lines l on l.so_id = o.id
      where o.customer_id = $1 and o.status = 'APPROVED' and o.id <> $2
        and not exists (select 1 from trip_deliveries d where d.so_id = o.id)`, [o.customer_id, orderId]);
  const [{ receivable }] = await query(
    `select coalesce(sum(total - paid - credited),0)::float8 as receivable from invoices
      where customer_id = $1 and status in ('OPEN','PARTIAL')`, [o.customer_id]);
  const [{ this_order }] = await query("select coalesce(sum(qty * unit_price),0)::float8 as this_order from sales_order_lines where so_id = $1", [orderId]);
  const exposure = committed + receivable + this_order;
  const credit = { limit: o.credit_limit as number | null, committed, receivable, this_order, exposure, over: o.credit_limit != null && exposure > o.credit_limit };

  const warnings: string[] = [];
  for (const s of stock) if (s.short_pcs > 0) warnings.push(`${s.sku}: ${s.short_pcs} PCS short of available stock`);
  if (credit.over) warnings.push("Open bookings, unpaid invoices and this booking exceed the customer's credit limit");
  return { stock, credit, warnings };
}

salesRouter.get("/orders/:id", wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const [order] = await query(
    `select o.*, c.name as customer_name, c.code as customer_code, c.area, c.payment_terms, pl.name as price_level_name,
            u.name as created_by_name, d.name as decided_by_name,
            sm.name as salesman_name, ro.code as route_code, ro.name as route_name, dr.name as driver_name, he.name as helper_name,
            ve.name as truck_name, ve.model as truck_model, ve.plate_no as truck_plate
       from sales_orders o join customers c on c.id = o.customer_id join price_levels pl on pl.id = o.price_level_id
       join users u on u.id = o.created_by left join users d on d.id = o.decided_by
       left join salesmen sm on sm.id = o.salesman_id left join routes ro on ro.id = o.route_id left join drivers dr on dr.id = o.driver_id
       left join helpers he on he.id = o.helper_id left join locations ve on ve.id = o.vehicle_id where o.id = $1`, [id]);
  if (!order) throw new AppError(404, "Booking not found");
  const lines = await query(
    `select l.id, l.product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, l.unit, l.qty, l.pcs_per_unit, l.qty_pcs,
            l.list_price::float8 as list_price, l.discount_pct::float8 as discount_pct, l.unit_price::float8 as unit_price,
            (l.qty * l.unit_price)::float8 as line_total
       from sales_order_lines l join products p on p.id = l.product_id where l.so_id = $1 order by p.name`, [id]);
  const [trip] = await query(
    `select t.id, t.trip_no, t.status, to_char(t.trip_date,'YYYY-MM-DD') as trip_date from trip_orders x join trips t on t.id = x.trip_id
      where x.so_id = $1 and x.is_active`, [id]);
  res.json({ order, lines, review: order.status === "DRAFT" ? await reviewOf(id) : null, trip: trip ?? null });
}));

salesRouter.post("/orders", booking, wrap(async (req, res) => {
  const b = soSchema.parse(req.body);
  const id = await withTx(async (c) => {
    const levelId = await customerLevel(c, b.customerId);
    const { rows: [so] } = await c.query(
      `insert into sales_orders (customer_id, price_level_id, requested_date, notes, created_by, salesman_id, route_id, vehicle_id, driver_id, helper_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [b.customerId, levelId, b.requestedDate, b.notes, req.user!.id, ...(await crewColumns(c, b.salesmanId))]);
    await insertLines(c, so.id, levelId, b.lines);
    return so.id as string;
  });
  res.status(201).json({ id });
}));

// Drafts only. Once decided, the record is a commitment (or a closed refusal) and stays as it is.
salesRouter.put("/orders/:id", booking, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const b = soSchema.parse(req.body);
  await withTx(async (c) => {
    const { rows: [so] } = await c.query("select status from sales_orders where id=$1 for update", [id]);
    if (!so) throw new AppError(404, "Booking not found");
    if (so.status !== "DRAFT") throw new AppError(409, "Only draft bookings can be edited");
    const levelId = await customerLevel(c, b.customerId);
    await c.query("delete from sales_order_lines where so_id=$1", [id]);
    await insertLines(c, id, levelId, b.lines);
    await c.query(
      `update sales_orders set customer_id=$2, price_level_id=$3, requested_date=$4, notes=$5, updated_at=now(),
              salesman_id=$6, route_id=$7, vehicle_id=$8, driver_id=$9, helper_id=$10 where id=$1`,
      [id, b.customerId, levelId, b.requestedDate, b.notes, ...(await crewColumns(c, b.salesmanId))]);
  });
  res.json({ id });
}));

salesRouter.delete("/orders/:id", booking, wrap(async (req, res) => {
  const [so] = await query("delete from sales_orders where id=$1 and status='DRAFT' returning id", [uuid.parse(req.params.id)]);
  if (!so) throw new AppError(409, "Only draft bookings can be deleted. A rejected booking is kept for the record.");
  res.json({ ok: true });
}));

salesRouter.post("/orders/:id/approve", decide, wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  await withTx(async (c) => {
    const { rows: [so] } = await c.query("select status from sales_orders where id=$1 for update", [id]);
    if (!so) throw new AppError(404, "Booking not found");
    if (so.status !== "DRAFT") throw new AppError(409, "Only draft bookings can be approved");
    const { rows: [bad] } = await c.query(
      `select p.sku from sales_order_lines l join products p on p.id = l.product_id where l.so_id=$1 and not p.is_active limit 1`, [id]);
    if (bad) throw new AppError(409, `${bad.sku} is inactive. Edit the draft before approving.`);
    await c.query("update sales_orders set status='APPROVED', decided_by=$2, decided_at=now(), updated_at=now() where id=$1", [id, req.user!.id]);
    await attachToPicklist(c, id, req.user!.id);   // lands on the salesman's picklist for the delivery date
  });
  res.json({ ok: true });
}));

// Final: a reason is required and the booking never returns to draft. A new booking starts the process again.
salesRouter.post("/orders/:id/reject", decide, wrap(async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(3, "Give a reason for the rejection").max(300) }).parse(req.body);
  const [so] = await query(
    `update sales_orders set status='REJECTED', reject_reason=$2, decided_by=$3, decided_at=now(), updated_at=now()
      where id=$1 and status='DRAFT' returning id`, [uuid.parse(req.params.id), reason, req.user!.id]);
  if (!so) throw new AppError(409, "Only draft bookings can be rejected");
  res.json({ ok: true });
}));
