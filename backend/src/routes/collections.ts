import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { recordPayment, voidPayment } from "../services/collections";

export const collectionsRouter = Router();
uuidParams(collectionsRouter, "id", "customerId");
collectionsRouter.use(requireAuth, requireRole("finance", "management", "sales", "logistics"));

const collect = requireRole("finance", "logistics"); // cashier and route collectors (admin always passes)
const voider = requireRole("finance");

const uuid = z.string().uuid();
const opt = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);
const optId = z.string().uuid().nullish().or(z.literal("")).transform((v) => v || null);
const money = z.coerce.number({ invalid_type_error: "Enter an amount" })
  .positive("Enter an amount greater than 0").max(1_000_000_000)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Use at most 2 decimals");
const r2 = (n: number) => Math.round(n * 100) / 100;

// ---- Receivables ------------------------------------------------------------------

// Every customer with an unpaid balance, aged by days past due. An invoice with no due date is due on issue.
collectionsRouter.get("/receivables", wrap(async (_req, res) => {
  const items = await query(
    `with ar as (
       select i.customer_id, (i.total - i.paid - i.credited) as bal,
              (current_date - coalesce(i.due_date, i.issued_at::date)) as overdue
         from invoices i where i.status in ('OPEN','PARTIAL'))
     select c.id as customer_id, c.code, c.name, c.area, c.credit_limit::float8 as credit_limit,
            count(*)::int as open_invoices, sum(ar.bal)::float8 as balance,
            coalesce(sum(ar.bal) filter (where ar.overdue <= 0), 0)::float8 as current_amt,
            coalesce(sum(ar.bal) filter (where ar.overdue between 1 and 30), 0)::float8 as d1_30,
            coalesce(sum(ar.bal) filter (where ar.overdue between 31 and 60), 0)::float8 as d31_60,
            coalesce(sum(ar.bal) filter (where ar.overdue between 61 and 90), 0)::float8 as d61_90,
            coalesce(sum(ar.bal) filter (where ar.overdue > 90), 0)::float8 as d90_plus
       from ar join customers c on c.id = ar.customer_id
      group by c.id order by sum(ar.bal) desc, c.name`);
  res.json({ items });
}));

// One customer's open invoices (oldest due first) and recent payments.
collectionsRouter.get("/receivables/:customerId", wrap(async (req, res) => {
  const id = uuid.parse(req.params.customerId);
  const [customer] = await query(
    `select id, code, name, area, payment_terms, credit_limit::float8 as credit_limit from customers where id = $1`, [id]);
  if (!customer) throw new AppError(404, "Customer not found");
  const invoices = await query(
    `select i.id, i.invoice_no, o.so_no, i.status, i.total::float8 as total, i.paid::float8 as paid, i.credited::float8 as credited,
            (i.total - i.paid - i.credited)::float8 as balance, i.issued_at, i.due_date,
            (current_date - coalesce(i.due_date, i.issued_at::date))::int as days_overdue
       from invoices i left join sales_orders o on o.id = i.so_id
      where i.customer_id = $1 and i.status in ('OPEN','PARTIAL')
      order by coalesce(i.due_date, i.issued_at::date), i.issued_at`, [id]);
  const payments = await query(
    `select id, receipt_no, method, amount::float8 as amount, received_date, status
       from payments where customer_id = $1 order by created_at desc limit 10`, [id]);
  res.json({ customer, invoices, payments, balance: r2(invoices.reduce((s, i) => s + i.balance, 0)) });
}));

// ---- Payments ---------------------------------------------------------------------

collectionsRouter.get("/payments", wrap(async (req, res) => {
  const q = z.object({
    status: z.enum(["POSTED", "VOID"]).optional(),
    method: z.enum(["CASH", "CHEQUE", "BANK_TRANSFER"]).optional(),
    search: z.string().trim().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }).parse(req.query);
  const params = [q.status ?? null, q.method ?? null, q.search ? `%${q.search}%` : null];
  const where = `($1::text is null or p.status = $1) and ($2::text is null or p.method = $2)
                 and ($3::text is null or p.receipt_no ilike $3 or c.name ilike $3 or p.reference_no ilike $3)`;
  const items = await query(
    `select p.id, p.receipt_no, p.method, p.amount::float8 as amount, p.status, p.received_date, p.reference_no,
            c.name as customer_name, t.trip_no, u.name as received_by_name,
            (select count(*) from payment_allocations a where a.payment_id = p.id)::int as invoice_count
       from payments p join customers c on c.id = p.customer_id join users u on u.id = p.received_by
       left join trips t on t.id = p.trip_id
      where ${where} order by p.created_at desc limit $4 offset $5`, [...params, q.limit, q.offset]);
  const [{ total }] = await query(
    `select count(*)::int as total from payments p join customers c on c.id = p.customer_id where ${where}`, params);
  res.json({ items, total });
}));

collectionsRouter.get("/payments/:id", wrap(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const [payment] = await query(
    `select p.id, p.receipt_no, p.method, p.amount::float8 as amount, p.status, p.received_date, p.reference_no, p.notes,
            p.created_at, p.void_reason, p.voided_at, c.id as customer_id, c.name as customer_name,
            t.id as trip_id, t.trip_no, u.name as received_by_name, vu.name as voided_by_name
       from payments p join customers c on c.id = p.customer_id join users u on u.id = p.received_by
       left join trips t on t.id = p.trip_id left join users vu on vu.id = p.voided_by
      where p.id = $1`, [id]);
  if (!payment) throw new AppError(404, "Payment not found");
  const allocations = await query(
    `select a.id, a.amount::float8 as amount, i.id as invoice_id, i.invoice_no, i.status as invoice_status,
            i.total::float8 as invoice_total
       from payment_allocations a join invoices i on i.id = a.invoice_id
      where a.payment_id = $1 order by i.invoice_no`, [id]);
  res.json({ payment, allocations });
}));

const paymentBody = z.object({
  customerId: uuid,
  method: z.enum(["CASH", "CHEQUE", "BANK_TRANSFER"]),
  amount: money,
  referenceNo: opt(60),
  receivedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("")).transform((v) => v || null),
  tripId: optId,
  notes: opt(300),
  withheldAmount: z.coerce.number({ invalid_type_error: "Enter an amount" }).min(0).max(1_000_000_000).default(0),
  withheldAtc: opt(20),
  cert2307No: opt(40),
  allocations: z.array(z.object({ invoiceId: uuid, amount: money }))
    .min(1, "Apply the payment to at least one invoice").max(200),
});

collectionsRouter.post("/payments", collect, wrap(async (req, res) => {
  const b = paymentBody.parse(req.body);
  const out = await withTx((c) => recordPayment(c, req.user!.id, b));
  res.status(201).json(out);
}));

collectionsRouter.post("/payments/:id/void", voider, wrap(async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(3, "Give a reason for voiding").max(300) }).parse(req.body);
  const out = await withTx((c) => voidPayment(c, uuid.parse(req.params.id), req.user!.id, reason));
  res.json(out);
}));
