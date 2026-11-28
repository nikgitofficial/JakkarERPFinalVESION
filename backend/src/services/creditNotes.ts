import { postCreditNoteGL, voidCreditNoteGL } from "./ledger";
import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { centsToString, fmtPeso, toCents } from "../lib/money";
import { Unit, pcsPerUnit } from "../lib/units";
import { audit } from "./audit";
import { refreshInvoice } from "./collections";

type User = { id: string; name: string };

export interface CreditNoteInput {
  invoiceId: string;
  reason: string;
  returnId: string | null;
  /** Credit for goods: the amount follows from the invoice price. */
  lines: { invoiceLineId: string; unit: Unit; qty: number }[];
  /** Credit for anything else (price correction, goodwill). Used only when there are no lines. */
  amount: number | null;
}

/**
 * Reduces what a customer owes on one invoice. Never more than the open balance (total - paid - credited).
 * Must run inside a transaction.
 */
export async function createCreditNote(c: PoolClient, user: User, input: CreditNoteInput) {
  const hasLines = input.lines.length > 0;
  if (hasLines && input.amount != null) throw new AppError(400, "Give either product lines or an amount, not both");
  if (!hasLines && (input.amount == null || input.amount <= 0)) throw new AppError(400, "Add product lines or enter an amount");

  const { rows: [inv] } = await c.query(
    `select id, invoice_no, customer_id, status,
            round(total * 100)::float8 as total_c, round(paid * 100)::float8 as paid_c, round(credited * 100)::float8 as credited_c
       from invoices where id = $1 for update`, [input.invoiceId]);
  if (!inv) throw new AppError(404, "Invoice not found");
  if (inv.status === "VOID") throw new AppError(409, `${inv.invoice_no} is void`);
  const balance = inv.total_c - inv.paid_c - inv.credited_c;
  if (balance <= 0) throw new AppError(409, `${inv.invoice_no} has no open balance to credit`);

  if (input.returnId) {
    const { rows: [r] } = await c.query("select kind, invoice_id from returns where id = $1", [input.returnId]);
    if (!r) throw new AppError(404, "The linked return no longer exists");
    if (r.kind !== "CUSTOMER_RETURN" || r.invoice_id !== inv.id) {
      throw new AppError(409, `That return isn't a customer return on ${inv.invoice_no}`);
    }
  }

  let totalCents = 0;
  const prepared: { invoiceLineId: string; productId: string; unit: Unit; qty: number; pcs: number; cents: number }[] = [];

  if (hasLines) {
    const { rows: invLines } = await c.query(
      `select l.id, l.product_id, l.qty_pcs, round(l.amount * 100)::float8 as amount_c, p.sku, p.pcs_per_pack, p.packs_per_box,
              coalesce((select sum(cl.qty_pcs) from credit_note_lines cl join credit_notes n on n.id = cl.credit_note_id
                         where cl.invoice_line_id = l.id and n.status = 'POSTED'), 0)::int as credited_pcs
         from invoice_lines l join products p on p.id = l.product_id where l.invoice_id = $1`, [inv.id]);
    const byId = new Map<string, any>(invLines.map((l: any) => [l.id as string, l] as [string, any]));

    const perLine = new Map<string, number>();
    for (const l of input.lines) {
      const il = byId.get(l.invoiceLineId);
      if (!il) throw new AppError(400, `A product on this credit note isn't on ${inv.invoice_no}`);
      const pcs = l.qty * pcsPerUnit(il, l.unit);
      perLine.set(il.id, (perLine.get(il.id) ?? 0) + pcs);
      // Credit is a share of the invoice line's amount, so the last PCS never leaves a rounding remainder.
      const cents = Math.round((il.amount_c * pcs) / il.qty_pcs);
      prepared.push({ invoiceLineId: il.id, productId: il.product_id, unit: l.unit, qty: l.qty, pcs, cents });
    }
    for (const [lineId, pcs] of perLine) {
      const il = byId.get(lineId);
      const left = il.qty_pcs - il.credited_pcs;
      if (pcs > left) throw new AppError(409, `${il.sku}: ${pcs} PCS entered but only ${left} PCS can still be credited`);
    }
    totalCents = prepared.reduce((s, p) => s + p.cents, 0);
  } else {
    totalCents = toCents(input.amount);
  }

  if (totalCents <= 0) throw new AppError(400, "The credit works out to nothing");
  if (totalCents > balance) {
    throw new AppError(409, `${inv.invoice_no}: a credit of ${fmtPeso(totalCents)} is more than the open balance of ${fmtPeso(balance)}`);
  }

  const { rows: [note] } = await c.query(
    `insert into credit_notes (invoice_id, customer_id, return_id, reason, amount, issued_by)
     values ($1,$2,$3,$4,$5,$6) returning id, credit_no`,
    [inv.id, inv.customer_id, input.returnId, input.reason, centsToString(totalCents), user.id]);
  for (const p of prepared) {
    await c.query(
      `insert into credit_note_lines (credit_note_id, invoice_line_id, product_id, unit, qty, qty_pcs, amount)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [note.id, p.invoiceLineId, p.productId, p.unit, p.qty, p.pcs, centsToString(p.cents)]);
  }
  await refreshInvoice(c, inv.id);
  await postCreditNoteGL(c, note.id, user.id);
  await audit(c, { user, action: "credit_note.create", entityType: "credit_note", entityId: note.id,
    summary: `${note.credit_no} for ${fmtPeso(totalCents)} on ${inv.invoice_no}`,
    data: { invoiceId: inv.id, amount: centsToString(totalCents), reason: input.reason, returnId: input.returnId } });
  return { id: note.id as string, credit_no: note.credit_no as string, invoice_id: inv.id as string, amount: totalCents / 100 };
}

/** Cancels a credit note and reopens the balance on its invoice. The note stays on record. */
export async function voidCreditNote(c: PoolClient, user: User, id: string, reason: string) {
  const { rows: [n] } = await c.query(
    "select id, credit_no, invoice_id, status, amount::float8 as amount from credit_notes where id = $1 for update", [id]);
  if (!n) throw new AppError(404, "Credit note not found");
  if (n.status !== "POSTED") throw new AppError(409, `${n.credit_no} is already void`);
  await c.query("select 1 from invoices where id = $1 for update", [n.invoice_id]);
  await c.query(
    "update credit_notes set status = 'VOID', void_reason = $2, voided_by = $3, voided_at = now() where id = $1",
    [id, reason, user.id]);
  await refreshInvoice(c, n.invoice_id);
  await voidCreditNoteGL(c, id, user.id, reason);
  await audit(c, { user, action: "credit_note.void", entityType: "credit_note", entityId: id,
    summary: `${n.credit_no} voided`, data: { reason, amount: n.amount } });
  return { id: n.id as string, credit_no: n.credit_no as string };
}
