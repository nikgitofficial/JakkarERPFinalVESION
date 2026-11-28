import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { Unit, pcsPerUnit } from "../lib/units";
import { audit } from "./audit";
import { postMovement } from "./inventory";
import { ACCT, costCents, getSettings, phToday, postJournal } from "./ledger";

type User = { id: string; name: string };
export interface PurchaseReturnInput { reason: string; notes: string | null; lines: { lineId: string; unit: Unit; qty: number }[] }

/**
 * Sends received goods back to the vendor against a purchase order.
 * Stock leaves the receiving warehouse. Goods not billed yet are taken out of "Goods received, not billed" (and will not be billed);
 * goods that were already billed get a vendor credit that reduces the open bill.
 */
export async function createPurchaseReturn(c: PoolClient, user: User, poId: string, input: PurchaseReturnInput) {
  const { rows: [po] } = await c.query(
    `select o.id, o.po_no, o.status, o.location_id, s.id as supplier_id, s.name as supplier, s.vat_type
       from purchase_orders o join suppliers s on s.id = o.supplier_id where o.id = $1 for update of o`, [poId]);
  if (!po) throw new AppError(404, "Purchase order not found");
  if (["DRAFT", "SENT", "CANCELLED"].includes(po.status)) throw new AppError(409, "Only goods received on a purchase order can be returned");
  const wanted = input.lines.filter((l) => l.qty > 0);
  if (!wanted.length) throw new AppError(400, "Enter a quantity to return for at least one product");
  if (new Set(wanted.map((l) => l.lineId)).size !== wanted.length) throw new AppError(400, "Each product can appear only once");

  const settings = await getSettings(c);
  const claimVat = settings.tax_type === "VAT" && po.vat_type === "VATABLE";
  const { rows: [ret] } = await c.query(
    "insert into purchase_returns (po_id, supplier_id, location_id, reason, notes, created_by) values ($1,$2,$3,$4,$5,$6) returning id, return_no",
    [po.id, po.supplier_id, po.location_id, input.reason, input.notes, user.id]);

  let unbilledStdC = 0;
  const credits = new Map<string, { grossC: number; stdC: number; vatC: number }>();   // billId -> amounts
  for (const l of wanted) {
    const { rows: [pl] } = await c.query(
      `select l.*, p.sku from purchase_order_lines l join products p on p.id = l.product_id where l.id = $1 and l.po_id = $2 for update of l`, [l.lineId, po.id]);
    if (!pl) throw new AppError(404, "A line doesn't belong to this order");
    const { rows: [p] } = await c.query("select pcs_per_pack, packs_per_box from products where id = $1", [pl.product_id]);
    const pcs = l.qty * pcsPerUnit(p, l.unit);
    const returnable = pl.received_pcs - pl.returned_pcs;
    if (pcs > returnable) throw new AppError(409, `${pl.sku}: only ${returnable} PCS can still be returned (received ${pl.received_pcs}, already returned ${pl.returned_pcs})`);

    const mv = await postMovement(c, {
      productId: pl.product_id, locationId: po.location_id, type: "RETURN", direction: "OUT", unit: l.unit, qty: l.qty,
      referenceType: "PO", referenceNo: po.po_no, reason: `Returned to ${po.supplier}: ${input.reason}`, userId: user.id,
    });
    await c.query(
      `insert into purchase_return_lines (return_id, po_line_id, product_id, unit, qty, pcs_per_unit, qty_pcs, movement_id) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ret.id, pl.id, pl.product_id, l.unit, l.qty, pcsPerUnit(p, l.unit), mv.qty_pcs, mv.id]);
    await c.query("update purchase_order_lines set returned_pcs = returned_pcs + $2 where id = $1", [pl.id, mv.qty_pcs]);

    // Take the returned quantity from the receipts of this line: not yet billed first, then billed (oldest first).
    const { rows: rls } = await c.query(
      `select rl.id, rl.qty_pcs, rl.returned_pcs, r.bill_id from purchase_receipt_lines rl join purchase_receipts r on r.id = rl.receipt_id
        where rl.po_line_id = $1 and rl.qty_pcs > rl.returned_pcs order by (r.bill_id is not null), r.received_at for update of rl`, [pl.id]);
    let left = mv.qty_pcs;
    for (const rl of rls) {
      if (left <= 0) break;
      const take = Math.min(left, rl.qty_pcs - rl.returned_pcs);
      left -= take;
      await c.query("update purchase_receipt_lines set returned_pcs = returned_pcs + $2 where id = $1", [rl.id, take]);
      const stdC = await costCents(c, [{ productId: pl.product_id, qtyPcs: take }]);
      if (!rl.bill_id) { unbilledStdC += stdC; continue; }
      const grossC = Math.round((take / pl.pcs_per_unit) * Number(pl.unit_price) * 100);
      const vatC = claimVat ? Math.round((grossC * settings.vat_rate_n) / (100 + settings.vat_rate_n)) : 0;
      const cur = credits.get(rl.bill_id) ?? { grossC: 0, stdC: 0, vatC: 0 };
      credits.set(rl.bill_id, { grossC: cur.grossC + grossC, stdC: cur.stdC + stdC, vatC: cur.vatC + vatC });
    }
    if (left > 0) throw new AppError(409, `${pl.sku}: the receipts don't cover that quantity`);
  }

  const date = await phToday(c);
  if (unbilledStdC > 0) {
    await postJournal(c, {
      date, description: `Goods returned to ${po.supplier} (${ret.return_no}), not yet billed`, reference: ret.return_no, sourceType: "PURCHASE_RETURN", sourceId: ret.id, userId: user.id,
      lines: [{ account: ACCT.GRNI, debit: unbilledStdC / 100 }, { account: ACCT.INVENTORY, credit: unbilledStdC / 100 }],
    });
  }

  let creditTotalC = 0;
  if (credits.size) {
    const { rows: bills } = await c.query(
      "select id, bill_no, status, round(gross*100)::int as gross_c, round(paid*100)::int as paid_c from ap_bills where id = any($1::uuid[]) for update", [[...credits.keys()]]);
    let grossC = 0, stdC = 0, vatC = 0;
    for (const b of bills) {
      const cr = credits.get(b.id)!;
      if (b.status === "VOID") throw new AppError(409, `${b.bill_no} is void. Ask Finance before returning goods billed on it.`);
      if (cr.grossC > b.gross_c - b.paid_c) {
        throw new AppError(409, `${b.bill_no} is already paid. Ask ${po.supplier} for a refund, then record it in Accounting before returning these goods.`);
      }
      grossC += cr.grossC; stdC += cr.stdC; vatC += cr.vatC;
    }
    creditTotalC = grossC;
    const { rows: [pay] } = await c.query(
      `insert into ap_payments (supplier_id, method, amount, withheld_amount, paid_date, notes, created_by)
       values ($1,'CREDIT',$2,0,$3,$4,$5) returning id, payment_no`,
      [po.supplier_id, grossC / 100, date, `Vendor credit for ${ret.return_no} (${po.po_no})`, user.id]);
    for (const b of bills) {
      const cr = credits.get(b.id)!;
      await c.query("insert into ap_payment_allocations (payment_id, bill_id, amount) values ($1,$2,$3)", [pay.id, b.id, cr.grossC / 100]);
      await c.query("update ap_bills set paid = paid + $2, status = case when paid + $2 >= gross then 'PAID' else 'PARTIAL' end where id = $1", [b.id, cr.grossC / 100]);
    }
    const variance = (grossC - vatC) - stdC;      // the bill booked this much above (or below) standard cost
    await postJournal(c, {
      date, description: `Vendor credit ${pay.payment_no} for ${ret.return_no} - ${po.supplier}`, reference: ret.return_no, sourceType: "AP_PAYMENT", sourceId: pay.id, userId: user.id,
      lines: [
        { account: ACCT.AP, debit: grossC / 100, party: { type: "SUPPLIER", id: po.supplier_id } },
        { account: ACCT.INVENTORY, credit: stdC / 100 },
        { account: ACCT.INPUT_VAT, credit: vatC / 100 },
        { account: ACCT.PPV, debit: variance < 0 ? -variance / 100 : 0, credit: variance > 0 ? variance / 100 : 0 },
      ],
    });
    await c.query("update purchase_returns set credit_amount = $2 where id = $1", [ret.id, creditTotalC / 100]);
  }
  await audit(c, { user, action: "purchase.return", entityType: "purchase_return", entityId: ret.id, summary: `${ret.return_no} to ${po.supplier} for ${po.po_no}`, data: { reason: input.reason, credit: creditTotalC / 100 } });
  return { ...ret, credit_amount: creditTotalC / 100 } as { id: string; return_no: string; credit_amount: number };
}
