import { Router } from "express";
import { z } from "zod";
import { query } from "../db/pool";
import { wrap } from "../lib/async";
import { DOC_TYPES } from "../lib/docTypes";
import { isoDate } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";
import { dashboard } from "../services/reports";

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

reportsRouter.get("/dashboard", requireRole("management", "finance"), wrap(async (_req, res) => {
  res.json(await dashboard({ query: (t, p) => query(t, p).then((rows) => ({ rows })) }));
}));

const n = (rows: { label: string; value: number }[]) => rows.map((r) => ({ label: r.label, value: Number(r.value) }));

/** The sales charts: invoiced amounts (cancelled invoices left out) by year, month, day, salesman and customer. */
reportsRouter.get("/sales-overview", requireRole("management", "finance", "sales"), wrap(async (_req, res) => {
  const [year, month, day, salesman, customers, dues, deposits, onHand] = await Promise.all([
    query(`select to_char(date_trunc('year', issued_at), 'YYYY') as label, sum(total)::float8 as value from invoices
            where status <> 'VOID' and issued_at >= date_trunc('year', now()) - interval '4 years' group by 1 order by 1`),
    query(`select to_char(date_trunc('month', issued_at), 'Mon YY') as label, sum(total)::float8 as value, date_trunc('month', issued_at) as m from invoices
            where status <> 'VOID' and issued_at >= date_trunc('month', now()) - interval '11 months' group by m order by m`),
    query(`select to_char(d, 'DD') as label, coalesce(sum(i.total), 0)::float8 as value
             from generate_series(date_trunc('month', now())::date, current_date, '1 day') d
             left join invoices i on i.issued_at::date = d and i.status <> 'VOID' group by d order by d`),
    query(`select u.name as label, sum(i.total)::float8 as value from invoices i left join sales_orders o on o.id = i.so_id left join van_remittances vr on vr.id = i.van_remittance_id join users u on u.id = coalesce(o.created_by, vr.created_by)
            where i.status <> 'VOID' and i.issued_at >= date_trunc('month', now()) - interval '11 months' group by u.name order by value desc limit 8`),
    query(`select c.name as label, sum(i.total)::float8 as value from invoices i join customers c on c.id = i.customer_id
            where i.status <> 'VOID' and i.issued_at >= date_trunc('month', now()) - interval '11 months' group by c.name order by value desc limit 8`),
    query(`select doc_no, party, amount::float8 as amount, details->>'due_date' as due_date from documents
            where doc_type in ('trade-purchases','non-trade-purchases') and status = 'APPROVED'
            order by nullif(details->>'due_date','') nulls last, created_at limit 10`),
    query(`select doc_no, party, amount::float8 as amount, doc_date::text as doc_date from documents
            where doc_type = 'deposit' and status in ('APPROVED','POSTED') order by doc_date desc, created_at desc limit 10`),
    query(`select doc_no, party, amount::float8 as amount, details->>'check_no' as check_no from documents
            where doc_type = 'check-on-hand' and status = 'APPROVED' order by doc_date desc limit 10`),
  ]);
  res.json({
    year: n(year), month: n(month), day: n(day), salesman: n(salesman), customers: n(customers),
    vendorDues: dues, deposits, checksOnHand: onHand,
  });
}));

const range = z.object({ from: isoDate.optional(), to: isoDate.optional() });
const finance = requireRole("management", "finance");

reportsRouter.get("/sales-by-customer", finance, wrap(async (req, res) => {
  const r = range.parse(req.query);
  const rows = await query(
    `select c.code, c.name, count(*)::int as invoices, sum(i.total)::float8 as invoiced, sum(i.credited)::float8 as credited, sum(i.paid)::float8 as paid,
            sum(i.total - i.paid - i.credited)::float8 as balance
       from invoices i join customers c on c.id = i.customer_id
      where i.status <> 'VOID' and ($1::date is null or i.issued_at::date >= $1) and ($2::date is null or i.issued_at::date <= $2)
      group by c.id order by invoiced desc`, [r.from ?? null, r.to ?? null]);
  res.json({ rows });
}));

reportsRouter.get("/stock-valuation", finance, wrap(async (_req, res) => {
  const rows = await query(
    `select p.sku, p.name, sum(b.qty_pcs)::int as qty_pcs, (p.cost_price / (p.pcs_per_pack * p.packs_per_box))::float8 as cost_per_pcs,
            (sum(b.qty_pcs) * p.cost_price / (p.pcs_per_pack * p.packs_per_box))::float8 as value
       from stock_balances b join products p on p.id = b.product_id join locations l on l.id = b.location_id
      where l.type = 'WAREHOUSE' group by p.id having sum(b.qty_pcs) <> 0 order by value desc`);
  res.json({ rows });
}));

reportsRouter.get("/document-register", finance, wrap(async (req, res) => {
  const q = range.extend({ type: z.string().optional(), status: z.enum(["DRAFT", "APPROVED", "POSTED", "CANCELLED"]).optional() }).parse(req.query);
  if (q.type && !DOC_TYPES[q.type]) { res.json({ rows: [] }); return; }
  const rows = await query(
    `select d.doc_type, d.doc_no, d.doc_date::text as doc_date, d.status, d.party, d.amount::float8 as amount, u.name as created_by
       from documents d join users u on u.id = d.created_by
      where ($1::text is null or d.doc_type = $1) and ($2::text is null or d.status = $2)
        and ($3::date is null or d.doc_date >= $3) and ($4::date is null or d.doc_date <= $4)
        and d.doc_type <> 'daily-attendance'
      order by d.doc_date desc, d.created_at desc limit 1000`, [q.type ?? null, q.status ?? null, q.from ?? null, q.to ?? null]);
  res.json({ rows: rows.map((r: any) => ({ ...r, doc_type: DOC_TYPES[r.doc_type]?.label ?? r.doc_type })) });
}));
