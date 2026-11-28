import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { DOC_TYPES } from "../lib/docTypes";
import { isoDate, uuid } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";
import { audit } from "../services/audit";
import { createScheduledRfqs, mainWarehouseId, replenishmentCandidates } from "../services/replenish";

/** Inventory and purchasing reports plus the overview cards and the reorder scheduler. */
export const stockReportsRouter = Router();
stockReportsRouter.use(requireAuth);

const stockRoles = requireRole("warehouse", "logistics", "management", "finance", "procurement");
const buyRoles = requireRole("procurement", "management", "finance");
const range = z.object({ from: isoDate.optional(), to: isoDate.optional() });
const perPcs = "(p.cost_price / (p.pcs_per_pack * p.packs_per_box))";

/** Cards for the Inventory overview: one per warehouse or van. */
stockReportsRouter.get("/overview", stockRoles, wrap(async (_req, res) => {
  const items = await query(
    `select l.id, l.code, l.name, l.type, count(b.product_id) filter (where b.qty_pcs > 0)::int as products,
            coalesce(sum(b.qty_pcs), 0)::int as qty_pcs,
            count(*) filter (where b.qty_pcs <= p.reorder_level_pcs and p.reorder_level_pcs > 0)::int as low,
            coalesce(sum(b.qty_pcs * ${perPcs}), 0)::float8 as value
       from locations l left join stock_balances b on b.location_id = l.id left join products p on p.id = b.product_id
      where l.is_active group by l.id order by l.type, l.name`);
  res.json({ items });
}));

/** Operation cards for the Inventory overview: To Process, Waiting, Late and Back Orders per warehouse for receipts and deliveries. */
stockReportsRouter.get("/overview-operations", stockRoles, wrap(async (_req, res) => {
  const items = await query(
    `with today as (select (now() at time zone 'Asia/Manila')::date as d)
     select w.id, w.code, w.name,
       (select count(*) from purchase_orders o where o.location_id = w.id and o.status in ('ORDERED','PARTIAL'))::int as rec_process,
       (select count(*) from purchase_orders o where o.location_id = w.id and o.status in ('DRAFT','SENT'))::int as rec_waiting,
       (select count(*) from purchase_orders o, today where o.location_id = w.id and o.status in ('ORDERED','PARTIAL') and o.expected_date < today.d)::int as rec_late,
       (select count(*) from purchase_orders o where o.location_id = w.id and o.status = 'PARTIAL')::int as rec_back,
       (select count(*) from trip_orders x join trips t on t.id = x.trip_id, today where t.warehouse_id = w.id and x.is_active and t.status in ('SCHEDULED','DISPATCHED')
           and t.trip_date <= today.d and not exists (select 1 from trip_deliveries d where d.so_id = x.so_id))::int as del_process,
       (select count(*) from trip_orders x join trips t on t.id = x.trip_id, today where t.warehouse_id = w.id and x.is_active and t.status in ('SCHEDULED','DISPATCHED')
           and t.trip_date > today.d and not exists (select 1 from trip_deliveries d where d.so_id = x.so_id))::int as del_waiting,
       (select count(*) from trip_orders x join trips t on t.id = x.trip_id, today where t.warehouse_id = w.id and x.is_active and t.status in ('SCHEDULED','DISPATCHED')
           and t.trip_date < today.d and not exists (select 1 from trip_deliveries d where d.so_id = x.so_id))::int as del_late,
       (select count(*) from trip_deliveries d join trips t on t.id = d.trip_id where t.warehouse_id = w.id and d.status = 'PARTIAL' and d.confirmed_at > now() - interval '30 days')::int as del_back,
       (select count(*) from inventory_counts c where c.location_id = w.id and c.status = 'IN_PROGRESS')::int as counts_open,
       (select count(*) from scrap_orders s where s.location_id = w.id and s.status = 'DRAFT')::int as scrap_draft
       from locations w where w.type = 'WAREHOUSE' and w.is_active order by w.name`);
  res.json({ items });
}));

