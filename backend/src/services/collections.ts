import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { postPaymentGL, voidPaymentGL } from "./ledger";

export type PayMethod = "CASH" | "CHEQUE" | "BANK_TRANSFER";

const cents = (n: number) => Math.round(n * 100);
const fmt = (c: number) => (c / 100).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface PaymentInput {
  customerId: string;
  method: PayMethod;
  amount: number;
  referenceNo: string | null;
  receivedDate: string | null;
  tripId: string | null;
  notes: string | null;
  /** Tax the customer withheld and will certify on BIR 2307. The cash received is amount minus this. */
  withheldAmount?: number;
  withheldAtc?: string | null;
  cert2307No?: string | null;
  allocations: { invoiceId: string; amount: number }[];
}

/**
 * An invoice's paid and credited amounts and its status always follow from its records:
 * allocations on POSTED payments and POSTED credit notes.
 */
export async function refreshInvoice(c: PoolClient, invoiceId: string) {
  await c.query(
    `with s as (
       select coalesce((select sum(a.amount) from payment_allocations a join payments p on p.id = a.payment_id
                         where a.invoice_id = $1 and p.status = 'POSTED'), 0) as paid,
              coalesce((select sum(n.amount) from credit_notes n where n.invoice_id = $1 and n.status = 'POSTED'), 0) as credited)
     update invoices i set paid = s.paid, credited = s.credited,
            status = case when s.paid + s.credited = 0 then 'OPEN'
                          when s.paid + s.credited >= i.total then (case when s.paid = 0 then 'CREDITED' else 'PAID' end)
                          else 'PARTIAL' end
       from s where i.id = $1 and i.status <> 'VOID'`, [invoiceId]);
}

/** Records a payment and applies it to invoices. Must run inside a transaction. */
export async function recordPayment(c: PoolClient, userId: string, i: PaymentInput) {
  const { rows: [cu] } = await c.query("select id from customers where id = $1", [i.customerId]);
  if (!cu) throw new AppError(404, "Customer not found");
  if (i.method !== "CASH" && !i.referenceNo) {
    throw new AppError(400, i.method === "CHEQUE" ? "Enter the cheque number" : "Enter the bank transfer reference");
  }
  if (i.receivedDate) {
    const { rows: [d] } = await c.query("select $1::date > (now() at time zone 'Asia/Manila')::date as future", [i.receivedDate]);
    if (d.future) throw new AppError(400, "The payment date can't be in the future");
  }
  if (i.tripId) {
    const { rows: [t] } = await c.query("select id, trip_no, status from trips where id = $1", [i.tripId]);
    if (!t) throw new AppError(404, "Trip not found");
    if (t.status === "COMPLETED") throw new AppError(409, `${t.trip_no} is already reconciled and closed. Record the payment without a trip`);
  }

  const ids = i.allocations.map((a) => a.invoiceId);
  if (new Set(ids).size !== ids.length) throw new AppError(400, "An invoice can only appear once on a payment");

  const { rows: invs } = await c.query(
    `select id, invoice_no, customer_id, status,
            round(total * 100)::float8 as total_c, round(paid * 100)::float8 as paid_c,
            round(credited * 100)::float8 as credited_c
       from invoices where id = any($1::uuid[]) order by id for update`, [ids]);

  for (const a of i.allocations) {
    const inv = invs.find((x) => x.id === a.invoiceId);
    if (!inv) throw new AppError(404, "An invoice no longer exists");
    if (inv.customer_id !== i.customerId) throw new AppError(409, `${inv.invoice_no} belongs to another customer`);
    if (inv.status !== "OPEN" && inv.status !== "PARTIAL") {
      throw new AppError(409, `${inv.invoice_no} is ${String(inv.status).toLowerCase()} and can't take a payment`);
    }
    const balance = inv.total_c - inv.paid_c - inv.credited_c;
    if (cents(a.amount) > balance) {
      throw new AppError(409, `${inv.invoice_no}: ₱${fmt(cents(a.amount))} is more than the balance of ₱${fmt(balance)}`);
    }
  }

  const applied = i.allocations.reduce((s, a) => s + cents(a.amount), 0);
  const total = cents(i.amount);
  const withheld = cents(i.withheldAmount ?? 0);
  if (withheld < 0 || withheld >= total) throw new AppError(400, "The tax withheld must be less than the payment");
  if (withheld > 0 && !i.withheldAtc) throw new AppError(400, "Choose the ATC (tax code) shown on the BIR 2307");
  if (applied !== total) {
    throw new AppError(400, `The amounts applied (₱${fmt(applied)}) must equal the payment (₱${fmt(total)})`);
  }

  const { rows: [p] } = await c.query(
    `insert into payments (customer_id, method, amount, reference_no, received_date, trip_id, notes, received_by, withheld_amount, withheld_atc, cert_2307_no)
     values ($1,$2,$3,$4, coalesce($5::date, (now() at time zone 'Asia/Manila')::date), $6,$7,$8,$9,$10,$11) returning id, receipt_no`,
    [i.customerId, i.method, (total / 100).toFixed(2), i.referenceNo, i.receivedDate, i.tripId, i.notes, userId,
     (withheld / 100).toFixed(2), withheld > 0 ? i.withheldAtc ?? null : null, withheld > 0 ? i.cert2307No ?? null : null]);

  for (const a of i.allocations) {
    await c.query(
      "insert into payment_allocations (payment_id, invoice_id, amount) values ($1,$2,$3)",
      [p.id, a.invoiceId, (cents(a.amount) / 100).toFixed(2)]);
    await refreshInvoice(c, a.invoiceId);
  }
  await postPaymentGL(c, p.id, userId);
  return { id: p.id as string, receipt_no: p.receipt_no as string };
}

/** Voids a payment and reopens the invoices it had settled. History is kept. */
export async function voidPayment(c: PoolClient, paymentId: string, userId: string, reason: string) {
  const { rows: [p] } = await c.query("select id, receipt_no, status from payments where id = $1 for update", [paymentId]);
  if (!p) throw new AppError(404, "Payment not found");
  if (p.status !== "POSTED") throw new AppError(409, "This payment is already void");
  const { rows: [closed] } = await c.query(
    `select t.trip_no from payments y join trip_reconciliations r on r.trip_id = y.trip_id and r.status = 'CLOSED'
       join trips t on t.id = y.trip_id where y.id = $1`, [paymentId]);
  if (closed) throw new AppError(409, `${p.receipt_no} was reconciled with ${closed.trip_no}. Record a correction instead of voiding it`);
  await c.query(
    "update payments set status = 'VOID', void_reason = $2, voided_by = $3, voided_at = now() where id = $1",
    [paymentId, reason, userId]);
  const { rows } = await c.query("select invoice_id from payment_allocations where payment_id = $1 order by invoice_id", [paymentId]);
  for (const r of rows) await refreshInvoice(c, r.invoice_id);
  await voidPaymentGL(c, paymentId, userId, reason);
  return { id: p.id as string, receipt_no: p.receipt_no as string };
}
