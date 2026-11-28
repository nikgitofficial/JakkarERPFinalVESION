import { Router } from "express";
import { z } from "zod";
import { pool, query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { cancelVanLoad, createVanLoad, remitVanLoad, warehouseStock } from "../services/vanSales";

/** Route van salesmen: a manual picklist loads the van, and the day's sales are invoiced when the salesman remits. */
export const vanRouter = Router();
uuidParams(vanRouter, "id");
vanRouter.use(requireAuth, requireRole("sales", "logistics", "management", "finance", "warehouse"));

const id = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");
const unit = z.enum(["BOX", "PACK", "PCS"]);
const qty = z.coerce.number().int().min(1).max(100000);

vanRouter.get("/salesmen", wrap(async (_req, res) => {
  res.json({ items: await query(
    `select s.id, s.code, s.name, s.vehicle_id, v.name as van_name, v.plate_no, r.warehouse_id, w.name as warehouse_name,
            (select l.load_no from van_loads l where l.salesman_id = s.id and l.status = 'LOADED' limit 1) as open_load
       from salesmen s left join locations v on v.id = s.vehicle_id left join routes r on r.id = s.route_id left join locations w on w.id = r.warehouse_id
      where s.is_active and s.kind = 'ROUTE_VAN' order by s.name`) });
}));

vanRouter.get("/warehouses", wrap(async (_req, res) => {
  res.json({ items: await query("select id, name from locations where type = 'WAREHOUSE' and is_active order by name") });
}));

vanRouter.get("/stock", wrap(async (req, res) => {
  const w = id.parse(req.query.warehouseId);
  res.json({ items: await warehouseStock({ query: ((t: string, p?: any[]) => pool.query(t, p)) as any }, w) });
}));

const lineBody = z.object({ productId: id, unit, qty });

vanRouter.get("/loads", wrap(async (req, res) => {
  const q = z.object({ status: z.enum(["LOADED", "REMITTED", "CANCELLED"]).optional(), salesmanId: id.optional() }).parse(req.query);
  res.json({ items: await query(
    `select l.id, l.load_no, l.status, l.load_date::text as load_date, s.name as salesman_name, v.name as van_name, w.name as warehouse_name,
            (select coalesce(sum(x.qty_pcs),0)::int from van_load_lines x where x.load_id = l.id) as loaded_pcs,
            rm.remit_no, rm.expected_cash::float8 as expected_cash, rm.cash_received::float8 as cash_received, rm.variance::float8 as variance
       from van_loads l join salesmen s on s.id = l.salesman_id join locations v on v.id = l.vehicle_id join locations w on w.id = l.warehouse_id
       left join van_remittances rm on rm.load_id = l.id
      where ($1::text is null or l.status = $1) and ($2::uuid is null or l.salesman_id = $2) order by l.created_at desc limit 200`, [q.status ?? null, q.salesmanId ?? null]) });
}));

/** Van picklists for one day with their items, for the Logistics picklist screen. */
vanRouter.get("/picklist", wrap(async (req, res) => {
  const q = z.object({ date, salesmanId: id.optional() }).parse(req.query);
  const loads = await query(
    `select l.id, l.load_no, l.status, l.load_date::text as load_date, s.id as salesman_id, s.name as salesman_name, v.name as van_name, v.plate_no, w.name as warehouse_name,
            d.name as driver_name, h.name as helper_name
       from van_loads l join salesmen s on s.id = l.salesman_id join locations v on v.id = l.vehicle_id join locations w on w.id = l.warehouse_id
       left join drivers d on d.id = s.driver_id left join helpers h on h.id = s.helper_id
      where l.load_date = $1 and l.status <> 'CANCELLED' and ($2::uuid is null or l.salesman_id = $2) order by s.name`, [q.date, q.salesmanId ?? null]);
  const lines = loads.length ? await query(
    `select x.load_id, x.product_id, p.sku, p.name, x.unit, x.qty, x.qty_pcs, p.pcs_per_pack, p.packs_per_box
       from van_load_lines x join products p on p.id = x.product_id where x.load_id = any($1::uuid[]) order by p.name`, [loads.map((l: any) => l.id)]) : [];
  const invs = loads.length ? await query(
    `select r.load_id, i.id, i.invoice_no, i.total::float8 as total, i.status, c.name as customer_name from invoices i join van_remittances r on r.id = i.van_remittance_id
       join customers c on c.id = i.customer_id where r.load_id = any($1::uuid[]) order by i.invoice_no`, [loads.map((l: any) => l.id)]) : [];
  res.json({ date: q.date, loads: loads.map((l: any) => ({ ...l, items: lines.filter((x: any) => x.load_id === l.id), invoices: invs.filter((x: any) => x.load_id === l.id) })) });
}));

/** Every picklist, booking trips and van loads together, each with the invoices attached to it. For Accounting. */
vanRouter.get("/picklists", wrap(async (req, res) => {
  const q = z.object({ from: date.optional(), to: date.optional(), type: z.enum(["BOOKING", "VAN"]).optional(), search: z.string().trim().max(60).optional() }).parse(req.query);
  const p = [q.from ?? null, q.to ?? null, q.search ? `%${q.search}%` : null, q.type ?? null];
  const rows = await query(
    `select * from (
       select 'BOOKING'::text as type, t.id, t.trip_no as no, t.trip_date::text as pick_date, t.status, coalesce(max(sm.name), t.salesman_name) as salesman_name,
              (select coalesce(sum(i.total),0)::float8 from invoices i where i.trip_id = t.id and i.status <> 'VOID') as invoiced_total,
              coalesce((select json_agg(json_build_object('id', i.id, 'invoice_no', i.invoice_no, 'total', i.total::float8, 'status', i.status) order by i.invoice_no) from invoices i where i.trip_id = t.id), '[]'::json) as invoices
         from trips t left join trip_orders o on o.trip_id = t.id and o.is_active left join sales_orders so on so.id = o.so_id left join salesmen sm on sm.id = so.salesman_id
        where t.status <> 'CANCELLED' group by t.id
       union all
       select 'VAN', l.id, l.load_no, l.load_date::text, l.status, s.name,
              (select coalesce(sum(i.total),0)::float8 from invoices i join van_remittances r on r.id = i.van_remittance_id where r.load_id = l.id and i.status <> 'VOID'),
              coalesce((select json_agg(json_build_object('id', i.id, 'invoice_no', i.invoice_no, 'total', i.total::float8, 'status', i.status) order by i.invoice_no)
                          from invoices i join van_remittances r on r.id = i.van_remittance_id where r.load_id = l.id), '[]'::json)
         from van_loads l join salesmen s on s.id = l.salesman_id where l.status <> 'CANCELLED'
     ) x where ($1::date is null or x.pick_date::date >= $1) and ($2::date is null or x.pick_date::date <= $2) and ($3::text is null or x.no ilike $3 or x.salesman_name ilike $3)
       and ($4::text is null or x.type = $4)
     order by x.pick_date desc, x.no desc limit 300`, p);
  res.json({ items: rows });
}));

vanRouter.get("/loads/:id", wrap(async (req, res) => {
  const [load] = await query(
    `select l.id, l.load_no, l.status, l.load_date::text as load_date, l.notes, l.salesman_id, s.name as salesman_name, s.code as salesman_code,
            v.name as van_name, v.plate_no, w.name as warehouse_name, l.created_at, u.name as created_by_name
       from van_loads l join salesmen s on s.id = l.salesman_id join locations v on v.id = l.vehicle_id join locations w on w.id = l.warehouse_id join users u on u.id = l.created_by
      where l.id = $1`, [req.params.id]);
  if (!load) throw new AppError(404, "Van load not found");
  const lines = await query(
    `select x.product_id, p.sku, p.name, x.unit, x.qty, x.qty_pcs, p.pcs_per_pack, p.packs_per_box,
            coalesce((select sum(il.qty_pcs) from invoice_lines il join invoices i on i.id = il.invoice_id join van_remittances r on r.id = i.van_remittance_id
                       where r.load_id = x.load_id and il.product_id = x.product_id and i.status <> 'VOID'),0)::int as sold_pcs
       from van_load_lines x join products p on p.id = x.product_id where x.load_id = $1 order by p.name`, [req.params.id]);
  const [remittance] = await query(
    `select r.id, r.remit_no, r.remitted_date::text as remitted_date, r.expected_cash::float8 as expected_cash, r.cash_received::float8 as cash_received, r.variance::float8 as variance,
            r.sold_pcs, r.returned_pcs, r.notes from van_remittances r where r.load_id = $1`, [req.params.id]);
  const invoices = remittance ? await query(
    `select i.id, i.invoice_no, i.total::float8 as total, i.paid::float8 as paid, i.status, c.name as customer_name
       from invoices i join customers c on c.id = i.customer_id where i.van_remittance_id = $1 order by i.invoice_no`, [remittance.id]) : [];
  res.json({ load, lines, remittance: remittance ?? null, invoices });
}));

vanRouter.post("/loads", wrap(async (req, res) => {
  const b = z.object({ salesmanId: id, warehouseId: id, loadDate: date, notes: z.string().trim().max(200).nullish().transform((v) => v || null), lines: z.array(lineBody).min(1).max(200) }).parse(req.body);
  const out = await withTx((c) => createVanLoad(c, req.user!, b));
  res.status(201).json(out);
}));

vanRouter.post("/loads/:id/cancel", wrap(async (req, res) => {
  await withTx((c) => cancelVanLoad(c, req.user!, String(req.params.id)));
  res.json({ ok: true });
}));

vanRouter.post("/loads/:id/remit", wrap(async (req, res) => {
  const b = z.object({
    confirmNoSales: z.boolean().default(false), remittedDate: date.nullish().transform((v) => v || null), cashReceived: z.coerce.number().min(0).max(100_000_000),
    notes: z.string().trim().max(200).nullish().transform((v) => v || null),
    sales: z.array(z.object({ customerId: id, paymentType: z.enum(["CASH", "CREDIT"]), invoiceNo: z.string().trim().max(30).nullish().transform((v) => v || null),
      lines: z.array(lineBody.extend({ unitPrice: z.coerce.number().min(0).max(10_000_000).nullish().transform((v) => v ?? null) })).min(1).max(100) })).max(200),
  }).parse(req.body);
  if (!b.sales.length && !b.confirmNoSales) throw new AppError(400, "Add at least one sale. If nothing was sold, confirm that to return all the stock.");
  if (!b.sales.length && b.cashReceived > 0) throw new AppError(400, "Cash was handed in but no sale was entered. Add the sales it came from.");
  const out = await withTx((c) => remitVanLoad(c, req.user!, String(req.params.id), b));
  res.status(201).json(out);
}));
