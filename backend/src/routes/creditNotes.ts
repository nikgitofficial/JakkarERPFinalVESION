import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { likeTerm, money, pagination, reason, unit, uuid, qty } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { createCreditNote, voidCreditNote } from "../services/creditNotes";

export const creditNotesRouter = Router();
uuidParams(creditNotesRouter, "id", "invoiceId");
creditNotesRouter.use(requireAuth, requireRole("finance", "management", "sales", "logistics"));
const issuer = requireRole("finance"); // admin always passes

creditNotesRouter.get("/", wrap(async (req, res) => {
  const q = z.object({
    status: z.enum(["POSTED", "VOID"]).optional(),
    search: z.string().trim().max(60).optional(),
    ...pagination(20),
  }).parse(req.query);
  const params = [q.status ?? null, likeTerm(q.search)];
  const where = `($1::text is null or n.status = $1)
    and ($2::text is null or n.credit_no ilike $2 escape '\\' or i.invoice_no ilike $2 escape '\\' or c.name ilike $2 escape '\\')`;
  const from = `from credit_notes n join invoices i on i.id = n.invoice_id join customers c on c.id = n.customer_id`;
  const items = await query(
    `select n.id, n.credit_no, n.status, n.amount::float8 as amount, n.reason, n.issued_at, i.invoice_no, c.name as customer_name
       ${from} where ${where} order by n.issued_at desc limit $3 offset $4`, [...params, q.limit, q.offset]);
  const [{ total }] = await query(`select count(*)::int as total ${from} where ${where}`, params);
  res.json({ items, total });
}));

// What can still be credited on an invoice, for the form.
creditNotesRouter.get("/invoice-lines/:invoiceId", wrap(async (req, res) => {
  const [invoice] = await query(
    `select i.id, i.invoice_no, i.status, i.total::float8 as total, i.paid::float8 as paid, i.credited::float8 as credited,
            (i.total - i.paid - i.credited)::float8 as balance, c.name as customer_name
       from invoices i join customers c on c.id = i.customer_id where i.id = $1`, [req.params.invoiceId]);
  if (!invoice) throw new AppError(404, "Invoice not found");
  const items = await query(
    `select l.id as invoice_line_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, l.qty_pcs, l.amount::float8 as amount,
            (l.qty_pcs - coalesce((select sum(cl.qty_pcs) from credit_note_lines cl join credit_notes n on n.id = cl.credit_note_id
                                    where cl.invoice_line_id = l.id and n.status = 'POSTED'), 0))::int as creditable_pcs,
            coalesce((select sum(rl.qty_pcs) from return_lines rl join returns r on r.id = rl.return_id
                       where rl.invoice_line_id = l.id and r.kind = 'CUSTOMER_RETURN'), 0)::int as returned_pcs
       from invoice_lines l join products p on p.id = l.product_id where l.invoice_id = $1 order by p.name`, [req.params.invoiceId]);
  const returns = await query(
    "select id, return_no from returns where invoice_id = $1 and kind = 'CUSTOMER_RETURN' order by created_at desc", [req.params.invoiceId]);
  res.json({ invoice, items, returns });
}));

creditNotesRouter.get("/:id", wrap(async (req, res) => {
  const [note] = await query(
    `select n.id, n.credit_no, n.status, n.amount::float8 as amount, n.reason, n.issued_at, n.void_reason, n.voided_at,
            i.id as invoice_id, i.invoice_no, i.total::float8 as invoice_total, c.id as customer_id, c.name as customer_name,
            u.name as issued_by_name, vu.name as voided_by_name, r.id as return_id, r.return_no
       from credit_notes n join invoices i on i.id = n.invoice_id join customers c on c.id = n.customer_id
       join users u on u.id = n.issued_by left join users vu on vu.id = n.voided_by left join returns r on r.id = n.return_id
      where n.id = $1`, [req.params.id]);
  if (!note) throw new AppError(404, "Credit note not found");
  const lines = await query(
    `select p.sku, p.name, l.unit, l.qty, l.qty_pcs, l.amount::float8 as amount
       from credit_note_lines l join products p on p.id = l.product_id where l.credit_note_id = $1 order by p.name`, [req.params.id]);
  res.json({ note, lines });
}));

creditNotesRouter.post("/", issuer, wrap(async (req, res) => {
  const b = z.object({
    invoiceId: uuid,
    reason: reason("Give a reason for the credit"),
    returnId: uuid.nullish().transform((v) => v || null),
    lines: z.array(z.object({ invoiceLineId: uuid, unit, qty })).max(200).default([]),
    amount: money.nullish().transform((v) => v ?? null),
  }).parse(req.body);
  const out = await withTx((c) => createCreditNote(c, req.user!, b));
  res.status(201).json(out);
}));

creditNotesRouter.post("/:id/void", issuer, wrap(async (req, res) => {
  const { reason: why } = z.object({ reason: reason("Give a reason for voiding", 300) }).parse(req.body);
  const out = await withTx((c) => voidCreditNote(c, req.user!, req.params.id, why));
  res.json(out);
}));
