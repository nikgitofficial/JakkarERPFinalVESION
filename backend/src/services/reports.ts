type Db = { query: (text: string, params?: any[]) => Promise<{ rows: any[] }> };

/** Management dashboard figures. Everything is computed in SQL; amounts are returned as numbers in pesos. */
export async function dashboard(db: Db) {
  const [{ rows: [money] }, { rows: aging }, { rows: tripRows }, { rows: [orders] }, { rows: [stock] },
         { rows: [fulfil] }, { rows: [returnsRow] }, { rows: top }] = await Promise.all([
    db.query(
      `select
         coalesce((select sum(total) from invoices where status <> 'VOID' and issued_at >= date_trunc('month', now())), 0)::float8 as invoiced_mtd,
         coalesce((select sum(amount) from credit_notes where status = 'POSTED' and issued_at >= date_trunc('month', now())), 0)::float8 as credited_mtd,
         coalesce((select sum(amount) from payments where status = 'POSTED' and received_date >= date_trunc('month', now())::date), 0)::float8 as collected_mtd,
         coalesce((select sum(total - paid - credited) from invoices where status in ('OPEN','PARTIAL')), 0)::float8 as receivable,
         coalesce((select sum(total - paid - credited) from invoices where status in ('OPEN','PARTIAL') and due_date < current_date), 0)::float8 as overdue`),
    db.query(
      `select case when due_date is null or due_date >= current_date then 'current'
                   when current_date - due_date <= 30 then 'd1_30'
                   when current_date - due_date <= 60 then 'd31_60'
                   when current_date - due_date <= 90 then 'd61_90' else 'd90_plus' end as bucket,
              sum(total - paid - credited)::float8 as amount, count(*)::int as invoices
         from invoices where status in ('OPEN','PARTIAL') group by 1`),
    db.query(`select status, count(*)::int as n from trips where trip_date = current_date and status <> 'CANCELLED' group by status`),
    db.query(
      `select (select count(*) from sales_orders where status = 'DRAFT')::int as drafts,
              (select count(*) from sales_orders o where o.status = 'APPROVED'
                  and not exists (select 1 from trip_orders x where x.so_id = o.id and x.is_active))::int as awaiting_trip,
              (select count(*) from trips where status = 'DISPATCHED')::int as awaiting_reconciliation`),
    db.query(
      `select coalesce(sum(case when l.type = 'WAREHOUSE' then b.qty_pcs * p.cost_price / (p.pcs_per_pack * p.packs_per_box) end), 0)::float8 as warehouse_value,
              coalesce(sum(case when l.type = 'QUARANTINE' then b.qty_pcs * p.cost_price / (p.pcs_per_pack * p.packs_per_box) end), 0)::float8 as quarantine_value,
              (select count(*) from products p2 where p2.is_active and p2.reorder_level_pcs > 0
                  and coalesce((select sum(b2.qty_pcs) from stock_balances b2 join locations l2 on l2.id = b2.location_id
                                 where b2.product_id = p2.id and l2.type = 'WAREHOUSE'), 0) < p2.reorder_level_pcs)::int as low_stock
         from stock_balances b join products p on p.id = b.product_id join locations l on l.id = b.location_id`),
    db.query(
      `select coalesce(sum(dl.ordered_pcs), 0)::int as ordered_pcs, coalesce(sum(dl.delivered_pcs), 0)::int as delivered_pcs
         from trip_deliveries d join trip_delivery_lines dl on dl.delivery_id = d.id where d.confirmed_at >= now() - interval '30 days'`),
    db.query(
      `select (select count(*) from returns where created_at >= now() - interval '30 days' and kind <> 'WRITE_OFF')::int as returns_30d,
              (select count(*) from credit_notes where status = 'POSTED' and issued_at >= now() - interval '30 days')::int as credit_notes_30d`),
    db.query(
      `select c.id, c.name, sum(i.total - i.credited)::float8 as amount
         from invoices i join customers c on c.id = i.customer_id
        where i.status <> 'VOID' and i.issued_at >= date_trunc('month', now())
        group by c.id, c.name order by amount desc limit 5`),
  ]);

  const buckets: Record<string, { amount: number; invoices: number }> = {
    current: { amount: 0, invoices: 0 }, d1_30: { amount: 0, invoices: 0 }, d31_60: { amount: 0, invoices: 0 },
    d61_90: { amount: 0, invoices: 0 }, d90_plus: { amount: 0, invoices: 0 },
  };
  for (const a of aging) buckets[a.bucket] = { amount: a.amount, invoices: a.invoices };

  return {
    sales: { ...money, net_invoiced_mtd: money.invoiced_mtd - money.credited_mtd },
    aging: buckets,
    trips_today: Object.fromEntries(tripRows.map((r) => [r.status, r.n])),
    orders,
    stock,
    fulfilment: { ...fulfil, rate: fulfil.ordered_pcs > 0 ? fulfil.delivered_pcs / fulfil.ordered_pcs : null },
    returns: returnsRow,
    top_customers: top,
  };
}
