import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { likeTerm, opt, pagination, reason, unit, uuid, qty } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { createCustomerReturn, createTruckReturn, createWriteOff, truckBalance } from "../services/returns";

export const returnsRouter = Router();
uuidParams(returnsRouter, "id", "tripId", "invoiceId");
returnsRouter.use(requireAuth, requireRole("warehouse", "logistics", "finance", "management", "sales"));

const handle = requireRole("warehouse", "logistics"); // receives returned goods (admin always passes)
const writeOff = requireRole("warehouse", "management"); // removes stock for good

const disposition = z.enum(["GOOD", "DAMAGED", "EXPIRED"]);

returnsRouter.get("/", wrap(async (req, res) => {
  const q = z.object({
    kind: z.enum(["TRUCK_RETURN", "CUSTOMER_RETURN", "WRITE_OFF"]).optional(),
    search: z.string().trim().max(60).optional(),
    ...pagination(20),
  }).parse(req.query);
  const params = [q.kind ?? null, likeTerm(q.search)];
  const where = `($1::text is null or r.kind = $1)
    and ($2::text is null or r.return_no ilike $2 escape '\\' or t.trip_no ilike $2 escape '\\' or i.invoice_no ilike $2 escape '\\' or c.name ilike $2 escape '\\')`;
  const from = `from returns r left join trips t on t.id = r.trip_id left join invoices i on i.id = r.invoice_id
                left join customers c on c.id = r.customer_id join users u on u.id = r.created_by`;
  const items = await query(
    `select r.id, r.return_no, r.kind, r.reason, r.created_at, t.trip_no, i.invoice_no, c.name as customer_name, u.name as created_by_name,
            (select coalesce(sum(qty_pcs), 0) from return_lines l where l.return_id = r.id)::int as total_pcs,
            (select coalesce(sum(qty_pcs), 0) from return_lines l where l.return_id = r.id and l.disposition in ('DAMAGED','EXPIRED','WRITTEN_OFF'))::int as loss_pcs
       ${from} where ${where} order by r.created_at desc limit $3 offset $4`, [...params, q.limit, q.offset]);
  const [{ total }] = await query(`select count(*)::int as total ${from} where ${where}`, params);
  res.json({ items, total });
}));

// Products still on a dispatched trip's truck, for the return form.
returnsRouter.get("/trip-stock/:tripId", wrap(async (req, res) => {
  const tripId = req.params.tripId;
  const [trip] = await query("select id, trip_no, status from trips where id = $1", [tripId]);
  if (!trip) throw new AppError(404, "Trip not found");
  const left = await truckBalance({ query: ((t: string, p?: any[]) => query(t, p).then((rows) => ({ rows }))) as any }, tripId);
  const products = await query(
    "select id as product_id, sku, name, pcs_per_pack, packs_per_box from products where id = any($1::uuid[]) order by sku",
    [[...left.entries()].filter(([, n]) => n > 0).map(([id]) => id)]);
  res.json({ trip, items: products.map((p) => ({ ...p, left_pcs: left.get(p.product_id) ?? 0 })) });
}));

// Invoice lines that can still be returned, for the customer-return form.
returnsRouter.get("/invoice-lines/:invoiceId", wrap(async (req, res) => {
  const [invoice] = await query(
    `select i.id, i.invoice_no, i.status, c.name as customer_name from invoices i join customers c on c.id = i.customer_id where i.id = $1`,
    [req.params.invoiceId]);
  if (!invoice) throw new AppError(404, "Invoice not found");
  const items = await query(
    `select l.id as invoice_line_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, l.qty_pcs,
            (l.qty_pcs - coalesce((select sum(rl.qty_pcs) from return_lines rl join returns r on r.id = rl.return_id
                                    where rl.invoice_line_id = l.id and r.kind = 'CUSTOMER_RETURN'), 0))::int as returnable_pcs
       from invoice_lines l join products p on p.id = l.product_id where l.invoice_id = $1 order by p.name`, [req.params.invoiceId]);
  res.json({ invoice, items });
}));

returnsRouter.get("/:id", wrap(async (req, res) => {
  const [ret] = await query(
    `select r.id, r.return_no, r.kind, r.reason, r.notes, r.created_at, u.name as created_by_name,
            t.id as trip_id, t.trip_no, i.id as invoice_id, i.invoice_no, c.id as customer_id, c.name as customer_name
       from returns r join users u on u.id = r.created_by left join trips t on t.id = r.trip_id
       left join invoices i on i.id = r.invoice_id left join customers c on c.id = r.customer_id where r.id = $1`, [req.params.id]);
  if (!ret) throw new AppError(404, "Return not found");
  const lines = await query(
    `select l.id, p.sku, p.name, l.disposition, l.entered_unit, l.entered_qty, l.qty_pcs, fl.name as from_name, tl.name as to_name
       from return_lines l join products p on p.id = l.product_id left join locations fl on fl.id = l.from_location_id
       left join locations tl on tl.id = l.to_location_id where l.return_id = $1 order by p.sku, l.disposition`, [req.params.id]);
  const creditNotes = await query(
    "select id, credit_no, amount::float8 as amount, status from credit_notes where return_id = $1 order by issued_at", [req.params.id]);
  res.json({ return: ret, lines, creditNotes });
}));

const common = { reason: reason("Give a reason for the return"), notes: opt(300) };

returnsRouter.post("/truck", handle, wrap(async (req, res) => {
  const b = z.object({
    tripId: uuid, ...common,
    lines: z.array(z.object({ productId: uuid, disposition, unit, qty })).min(1).max(200),
  }).parse(req.body);
  const out = await withTx((c) => createTruckReturn(c, b.tripId, req.user!, b));
  res.status(201).json(out);
}));

returnsRouter.post("/customer", handle, wrap(async (req, res) => {
  const b = z.object({
    invoiceId: uuid, ...common,
    lines: z.array(z.object({ invoiceLineId: uuid, disposition, unit, qty })).min(1).max(200),
  }).parse(req.body);
  const out = await withTx((c) => createCustomerReturn(c, req.user!, b));
  res.status(201).json(out);
}));

returnsRouter.post("/write-off", writeOff, wrap(async (req, res) => {
  const b = z.object({
    tripId: uuid.nullish().transform((v) => v || null), ...common,
    lines: z.array(z.object({ productId: uuid, unit, qty })).min(1).max(200),
  }).parse(req.body);
  const out = await withTx((c) => createWriteOff(c, req.user!, b));
  res.status(201).json(out);
}));