/** What is on hand at each place. Also the data behind Print Count Tags. */
stockReportsRouter.get("/inventory-report", stockRoles, wrap(async (req, res) => {
  const q = z.object({ locationId: uuid.optional() }).parse(req.query);
  const rows = await query(
    `select p.sku, p.name, p.category, l.code as location_code, l.name as location_name, b.qty_pcs, p.reorder_level_pcs,
            (b.qty_pcs * ${perPcs})::float8 as value
       from stock_balances b join products p on p.id = b.product_id join locations l on l.id = b.location_id
      where ($1::uuid is null or b.location_id = $1) order by l.name, p.name`, [q.locationId ?? null]);
  res.json({ rows });
}));

stockReportsRouter.get("/stock-balance", stockRoles, wrap(async (_req, res) => {
  const rows = await query(
    `select p.sku, p.name, coalesce(sum(b.qty_pcs) filter (where l.type = 'WAREHOUSE'), 0)::int as warehouse_pcs,
            coalesce(sum(b.qty_pcs) filter (where l.type = 'VEHICLE'), 0)::int as van_pcs, coalesce(sum(b.qty_pcs), 0)::int as total_pcs, p.reorder_level_pcs
       from products p left join stock_balances b on b.product_id = p.id left join locations l on l.id = b.location_id
      where p.is_active group by p.id order by p.name`);
  res.json({ rows });
}));

stockReportsRouter.get("/inventory-ledger", stockRoles, wrap(async (req, res) => {
  const q = range.extend({ productId: uuid.optional(), locationId: uuid.optional() }).parse(req.query);
  const rows = await query(
    `select m.created_at, p.sku, p.name, l.name as location_name, m.movement_type, m.direction, m.qty_pcs, m.balance_after, m.reference_no, m.reason
       from stock_movements m join products p on p.id = m.product_id join locations l on l.id = m.location_id
      where ($1::uuid is null or m.product_id = $1) and ($2::uuid is null or m.location_id = $2)
        and ($3::date is null or m.created_at::date >= $3) and ($4::date is null or m.created_at::date <= $4)
      order by m.seq desc limit 1000`, [q.productId ?? null, q.locationId ?? null, q.from ?? null, q.to ?? null]);
  res.json({ rows });
}));

/** Product moves for one product, oldest first, with a running balance. */
stockReportsRouter.get("/stock-card", stockRoles, wrap(async (req, res) => {
  const q = range.extend({ productId: uuid, locationId: uuid.optional() }).parse(req.query);
  const rows = await query(
    `select * from (
       select m.seq, m.created_at, l.name as location_name, m.movement_type, m.reference_no, m.reason,
              case when m.direction = 'IN' then m.qty_pcs else 0 end as qty_in, case when m.direction = 'OUT' then m.qty_pcs else 0 end as qty_out,
              sum(case when m.direction = 'IN' then m.qty_pcs else -m.qty_pcs end) over (order by m.seq)::int as running
         from stock_movements m join locations l on l.id = m.location_id
        where m.product_id = $1 and ($2::uuid is null or m.location_id = $2)) x
      where ($3::date is null or created_at::date >= $3) and ($4::date is null or created_at::date <= $4) order by seq limit 2000`,
    [q.productId, q.locationId ?? null, q.from ?? null, q.to ?? null]);
  res.json({ rows });
}));

/** On hand + still to arrive on open purchase orders - approved sales orders not yet delivered. */
stockReportsRouter.get("/forecast", stockRoles, wrap(async (_req, res) => {
  const rows = await query(
    `select p.sku, p.name,
            coalesce((select sum(b.qty_pcs) from stock_balances b join locations l on l.id = b.location_id where b.product_id = p.id and l.type = 'WAREHOUSE'), 0)::int as on_hand,
            coalesce((select sum(pl.qty_pcs - pl.received_pcs) from purchase_order_lines pl join purchase_orders po on po.id = pl.po_id
                       where pl.product_id = p.id and po.status in ('ORDERED','PARTIAL')), 0)::int as incoming,
            coalesce((select sum(sl.qty_pcs) from sales_order_lines sl join sales_orders so on so.id = sl.so_id
                       where sl.product_id = p.id and so.status = 'APPROVED' and not exists (select 1 from trip_deliveries d where d.so_id = so.id)), 0)::int as outgoing
       from products p where p.is_active order by p.name`);
  res.json({ rows: rows.map((r: any) => ({ ...r, forecast: r.on_hand + r.incoming - r.outgoing })) });
}));

