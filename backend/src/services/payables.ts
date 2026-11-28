import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { toCents } from "../lib/money";
import { audit } from "./audit";
import { ACCT, getSettings, phToday, postJournal, reverseSource } from "./ledger";

type User = { id: string; name: string };
const CONTROL = new Set(["1100", "1110", "1120", "2000", "2100", "2200", "3100", "3200"]);

export interface BillInput {
  supplierId: string; supplierRef?: string | null; billDate: string; dueDate?: string | null; description?: string | null;
  claimVat: boolean; atc?: string | null; lines: { accountId: string; description?: string | null; amount: number }[];
}

/** A supplier bill for something that isn't stock (rent, fuel, repairs, professional fees ...). */
export async function createBill(c: PoolClient, user: User, i: BillInput) {
  const settings = await getSettings(c);
  const { rows: [s] } = await c.query("select id, name, is_active, vat_type, default_atc from suppliers where id = $1", [i.supplierId]);
  if (!s) throw new AppError(404, "Supplier not found");
  if (!s.is_active) throw new AppError(409, "That supplier is inactive");
  const { rows: accts } = await c.query("select id, code, type, is_active, name from accounts where id = any($1)", [i.lines.map((l) => l.accountId)]);
  const byId = new Map<string, any>(accts.map((a: any) => [a.id as string, a] as [string, any]));
  for (const l of i.lines) {
    const a = byId.get(l.accountId);
    if (!a) throw new AppError(400, "A line uses an account that doesn't exist");
    if (!a.is_active) throw new AppError(409, `${a.code} ${a.name} is inactive`);
    if (!["ASSET", "EXPENSE", "COGS"].includes(a.type) || CONTROL.has(a.code)) throw new AppError(400, `${a.code} ${a.name} can't be used on a bill. Pick an expense or asset account.`);
  }
  const grossC = i.lines.reduce((t, l) => t + toCents(l.amount), 0);
  if (grossC <= 0) throw new AppError(400, "The bill total must be more than zero");
  const claim = i.claimVat && settings.tax_type === "VAT" && s.vat_type === "VATABLE";
  if (i.claimVat && !claim) throw new AppError(400, "Input VAT can only be claimed from a VAT-registered supplier when your company is VAT-registered");
  const vatC = claim ? Math.round((grossC * settings.vat_rate_n) / (100 + settings.vat_rate_n)) : 0;
  const netC = grossC - vatC;
  if (i.atc) {
    const { rows: [a] } = await c.query("select 1 from atc_codes where code = $1 and is_active", [i.atc]);
    if (!a) throw new AppError(400, `ATC ${i.atc} isn't an active tax code`);
  }
  const { rows: [bill] } = await c.query(
    `insert into ap_bills (supplier_id, supplier_ref, bill_date, due_date, description, source_type, vat_type, gross, vat_amount, net_amount, atc, created_by)
     values ($1,$2,$3,$4,$5,'MANUAL',$6,$7,$8,$9,$10,$11) returning id, bill_no`,
    [s.id, i.supplierRef ?? null, i.billDate, i.dueDate ?? null, i.description ?? null, claim ? "VATABLE" : (s.vat_type === "VATABLE" ? "NON_VAT" : s.vat_type), grossC / 100, vatC / 100, netC / 100, i.atc ?? s.default_atc ?? null, user.id]);

  // spread the VAT across the lines so each expense is booked net
  let netLeft = netC;
  const jl: any[] = [];
  i.lines.forEach((l, idx) => {
    const lc = toCents(l.amount);
    const net = idx === i.lines.length - 1 ? netLeft : Math.round((lc * netC) / grossC);
    netLeft -= net;
    jl.push({ account: byId.get(l.accountId).code, debit: net / 100, memo: l.description ?? undefined });
  });
  for (const l of i.lines) await c.query("insert into ap_bill_lines (bill_id, account_id, description, amount) values ($1,$2,$3,$4)", [bill.id, l.accountId, l.description ?? null, l.amount]);
  await postJournal(c, {
    date: i.billDate, description: `Bill ${bill.bill_no} - ${s.name}${i.description ? `: ${i.description}` : ""}`, reference: i.supplierRef ?? bill.bill_no, sourceType: "BILL", sourceId: bill.id, userId: user.id,
    lines: [...jl, { account: ACCT.INPUT_VAT, debit: vatC / 100 }, { account: ACCT.AP, credit: grossC / 100, party: { type: "SUPPLIER", id: s.id } }],
  });
  await audit(c, { user, action: "bill.create", entityType: "ap_bill", entityId: bill.id, summary: `${bill.bill_no} for ${s.name}`, data: { gross: grossC / 100 } });
  return bill as { id: string; bill_no: string };
}

