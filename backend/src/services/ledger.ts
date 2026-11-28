import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { round2, toCents } from "../lib/money";
import { splitGross, type SalesVatType } from "../lib/tax";

/** Account codes the posting engine relies on (seeded by migration 016). */
export const ACCT = {
  CASH: "1000", BANK: "1010", AR: "1100", CWT: "1110", INPUT_VAT: "1120", INVENTORY: "1200",
  AP: "2000", GRNI: "2150", OUTPUT_VAT: "2100", EWT_PAYABLE: "2200",
  RETAINED: "3100", OPENING_EQUITY: "3200",
  SALES: "4000", SALES_RETURNS: "4010",
  COGS: "5000", PPV: "5010", INV_ADJUST: "5020", WRITE_OFF: "5030",
} as const;

export interface JLine { account: string; debit?: number; credit?: number; party?: { type: "CUSTOMER" | "SUPPLIER"; id: string }; memo?: string }
export interface JEntry {
  date: string; description: string; reference?: string | null; sourceType: string; sourceId?: string | null; userId: string | null; lines: JLine[];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Today's date in the Philippines, as YYYY-MM-DD. */
export async function phToday(c: Pick<PoolClient, "query">): Promise<string> {
  const { rows: [r] } = await c.query("select (now() at time zone 'Asia/Manila')::date::text as d");
  return r.d;
}

export async function assertPeriodOpen(c: Pick<PoolClient, "query">, date: string) {
  const { rows: [p] } = await c.query(
    "select 1 from accounting_periods where period_year = extract(year from $1::date) and period_month = extract(month from $1::date) and status = 'CLOSED'", [date]);
  if (p) {
    const d = new Date(`${date}T00:00:00Z`);
    throw new AppError(409, `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} is closed in the books. Ask Finance to reopen it, or use a date in an open period.`);
  }
}

/** Posts one balanced journal entry. Everything the system books goes through here. */
export async function postJournal(c: PoolClient, e: JEntry): Promise<{ id: string; entry_no: string }> {
  const lines = e.lines
    .map((l) => ({ ...l, d: toCents(l.debit), cr: toCents(l.credit) }))
    .filter((l) => l.d > 0 || l.cr > 0);
  if (lines.some((l) => l.d > 0 && l.cr > 0)) throw new AppError(400, "A journal line can't have both a debit and a credit");
  if (lines.length < 2) throw new AppError(400, "A journal entry needs at least two lines");
  const dr = lines.reduce((s, l) => s + l.d, 0), cr = lines.reduce((s, l) => s + l.cr, 0);
  if (dr !== cr) throw new AppError(400, `Debits (${(dr / 100).toFixed(2)}) and credits (${(cr / 100).toFixed(2)}) must be equal`);
  if (dr === 0) throw new AppError(400, "The entry has no amounts");
  await assertPeriodOpen(c, e.date);

  const codes = [...new Set(lines.map((l) => l.account))];
  const { rows: accts } = await c.query("select id, code, name, is_active from accounts where code = any($1)", [codes]);
  const byCode = new Map<string, any>(accts.map((a: any) => [a.code as string, a] as [string, any]));
  for (const code of codes) {
    const a = byCode.get(code);
    if (!a) throw new AppError(400, `Account ${code} doesn't exist`);
    if (!a.is_active) throw new AppError(409, `Account ${a.code} ${a.name} is inactive. Reactivate it or choose another.`);
  }

  const { rows: [je] } = await c.query(
    "insert into journal_entries (entry_date, description, reference, source_type, source_id, created_by) values ($1,$2,$3,$4,$5,$6) returning id, entry_no",
    [e.date, e.description, e.reference ?? null, e.sourceType, e.sourceId ?? null, e.userId]);
  let n = 1;
  for (const l of lines) {
    await c.query(
      "insert into journal_lines (entry_id, line_no, account_id, debit, credit, party_type, party_id, memo) values ($1,$2,$3,$4,$5,$6,$7,$8)",
      [je.id, n++, byCode.get(l.account).id, l.d / 100, l.cr / 100, l.party?.type ?? null, l.party?.id ?? null, l.memo ?? null]);
  }
  return je;
}

/** Posts the opposite of an entry and marks the original reversed. */
export async function reverseEntry(c: PoolClient, entryId: string, userId: string | null, reason: string, date?: string) {
  const { rows: [orig] } = await c.query("select * from journal_entries where id = $1 for update", [entryId]);
  if (!orig) throw new AppError(404, "Journal entry not found");
  if (orig.status === "REVERSED") throw new AppError(409, `${orig.entry_no} is already reversed`);
  if (orig.reverses_id) throw new AppError(409, `${orig.entry_no} is itself a reversal`);
  const { rows: lines } = await c.query(
    `select a.code, l.debit::float8 as debit, l.credit::float8 as credit, l.party_type, l.party_id, l.memo
       from journal_lines l join accounts a on a.id = l.account_id where l.entry_id = $1 order by l.line_no`, [entryId]);
  const when = date ?? await phToday(c);
  const rev = await postJournal(c, {
    date: when, description: `Reversal of ${orig.entry_no}: ${reason}`, reference: orig.reference, sourceType: orig.source_type, sourceId: orig.source_id, userId,
    lines: lines.map((l: any) => ({ account: l.code, debit: l.credit, credit: l.debit, party: l.party_type ? { type: l.party_type, id: l.party_id } : undefined, memo: l.memo })),
  });
  await c.query("update journal_entries set reverses_id = $2 where id = $1", [rev.id, entryId]);
  await c.query("update journal_entries set status = 'REVERSED' where id = $1", [entryId]);
  return rev;
}

/** Reverses every live entry that came from one source document (a payment, a credit note ...). */
export async function reverseSource(c: PoolClient, sourceType: string, sourceId: string, userId: string | null, reason: string) {
  const { rows } = await c.query(
    "select id from journal_entries where source_type = $1 and source_id = $2 and status = 'POSTED' and reverses_id is null order by created_at", [sourceType, sourceId]);
  for (const r of rows) await reverseEntry(c, r.id, userId, reason);
  return rows.length;
}

export async function getSettings(c: Pick<PoolClient, "query">) {
  const { rows: [s] } = await c.query(
    "select *, vat_rate::float8 as vat_rate_n, percentage_tax_rate::float8 as pt_rate_n, income_tax_rate::float8 as it_rate_n from company_settings where id = 1");
  return s as any;
}

/** Standard cost of some quantities of products, in cents (cost_price is per box). */
export async function costCents(c: Pick<PoolClient, "query">, lines: { productId: string; qtyPcs: number }[]): Promise<number> {
  if (!lines.length) return 0;
  const { rows } = await c.query("select id, cost_price::float8 as cost, pcs_per_pack, packs_per_box from products where id = any($1)", [lines.map((l) => l.productId)]);
  const byId = new Map<string, any>(rows.map((r: any) => [r.id as string, r] as [string, any]));
  const perProduct = new Map<string, number>();
  for (const l of lines) perProduct.set(l.productId, (perProduct.get(l.productId) ?? 0) + l.qtyPcs);
  let total = 0;
  for (const [id, pcs] of perProduct) {
    const p = byId.get(id); if (!p) continue;
    total += Math.round((pcs * p.cost * 100) / (p.pcs_per_pack * p.packs_per_box));
  }
  return total;
}

// ---- Sales ------------------------------------------------------------------

/** Books a delivery invoice: receivable, sales, output VAT, and the cost of goods sold. Also stores the VAT breakdown on the invoice. */
export async function postInvoiceGL(c: PoolClient, invoiceId: string, userId: string | null) {
  const settings = await getSettings(c);
  const { rows: [inv] } = await c.query(
    `select i.id, i.invoice_no, i.customer_id, round(i.total*100)::int as total_c, (i.issued_at at time zone 'Asia/Manila')::date::text as d,
            cu.name as cname, cu.tin as ctin, cu.address as caddr, cu.vat_type as cvat
       from invoices i join customers cu on cu.id = i.customer_id where i.id = $1`, [invoiceId]);
  const vatType: SalesVatType = settings.tax_type === "VAT" ? inv.cvat : "NON_VAT";
  const s = splitGross(inv.total_c, vatType, settings.vat_rate_n);
  const { rows: lines } = await c.query("select product_id, qty_pcs from invoice_lines where invoice_id = $1", [invoiceId]);
  const cogsC = await costCents(c, lines.map((l: any) => ({ productId: l.product_id, qtyPcs: l.qty_pcs })));
  await c.query(
    `update invoices set vat_type=$2, vatable_sales=$3, vat_exempt_sales=$4, zero_rated_sales=$5, vat_amount=$6, cogs=$7,
            bill_to_name=$8, bill_to_tin=$9, bill_to_address=$10 where id=$1`,
    [invoiceId, vatType, s.vatable / 100, s.exempt / 100, s.zero / 100, s.vat / 100, cogsC / 100, inv.cname, inv.ctin, inv.caddr]);
  const netSales = inv.total_c - s.vat;
  await postJournal(c, {
    date: inv.d, description: `Sales invoice ${inv.invoice_no} - ${inv.cname}`, reference: inv.invoice_no, sourceType: "INVOICE", sourceId: invoiceId, userId,
    lines: [
      { account: ACCT.AR, debit: inv.total_c / 100, party: { type: "CUSTOMER", id: inv.customer_id } },
      { account: ACCT.SALES, credit: netSales / 100 },
      { account: ACCT.OUTPUT_VAT, credit: s.vat / 100 },
      { account: ACCT.COGS, debit: cogsC / 100 },
      { account: ACCT.INVENTORY, credit: cogsC / 100 },
    ],
  });
}

export async function postPaymentGL(c: PoolClient, paymentId: string, userId: string | null) {
  const { rows: [p] } = await c.query(
    "select id, receipt_no, customer_id, method, round(amount*100)::int as amount_c, round(withheld_amount*100)::int as wh_c, withheld_atc, cert_2307_no, received_date::text as d from payments where id = $1", [paymentId]);
  let atcRate = 0;
  if (p.wh_c > 0) {
    if (!p.withheld_atc) throw new AppError(400, "Choose the ATC (tax code) shown on the customer's BIR 2307");
    const { rows: [a] } = await c.query("select rate::float8 as rate from atc_codes where code = $1", [p.withheld_atc]);
    if (!a) throw new AppError(400, `Unknown ATC ${p.withheld_atc}`);
    atcRate = a.rate;
  }
  const cashAcct = p.method === "CASH" ? ACCT.CASH : ACCT.BANK;
  await postJournal(c, {
    date: p.d, description: `Collection ${p.receipt_no}`, reference: p.receipt_no, sourceType: "PAYMENT", sourceId: paymentId, userId,
    lines: [
      { account: cashAcct, debit: (p.amount_c - p.wh_c) / 100 },
      { account: ACCT.CWT, debit: p.wh_c / 100 },
      { account: ACCT.AR, credit: p.amount_c / 100, party: { type: "CUSTOMER", id: p.customer_id } },
    ],
  });
  if (p.wh_c > 0) {
    await c.query(
      `insert into withholding_entries (direction, party_type, party_id, atc, income_payment, rate, amount, entry_date, source_type, source_id, cert_no)
       values ('WITHHELD_FROM_US','CUSTOMER',$1,$2,$3,$4,$5,$6,'PAYMENT',$7,$8)`,
      [p.customer_id, p.withheld_atc, atcRate > 0 ? round2(p.wh_c / 100 / (atcRate / 100)) : 0, atcRate, p.wh_c / 100, p.d, paymentId, p.cert_2307_no]);
  }
}

export async function voidPaymentGL(c: PoolClient, paymentId: string, userId: string | null, reason: string) {
  await reverseSource(c, "PAYMENT", paymentId, userId, reason);
  await c.query("update withholding_entries set is_void = true where source_type = 'PAYMENT' and source_id = $1", [paymentId]);
}

export async function postCreditNoteGL(c: PoolClient, creditId: string, userId: string | null) {
  const { rows: [n] } = await c.query(
    `select n.id, n.credit_no, n.customer_id, round(n.amount*100)::int as amt_c, (n.issued_at at time zone 'Asia/Manila')::date::text as d,
            round(i.vat_amount*100)::int as inv_vat_c, round(i.total*100)::int as inv_total_c, i.invoice_no
       from credit_notes n join invoices i on i.id = n.invoice_id where n.id = $1`, [creditId]);
  const vatC = n.inv_total_c > 0 ? Math.round((n.amt_c * n.inv_vat_c) / n.inv_total_c) : 0;
  await c.query("update credit_notes set vat_amount = $2, net_amount = $3 where id = $1", [creditId, vatC / 100, (n.amt_c - vatC) / 100]);
  await postJournal(c, {
    date: n.d, description: `Credit note ${n.credit_no} against ${n.invoice_no}`, reference: n.credit_no, sourceType: "CREDIT_NOTE", sourceId: creditId, userId,
    lines: [
      { account: ACCT.SALES_RETURNS, debit: (n.amt_c - vatC) / 100 },
      { account: ACCT.OUTPUT_VAT, debit: vatC / 100 },
      { account: ACCT.AR, credit: n.amt_c / 100, party: { type: "CUSTOMER", id: n.customer_id } },
    ],
  });
}

export async function voidCreditNoteGL(c: PoolClient, creditId: string, userId: string | null, reason: string) {
  await reverseSource(c, "CREDIT_NOTE", creditId, userId, reason);
}

// ---- Stock ------------------------------------------------------------------

export type StockKind = "RETURN_IN" | "WRITE_OFF" | "ADJ_IN" | "ADJ_OUT" | "RECEIPT_NO_PO" | "OPENING";
const STOCK_RULES: Record<StockKind, { dr: string; cr: string; label: string }> = {
  RETURN_IN: { dr: ACCT.INVENTORY, cr: ACCT.COGS, label: "Goods returned by customer" },
  WRITE_OFF: { dr: ACCT.WRITE_OFF, cr: ACCT.INVENTORY, label: "Stock written off" },
  ADJ_IN: { dr: ACCT.INVENTORY, cr: ACCT.INV_ADJUST, label: "Stock count gain" },
  ADJ_OUT: { dr: ACCT.INV_ADJUST, cr: ACCT.INVENTORY, label: "Stock count loss" },
  RECEIPT_NO_PO: { dr: ACCT.INVENTORY, cr: ACCT.OPENING_EQUITY, label: "Stock received outside a purchase order" },
  OPENING: { dr: ACCT.INVENTORY, cr: ACCT.OPENING_EQUITY, label: "Opening inventory" },
};

/** Books a stock event at standard cost. Does nothing when the goods have no cost price. */
export async function postStockGL(c: PoolClient, i: { kind: StockKind; lines: { productId: string; qtyPcs: number }[]; description?: string; reference?: string | null; sourceType: string; sourceId?: string | null; userId: string | null; date?: string }) {
  const amountC = await costCents(c, i.lines);
  if (amountC <= 0) return null;
  const r = STOCK_RULES[i.kind];
  return postJournal(c, {
    date: i.date ?? await phToday(c), description: i.description ?? r.label, reference: i.reference, sourceType: i.sourceType, sourceId: i.sourceId, userId: i.userId,
    lines: [{ account: r.dr, debit: amountC / 100 }, { account: r.cr, credit: amountC / 100 }],
  });
}

// ---- Purchases --------------------------------------------------------------

/** The goods came in: inventory at standard cost against "Goods received, not billed". The bill is created later from the order. */
export async function postPurchaseReceiptGL(c: PoolClient, i: { receiptId: string; userId: string | null }) {
  const { rows: [h] } = await c.query(
    `select r.id, r.receipt_no, (r.received_at at time zone 'Asia/Manila')::date::text as d, s.name as supplier
       from purchase_receipts r join purchase_orders po on po.id = r.po_id join suppliers s on s.id = po.supplier_id where r.id = $1`, [i.receiptId]);
  const { rows: lines } = await c.query("select product_id, qty_pcs from purchase_receipt_lines where receipt_id = $1", [i.receiptId]);
  const stdC = await costCents(c, lines.map((l: any) => ({ productId: l.product_id, qtyPcs: l.qty_pcs })));
  if (stdC <= 0) return null;
  await postJournal(c, {
    date: h.d, description: `Goods received ${h.receipt_no} from ${h.supplier}`, reference: h.receipt_no, sourceType: "RECEIPT", sourceId: h.id, userId: i.userId,
    lines: [{ account: ACCT.INVENTORY, debit: stdC / 100 }, { account: ACCT.GRNI, credit: stdC / 100 }],
  });
  return { stdC };
}

/**
 * Creates the supplier bill for everything received on an order that has not been billed yet.
 * Clears "Goods received, not billed", claims input VAT and books the price variance against standard cost.
 */
export async function postPurchaseBill(c: PoolClient, i: { poId: string; supplierRef: string | null; billDate: string | null; userId: string | null }) {
  const settings = await getSettings(c);
  const { rows: [h] } = await c.query(
    `select po.id, po.po_no, po.vendor_ref, s.id as supplier_id, s.name as supplier, s.vat_type, s.payment_terms, s.default_atc
       from purchase_orders po join suppliers s on s.id = po.supplier_id where po.id = $1`, [i.poId]);
  const { rows: receipts } = await c.query("select id, receipt_no, delivery_ref from purchase_receipts where po_id = $1 and bill_id is null order by received_at", [i.poId]);
  if (!receipts.length) return null;
  const ids = receipts.map((r: any) => r.id);
  const { rows: lines } = await c.query(
    `select rl.product_id, (rl.qty_pcs - rl.returned_pcs) as qty_pcs, pl.unit_price::float8 as unit_price, pl.pcs_per_unit
       from purchase_receipt_lines rl join purchase_order_lines pl on pl.id = rl.po_line_id
      where rl.receipt_id = any($1::uuid[]) and rl.qty_pcs > rl.returned_pcs`, [ids]);   // goods sent back before billing are not billed
  const grossC = lines.reduce((s: number, l: any) => s + Math.round((l.qty_pcs / l.pcs_per_unit) * l.unit_price * 100), 0);
  if (grossC <= 0) return null;
  const claimVat = settings.tax_type === "VAT" && h.vat_type === "VATABLE";
  const vatC = claimVat ? Math.round((grossC * settings.vat_rate_n) / (100 + settings.vat_rate_n)) : 0;
  const netC = grossC - vatC;
  const stdC = await costCents(c, lines.map((l: any) => ({ productId: l.product_id, qtyPcs: l.qty_pcs })));
  const variance = netC - stdC;   // paid more than standard cost = debit
  const date = i.billDate ?? await phToday(c);
  const days = /(\d+)\s*day/i.exec(h.payment_terms ?? "")?.[1];
  const ref = i.supplierRef ?? h.vendor_ref ?? receipts.map((r: any) => r.delivery_ref).filter(Boolean)[0] ?? null;
  const { rows: [bill] } = await c.query(
    `insert into ap_bills (supplier_id, supplier_ref, bill_date, due_date, description, source_type, source_id, po_id, vat_type, gross, vat_amount, net_amount, atc, created_by)
     values ($1,$2,$3, case when $4::int is null then null else $3::date + $4::int end, $5,'PURCHASE',$6,$6,$7,$8,$9,$10,$11,$12) returning id, bill_no`,
    [h.supplier_id, ref, date, days ? Number(days) : null, `Bill for ${h.po_no}: ${receipts.map((r: any) => r.receipt_no).join(", ")}`, h.id,
     claimVat ? "VATABLE" : h.vat_type, grossC / 100, vatC / 100, netC / 100, h.default_atc, i.userId]);
  const { rows: [inv] } = await c.query("select id from accounts where code = $1", [ACCT.INVENTORY]);
  await c.query("insert into ap_bill_lines (bill_id, account_id, description, amount) values ($1,$2,$3,$4)", [bill.id, inv.id, `Goods received on ${h.po_no}`, grossC / 100]);
  await c.query("update purchase_receipts set bill_id = $2 where id = any($1::uuid[])", [ids, bill.id]);
  await postJournal(c, {
    date, description: `Bill ${bill.bill_no} for ${h.po_no} - ${h.supplier}`, reference: bill.bill_no, sourceType: "BILL", sourceId: bill.id, userId: i.userId,
    lines: [
      { account: ACCT.GRNI, debit: stdC / 100 },
      { account: ACCT.INPUT_VAT, debit: vatC / 100 },
      { account: ACCT.PPV, debit: variance > 0 ? variance / 100 : 0, credit: variance < 0 ? -variance / 100 : 0 },
      { account: ACCT.AP, credit: grossC / 100, party: { type: "SUPPLIER", id: h.supplier_id } },
    ],
  });
  return bill as { id: string; bill_no: string };
}
