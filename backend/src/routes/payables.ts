import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { isoDate, money, opt, uuid } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { createBill, payBills, voidApPayment, voidBill } from "../services/payables";

/** Accounts payable: supplier bills and the payments made against them. */
export const payablesRouter = Router();
uuidParams(payablesRouter, "id");
payablesRouter.use(requireAuth, requireRole("finance", "management", "procurement"));
const write = requireRole("finance");
const dateOrNull = z.union([isoDate, z.literal("")]).nullish().transform((v) => v || null);

payablesRouter.get("/bills", wrap(async (req, res) => {
  const q = z.object({ status: z.enum(["OPEN", "PARTIAL", "PAID", "VOID", "UNPAID"]).optional(), supplierId: uuid.optional(), search: z.string().trim().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }).parse(req.query);
  const p = [q.status === "UNPAID" ? null : q.status ?? null, q.status === "UNPAID", q.supplierId ?? null, q.search ? `%${q.search}%` : null];
  const where = `($1::text is null or b.status = $1) and (not $2::boolean or b.status in ('OPEN','PARTIAL')) and ($3::uuid is null or b.supplier_id = $3)
     and ($4::text is null or b.bill_no ilike $4 or s.name ilike $4 or b.supplier_ref ilike $4)`;
  const items = await query(
    `select b.id, b.bill_no, b.supplier_ref, b.bill_date::text as bill_date, b.due_date::text as due_date, b.description, b.source_type, b.status, s.id as supplier_id, s.name as supplier_name,
            b.gross::float8 as gross, b.vat_amount::float8 as vat_amount, b.net_amount::float8 as net_amount, b.paid::float8 as paid, (b.gross - b.paid)::float8 as balance, b.atc
       from ap_bills b join suppliers s on s.id = b.supplier_id where ${where} order by b.bill_date desc, b.bill_no desc limit $5 offset $6`, [...p, q.limit, q.offset]);
  const [t] = await query(`select count(*)::int as total, coalesce(sum(b.gross - b.paid) filter (where b.status in ('OPEN','PARTIAL')),0)::float8 as open_balance from ap_bills b join suppliers s on s.id = b.supplier_id where ${where}`, p);
  res.json({ items, total: t.total, open_balance: t.open_balance });
}));

payablesRouter.get("/bills/:id", wrap(async (req, res) => {
  const [bill] = await query(
    `select b.*, b.bill_date::text as bill_date, b.due_date::text as due_date, b.gross::float8 as gross, b.vat_amount::float8 as vat_amount, b.net_amount::float8 as net_amount, b.paid::float8 as paid,
            s.name as supplier_name, s.tin as supplier_tin from ap_bills b join suppliers s on s.id = b.supplier_id where b.id = $1`, [req.params.id]);
  if (!bill) throw new AppError(404, "Bill not found");
  const lines = await query("select a.code, a.name as account_name, l.description, l.amount::float8 as amount from ap_bill_lines l join accounts a on a.id = l.account_id where l.bill_id = $1", [req.params.id]);
  const payments = await query(
    `select p.payment_no, p.paid_date::text as paid_date, p.status, al.amount::float8 as amount from ap_payment_allocations al join ap_payments p on p.id = al.payment_id where al.bill_id = $1 order by p.created_at`, [req.params.id]);
  res.json({ bill, lines, payments });
}));

payablesRouter.post("/bills", write, wrap(async (req, res) => {
  const b = z.object({
    supplierId: uuid, supplierRef: opt(60), billDate: isoDate, dueDate: dateOrNull, description: opt(200), claimVat: z.boolean().default(false), atc: opt(20),
    lines: z.array(z.object({ accountId: uuid, description: opt(120), amount: money })).min(1, "Add at least one line").max(50),
  }).parse(req.body);
  const out = await withTx((c) => createBill(c, req.user!, b));
  res.status(201).json(out);
}));

payablesRouter.post("/bills/:id/void", write, wrap(async (req, res) => {
  const b = z.object({ reason: z.string().trim().min(3, "Give a reason").max(200) }).parse(req.body);
  await withTx((c) => voidBill(c, req.user!, req.params.id, b.reason));
  res.json({ ok: true });
}));

payablesRouter.get("/payments", wrap(async (req, res) => {
  const items = await query(
    `select p.id, p.payment_no, p.paid_date::text as paid_date, p.method, p.reference_no, p.amount::float8 as amount, p.withheld_amount::float8 as withheld_amount, p.atc, p.status, s.name as supplier_name
       from ap_payments p join suppliers s on s.id = p.supplier_id order by p.created_at desc limit 100`);
  res.json({ items });
}));

payablesRouter.post("/payments", write, wrap(async (req, res) => {
  const b = z.object({
    supplierId: uuid, method: z.enum(["CASH", "CHEQUE", "BANK_TRANSFER"]), referenceNo: opt(60), paidDate: dateOrNull, notes: opt(300), atc: opt(20), withheldAmount: z.coerce.number({ invalid_type_error: "Enter an amount" }).min(0).max(1_000_000_000).default(0),
    allocations: z.array(z.object({ billId: uuid, amount: money })).min(1, "Choose at least one bill to pay").max(100),
  }).parse(req.body);
  const out = await withTx((c) => payBills(c, req.user!, b));
  res.status(201).json(out);
}));

payablesRouter.post("/payments/:id/void", write, wrap(async (req, res) => {
  const b = z.object({ reason: z.string().trim().min(3, "Give a reason").max(200) }).parse(req.body);
  await withTx((c) => voidApPayment(c, req.user!, req.params.id, b.reason));
  res.json({ ok: true });
}));