export async function voidBill(c: PoolClient, user: User, billId: string, reason: string) {
  const { rows: [b] } = await c.query("select * from ap_bills where id = $1 for update", [billId]);
  if (!b) throw new AppError(404, "Bill not found");
  if (b.status === "VOID") throw new AppError(409, `${b.bill_no} is already void`);
  if (b.source_type !== "MANUAL") throw new AppError(409, `${b.bill_no} came from goods received. Return the goods to the supplier instead of voiding the bill.`);
  if (Number(b.paid) > 0) throw new AppError(409, `${b.bill_no} has payments. Void those first.`);
  await c.query("update ap_bills set status = 'VOID', void_reason = $2 where id = $1", [billId, reason]);
  await reverseSource(c, "BILL", billId, user.id, reason);
  await audit(c, { user, action: "bill.void", entityType: "ap_bill", entityId: billId, summary: `${b.bill_no} voided`, data: { reason } });
}

export interface ApPaymentInput {
  supplierId: string; method: "CASH" | "CHEQUE" | "BANK_TRANSFER"; referenceNo?: string | null; paidDate?: string | null; notes?: string | null;
  atc?: string | null; withheldAmount: number; allocations: { billId: string; amount: number }[];
}

/** Pays one or more bills. Withholding tax, if any, is held back from the cash and booked as EWT payable. */
export async function payBills(c: PoolClient, user: User, i: ApPaymentInput) {
  if (i.method !== "CASH" && !i.referenceNo) throw new AppError(400, i.method === "CHEQUE" ? "Enter the cheque number" : "Enter the bank transfer reference");
  const ids = i.allocations.map((a) => a.billId);
  if (new Set(ids).size !== ids.length) throw new AppError(400, "A bill can only appear once on a payment");
  const { rows: bills } = await c.query(
    `select id, bill_no, supplier_id, status, round(gross*100)::int as gross_c, round(paid*100)::int as paid_c, round(net_amount*100)::int as net_c from ap_bills where id = any($1) for update`, [ids]);
  const byId = new Map<string, any>(bills.map((b: any) => [b.id as string, b] as [string, any]));
  let totalC = 0, baseC = 0;
  for (const a of i.allocations) {
    const b = byId.get(a.billId);
    if (!b) throw new AppError(404, "A bill on this payment no longer exists");
    if (b.supplier_id !== i.supplierId) throw new AppError(400, `${b.bill_no} belongs to a different supplier`);
    if (b.status === "VOID" || b.status === "PAID") throw new AppError(409, `${b.bill_no} is already ${b.status.toLowerCase()}`);
    const ac = toCents(a.amount);
    if (ac <= 0) throw new AppError(400, "Enter an amount for each bill you are paying");
    if (ac > b.gross_c - b.paid_c) throw new AppError(409, `${b.bill_no}: only ${((b.gross_c - b.paid_c) / 100).toFixed(2)} is still owed`);
    totalC += ac;
    baseC += Math.round((ac * b.net_c) / b.gross_c);   // withholding is computed on the amount before VAT
  }
  const whC = toCents(i.withheldAmount);
  if (whC >= totalC) throw new AppError(400, "The tax withheld must be less than the amount paid");
  let rate = 0;
  if (whC > 0) {
    if (!i.atc) throw new AppError(400, "Choose the ATC (tax code) for the tax you withheld");
    const { rows: [a] } = await c.query("select rate::float8 as rate from atc_codes where code = $1 and is_active", [i.atc]);
    if (!a) throw new AppError(400, `ATC ${i.atc} isn't an active tax code`);
    rate = a.rate;
  }
  const date = i.paidDate ?? await phToday(c);
  const { rows: [pay] } = await c.query(
    `insert into ap_payments (supplier_id, method, amount, withheld_amount, atc, reference_no, paid_date, notes, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id, payment_no`,
    [i.supplierId, i.method, totalC / 100, whC / 100, whC > 0 ? i.atc : null, i.referenceNo ?? null, date, i.notes ?? null, user.id]);
  for (const a of i.allocations) {
    const ac = toCents(a.amount);
    await c.query("insert into ap_payment_allocations (payment_id, bill_id, amount) values ($1,$2,$3)", [pay.id, a.billId, ac / 100]);
    await c.query(
      "update ap_bills set paid = paid + $2, status = case when paid + $2 >= gross then 'PAID' else 'PARTIAL' end where id = $1", [a.billId, ac / 100]);
  }
  const { rows: [sup] } = await c.query("select name from suppliers where id = $1", [i.supplierId]);
  await postJournal(c, {
    date, description: `Payment ${pay.payment_no} to ${sup.name}`, reference: i.referenceNo ?? pay.payment_no, sourceType: "AP_PAYMENT", sourceId: pay.id, userId: user.id,
    lines: [
      { account: ACCT.AP, debit: totalC / 100, party: { type: "SUPPLIER", id: i.supplierId } },
      { account: i.method === "CASH" ? ACCT.CASH : ACCT.BANK, credit: (totalC - whC) / 100 },
      { account: ACCT.EWT_PAYABLE, credit: whC / 100 },
    ],
  });
  if (whC > 0) {
    await c.query(
      `insert into withholding_entries (direction, party_type, party_id, atc, income_payment, rate, amount, entry_date, source_type, source_id)
       values ('WITHHELD_BY_US','SUPPLIER',$1,$2,$3,$4,$5,$6,'AP_PAYMENT',$7)`, [i.supplierId, i.atc, baseC / 100, rate, whC / 100, date, pay.id]);
  }
  await audit(c, { user, action: "ap_payment.create", entityType: "ap_payment", entityId: pay.id, summary: `${pay.payment_no} to ${sup.name}`, data: { amount: totalC / 100, withheld: whC / 100 } });
  return pay as { id: string; payment_no: string };
}