/** Approved orders that haven't been delivered yet. */
stockReportsRouter.get("/unserved", stockRoles, wrap(async (_req, res) => {
  const rows = await query(
    `select so.so_no, c.name as customer, so.requested_date::text as requested_date, p.sku, p.name, sl.qty_pcs,
            coalesce((select sum(b.qty_pcs) from stock_balances b join locations l on l.id = b.location_id where b.product_id = p.id and l.type = 'WAREHOUSE'), 0)::int as on_hand
       from sales_orders so join customers c on c.id = so.customer_id join sales_order_lines sl on sl.so_id = so.id join products p on p.id = sl.product_id
      where so.status = 'APPROVED' and not exists (select 1 from trip_deliveries d where d.so_id = so.id)
      order by so.requested_date nulls last, so.so_no, p.name`);
  res.json({ rows });
}));

stockReportsRouter.get("/purchase-analysis", buyRoles, wrap(async (req, res) => {
  const q = range.parse(req.query);
  const rows = await query(
    `select s.code, s.name, count(distinct po.id)::int as orders,
            coalesce(sum(pl.qty * pl.unit_price), 0)::float8 as ordered_value,
            coalesce(sum(pl.received_pcs::numeric / pl.pcs_per_unit * pl.unit_price), 0)::float8 as received_value
       from purchase_orders po join suppliers s on s.id = po.supplier_id join purchase_order_lines pl on pl.po_id = po.id
      where po.status not in ('DRAFT','SENT','CANCELLED') and ($1::date is null or po.created_at::date >= $1) and ($2::date is null or po.created_at::date <= $2)
      group by s.id order by ordered_value desc`, [q.from ?? null, q.to ?? null]);
  res.json({ rows });
}));

/**
 * Run Scheduler: low stock becomes draft RFQs, one per vendor (the vendor and price of the latest order).
 * Items that have never been ordered, so have no vendor yet, go on one draft Purchase Request for the buyer to place.
 */
stockReportsRouter.post("/run-scheduler", requireRole("procurement", "management"), wrap(async (req, res) => {
  const out = await withTx(async (c) => {
    const items = await replenishmentCandidates(c);
    if (!items.length) return { created: false, message: "Nothing needs reordering, or it is already on an open RFQ." };
    const warehouse = await mainWarehouseId(c);
    const rfqs = warehouse ? await createScheduledRfqs(c, req.user!, items, warehouse) : [];
    const loose = items.filter((i) => !i.supplier_id || !warehouse);
    let pr: { doc_no: string; items: number } | null = null;
    if (loose.length) {
      const lines = loose.map((r) => ({ description: `${r.sku} ${r.name}`, unit: "PCS", qty: r.needed_pcs, unit_price: Math.round((r.cost_price / (r.pcs_per_pack * r.packs_per_box)) * 100) / 100 }));
      const amount = lines.reduce((s, l) => s + l.qty * l.unit_price, 0);
      const t = DOC_TYPES["purchase-request"];
      const { rows: [n] } = await c.query(
        "insert into doc_counters (doc_type, last_no) values ('purchase-request', 1) on conflict (doc_type) do update set last_no = doc_counters.last_no + 1 returning last_no");
      const docNo = `${t.prefix}-${String(n.last_no).padStart(4, "0")}`;
      const { rows: [d] } = await c.query(
        `insert into documents (doc_type, doc_no, party, amount, remarks, details, lines, created_by)
         values ('purchase-request', $1, 'Scheduler', $2, 'Created by Run Scheduler: no vendor yet for these items', '{}'::jsonb, $3, $4) returning id, doc_no`,
        [docNo, Math.round(amount * 100) / 100, JSON.stringify(lines), req.user!.id]);
      await audit(c, { user: req.user!, action: "document.create", entityType: "document", entityId: d.id, summary: `${docNo} created by the scheduler (${lines.length} items without a vendor)`, data: { doc_type: "purchase-request" } });
      pr = { doc_no: d.doc_no, items: lines.length };
    }
    return { created: true, rfqs, doc_no: pr?.doc_no, items: pr?.items };
  });
  res.status(out.created ? 201 : 200).json(out);
}));