export async function voidApPayment(c: PoolClient, user: User, paymentId: string, reason: string) {
  const { rows: [p] } = await c.query("select * from ap_payments where id = $1 for update", [paymentId]);
  if (!p) throw new AppError(404, "Payment not found");
  if (p.status === "VOID") throw new AppError(409, `${p.payment_no} is already void`);
  if (p.method === "CREDIT") throw new AppError(409, `${p.payment_no} is a vendor credit from a purchase return. The goods already went back, so it can't be voided.`);
  const { rows: allocs } = await c.query("select bill_id, amount from ap_payment_allocations where payment_id = $1", [paymentId]);
  for (const a of allocs) {
    await c.query("update ap_bills set paid = paid - $2, status = case when paid - $2 <= 0 then 'OPEN' else 'PARTIAL' end where id = $1", [a.bill_id, a.amount]);
  }
  await c.query("update ap_payments set status = 'VOID', void_reason = $2 where id = $1", [paymentId, reason]);
  await c.query("update withholding_entries set is_void = true where source_type = 'AP_PAYMENT' and source_id = $1", [paymentId]);
  await reverseSource(c, "AP_PAYMENT", paymentId, user.id, reason);
  await audit(c, { user, action: "ap_payment.void", entityType: "ap_payment", entityId: paymentId, summary: `${p.payment_no} voided`, data: { reason } });
}
