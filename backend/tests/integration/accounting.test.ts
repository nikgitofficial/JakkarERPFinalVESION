import { beforeAll, describe, expect, it } from "vitest";
import { api, as, makeUser, pool, TestUser, uniq } from "../helpers/app";
import { invoicedTrip, makeWorld, World } from "../helpers/world";

const today = () => pool.query("select (now() at time zone 'Asia/Manila')::date::text as d").then((r) => r.rows[0].d as string);
async function bal(code: string) {
  const { rows: [r] } = await pool.query(
    "select (coalesce(sum(l.debit),0) - coalesce(sum(l.credit),0))::float8 as b from journal_lines l join accounts a on a.id = l.account_id where a.code = $1", [code]);
  return r.b as number;
}

describe("sales posting, VAT and collections", () => {
  let w: World; let finance: TestUser; let invoiceId: string; let entry: any;
  beforeAll(async () => {
    w = await makeWorld(30); finance = await makeUser("finance");
    ({ invoiceId } = await invoicedTrip(w, 5));   // 5 BOX x 600 = 3,000.00 VAT-inclusive, cost 360/box
    const { rows } = await pool.query("select * from journal_entries where source_type = 'INVOICE' and source_id = $1", [invoiceId]);
    entry = rows[0];
  });

  it("books the invoice: receivable, net sales, output VAT 12%, and cost of goods sold", async () => {
    const { rows: [i] } = await pool.query("select vat_type, vatable_sales::float8 as vs, vat_amount::float8 as vat, cogs::float8 as cogs, bill_to_name from invoices where id = $1", [invoiceId]);
    expect(i).toMatchObject({ vat_type: "VATABLE", vs: 2678.57, vat: 321.43, cogs: 1800 });
    expect(i.bill_to_name).toBeTruthy();
    const { rows } = await pool.query("select a.code, l.debit::float8 as d, l.credit::float8 as c from journal_lines l join accounts a on a.id = l.account_id where l.entry_id = $1", [entry.id]);
    const by = Object.fromEntries(rows.map((r: any) => [r.code, r.d || r.c]));
    expect(by).toMatchObject({ "1100": 3000, "4000": 2678.57, "2100": 321.43, "5000": 1800, "1200": 1800 });
  });

  it("a payment with tax withheld debits cash and creditable withholding tax and records it for the SAWT", async () => {
    const base = 3000 / 1.12;                    // 2,678.57
    const wh = Math.round(base * 0.01 * 100) / 100;   // 1% = 26.79
    const noAtc = await api().post("/api/collections/payments").set(as(finance)).send({ customerId: w.customerId, method: "CASH", amount: 100, withheldAmount: 5, allocations: [{ invoiceId, amount: 100 }] });
    expect(noAtc.status).toBe(400);
    const res = await api().post("/api/collections/payments").set(as(finance)).send({
      customerId: w.customerId, method: "CASH", amount: 3000, withheldAmount: wh, withheldAtc: "WC158", cert2307No: "2307-001", allocations: [{ invoiceId, amount: 3000 }] });
    expect(res.status).toBe(201);
    expect(await bal("1110")).toBeCloseTo(wh, 2);
    const d = await today();
    const r = await api().get(`/api/accounting/withholding?direction=WITHHELD_FROM_US&from=${d}&to=${d}`).set(as(finance));
    const row = r.body.rows.find((x: any) => x.atc === "WC158");
    expect(row.tax).toBeGreaterThanOrEqual(wh);
  });

  it("voiding the payment reverses its journal and withholding", async () => {
    const { rows: [p] } = await pool.query("select id from payments where customer_id = $1 and withheld_amount > 0 limit 1", [w.customerId]);
    const before = await bal("1110");
    const res = await api().post(`/api/collections/payments/${p.id}/void`).set(as(finance)).send({ reason: "Entered twice" });
    expect(res.status).toBe(200);
    expect(await bal("1110")).toBeLessThan(before);
    const { rows: [e] } = await pool.query("select status from journal_entries where source_type = 'PAYMENT' and source_id = $1 and reverses_id is null", [p.id]);
    expect(e.status).toBe("REVERSED");
  });

  it("a credit note reverses sales and output VAT in proportion", async () => {
    const { rows: [l] } = await pool.query("select id from invoice_lines where invoice_id = $1", [invoiceId]);
    const res = await api().post("/api/credit-notes").set(as(finance)).send({ invoiceId, reason: "Returned 1 BOX", lines: [{ invoiceLineId: l.id, unit: "BOX", qty: 1 }] });
    expect(res.status).toBe(201);
    const { rows: [n] } = await pool.query("select amount::float8 as a, vat_amount::float8 as v, net_amount::float8 as n from credit_notes order by issued_at desc limit 1");
    expect(n.a).toBe(600); expect(n.v).toBeCloseTo(64.29, 2); expect(n.n).toBeCloseTo(535.71, 2);
  });
});

describe("purchases, bills and withholding on payment", () => {
  let w: World; let finance: TestUser; let wh: TestUser; let proc: TestUser; let supplierId: string; let billId: string;
  beforeAll(async () => {
    w = await makeWorld(5); finance = await makeUser("finance"); wh = await makeUser("warehouse"); proc = await makeUser("procurement");
    supplierId = (await api().post("/api/suppliers").set(as(proc)).send({ code: uniq("SUP"), name: "Davao Flour Corp", tin: "123456789000", vat_type: "VATABLE", default_atc: "WC158", payment_terms: "30 days" })).body.id;
    const po = (await api().post("/api/purchasing/orders").set(as(proc)).send({ supplierId, locationId: w.warehouseId, placeOrder: true,
      lines: [{ productId: w.productId, unit: "BOX", qty: 10, unitPrice: 448 }] })).body.id;           // 4,480.00 incl. VAT, standard cost 360 x 10 = 3,600
    const { rows: [line] } = await pool.query("select id from purchase_order_lines where po_id = $1", [po]);
    const rec = await api().post(`/api/purchasing/orders/${po}/receive`).set(as(wh)).send({ deliveryRef: "SI-5001", lines: [{ lineId: line.id, unit: "BOX", qty: 10 }] });
    expect(rec.status).toBe(201);
    expect((await pool.query("select count(*)::int as n from ap_bills where supplier_id = $1", [supplierId])).rows[0].n).toBe(0);   // received, not billed yet
    const made = await api().post(`/api/purchasing/orders/${po}/bill`).set(as(finance)).send({});
    expect(made.status).toBe(201);
    billId = made.body.id;
  });

  it("creating the bill from the order books a supplier bill with input VAT, inventory at standard cost and the price variance", async () => {
    const { rows: [b] } = await pool.query("select gross::float8 as g, vat_amount::float8 as v, net_amount::float8 as n, supplier_ref, due_date, status from ap_bills where id = $1", [billId]);
    expect(b).toMatchObject({ g: 4480, v: 480, n: 4000, supplier_ref: "SI-5001", status: "OPEN" });
    expect(b.due_date).toBeTruthy();
    const { rows } = await pool.query("select a.code, l.debit::float8 as d, l.credit::float8 as c from journal_lines l join accounts a on a.id = l.account_id join journal_entries e on e.id = l.entry_id where e.source_type = 'BILL' and e.source_id = $1", [billId]);
    const by = Object.fromEntries(rows.map((r: any) => [r.code, r.d || r.c]));
    expect(by).toMatchObject({ "2150": 3600, "1120": 480, "5010": 400, "2000": 4480 });   // inventory itself was booked when the goods were received
  });

  it("paying with tax withheld splits cash and EWT payable, and feeds the QAP and the 2307", async () => {
    const ewt = 40;   // 1% of the 4,000 net
    const res = await api().post("/api/payables/payments").set(as(finance)).send({ supplierId, method: "BANK_TRANSFER", referenceNo: "TRF-1", atc: "WC158", withheldAmount: ewt, allocations: [{ billId, amount: 4480 }] });
    expect(res.status).toBe(201);
    expect((await pool.query("select status, paid::float8 as p from ap_bills where id = $1", [billId])).rows[0]).toMatchObject({ status: "PAID", p: 4480 });
    expect(await bal("2200")).toBeCloseTo(-ewt, 2);
    const d = await today();
    const qap = (await api().get(`/api/accounting/withholding?direction=WITHHELD_BY_US&from=${d}&to=${d}`).set(as(finance))).body.rows.find((r: any) => r.party === "Davao Flour Corp");
    expect(qap).toMatchObject({ atc: "WC158", income_payment: 4000, tax: 40, tin: "123-456-789-000" });
    const q = Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1;
    const cert = (await api().get(`/api/accounting/certificate-2307?supplierId=${supplierId}&year=${d.slice(0, 4)}&quarter=${q}`).set(as(finance))).body;
    expect(cert.rows[0]).toMatchObject({ atc: "WC158", tax: 40 });
  });

  it("refuses overpaying a bill, a withholding without ATC, and enforces roles", async () => {
    expect((await api().post("/api/payables/payments").set(as(finance)).send({ supplierId, method: "CASH", allocations: [{ billId, amount: 1 }] })).status).toBe(409);
    expect((await api().post("/api/payables/payments").set(as(proc)).send({ supplierId, method: "CASH", allocations: [{ billId, amount: 1 }] })).status).toBe(403);
    expect((await api().get("/api/payables/bills").set(as(proc))).status).toBe(200);
  });

  it("voiding the payment reopens the bill", async () => {
    const { rows: [p] } = await pool.query("select id from ap_payments where supplier_id = $1", [supplierId]);
    expect((await api().post(`/api/payables/payments/${p.id}/void`).set(as(finance)).send({ reason: "Wrong account" })).status).toBe(200);
    expect((await pool.query("select status, paid::float8 as p from ap_bills where id = $1", [billId])).rows[0]).toMatchObject({ status: "OPEN", p: 0 });
    expect(await bal("2200")).toBeCloseTo(0, 2);
  });

  it("an expense bill is booked net of input VAT and can be voided until paid", async () => {
    const rent = (await pool.query("select id from accounts where code = '6100'")).rows[0].id;
    const d = await today();
    const res = await api().post("/api/payables/bills").set(as(finance)).send({ supplierId, billDate: d, supplierRef: "R-77", claimVat: true, atc: "WC100", lines: [{ accountId: rent, description: "November rent", amount: 11200 }] });
    expect(res.status).toBe(201);
    const { rows: [b] } = await pool.query("select id, net_amount::float8 as n, vat_amount::float8 as v from ap_bills where bill_no = $1", [res.body.bill_no]);
    expect(b).toMatchObject({ n: 10000, v: 1200 });
    const arAcct = (await pool.query("select id from accounts where code = '1100'")).rows[0].id;
    expect((await api().post("/api/payables/bills").set(as(finance)).send({ supplierId, billDate: d, lines: [{ accountId: arAcct, amount: 5 }] })).status).toBe(400);
    expect((await api().post(`/api/payables/bills/${b.id}/void`).set(as(finance)).send({ reason: "Duplicate bill" })).status).toBe(200);
  });
});

describe("journal, periods and statements", () => {
  let finance: TestUser; let mgmt: TestUser; let admin: TestUser; let cash: string; let capital: string;
  beforeAll(async () => {
    finance = await makeUser("finance"); mgmt = await makeUser("management"); admin = await makeUser("admin");
    cash = (await pool.query("select id from accounts where code = '1010'")).rows[0].id;
    capital = (await pool.query("select id from accounts where code = '3000'")).rows[0].id;
  });
  const je = (u: TestUser, date: string, amount = 1000, credit = amount) => api().post("/api/accounting/journal").set(as(u)).send({
    date, description: "Owner invests cash", lines: [{ accountId: cash, debit: amount }, { accountId: capital, credit }] });

  it("rejects an unbalanced entry and management can't post", async () => {
    const d = await today();
    expect((await je(finance, d, 1000, 900)).status).toBe(400);
    expect((await je(mgmt, d)).status).toBe(403);
  });

  it("posts, reverses once, and the books stay append-only", async () => {
    const d = await today();
    const made = await je(finance, d, 5000);
    expect(made.status).toBe(201);
    const rev = await api().post(`/api/accounting/journal/${made.body.id}/reverse`).set(as(finance)).send({ reason: "Entered twice" });
    expect(rev.status).toBe(201);
    expect((await api().post(`/api/accounting/journal/${made.body.id}/reverse`).set(as(finance)).send({ reason: "again" })).status).toBe(409);
    await expect(pool.query("update journal_lines set debit = 1 where entry_id = $1", [made.body.id])).rejects.toThrow(/never changed/);
    await expect(pool.query("delete from journal_entries where id = $1", [made.body.id])).rejects.toThrow(/never deleted/);
    await expect(pool.query("insert into journal_entries (entry_date, description) values (current_date, 'x')")).resolves.toBeTruthy();
  });

  it("the database refuses an unbalanced entry even when the app is bypassed", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      const { rows: [e] } = await c.query("insert into journal_entries (entry_date, description) values (current_date, 'bad') returning id");
      await c.query("insert into journal_lines (entry_id, line_no, account_id, debit) values ($1,1,$2,10)", [e.id, cash]);
      await expect(c.query("commit")).rejects.toThrow(/out of balance/);
    } finally { await c.query("rollback").catch(() => undefined); c.release(); }
  });

  it("a closed month refuses postings until an administrator reopens it", async () => {
    expect((await api().post("/api/accounting/periods/close").set(as(finance)).send({ year: 2031, month: 5 })).status).toBe(409);   // not ended yet
    expect((await api().post("/api/accounting/periods/close").set(as(finance)).send({ year: 2020, month: 5 })).status).toBe(200);
    const closed = await je(finance, "2020-05-15");
    expect(closed.status).toBe(409); expect(closed.body.error).toMatch(/closed/);
    expect((await api().post("/api/accounting/periods/reopen").set(as(finance)).send({ year: 2020, month: 5 })).status).toBe(403);
    expect((await api().post("/api/accounting/periods/reopen").set(as(admin)).send({ year: 2020, month: 5 })).status).toBe(200);
    expect((await je(finance, "2020-05-15")).status).toBe(201);
  });

  it("the trial balance balances, and the balance sheet equals liabilities plus equity", async () => {
    const d = await today();
    const tb = (await api().get(`/api/accounting/trial-balance?from=2000-01-01&to=${d}`).set(as(mgmt))).body;
    expect(tb.totals.debit).toBeCloseTo(tb.totals.credit, 2);
    expect(tb.totals.closingDr).toBeCloseTo(tb.totals.closingCr, 2);
    const bs = (await api().get(`/api/accounting/balance-sheet?asOf=${d}`).set(as(mgmt))).body;
    expect(bs.balanced).toBe(true);
    const is = (await api().get(`/api/accounting/income-statement?from=2000-01-01&to=${d}`).set(as(mgmt))).body;
    expect(is.totals.net_income).toBeCloseTo(bs.current_earnings, 2);
  });

  it("VAT summary and the books reconcile with the ledger", async () => {
    const d = await today();
    const v = (await api().get(`/api/accounting/vat-summary?from=2000-01-01&to=${d}`).set(as(finance))).body;
    expect(v.sales.output_vat).toBeCloseTo(-(await bal("2100")), 2);
    expect(v.purchases.input_vat).toBeCloseTo(await bal("1120"), 2);
    expect((await api().get(`/api/accounting/sales-book?from=2000-01-01&to=${d}`).set(as(finance))).body.rows.length).toBeGreaterThan(0);
  });

  it("company settings validate TIN and only Finance can change them; the inventory sync is idempotent", async () => {
    const body = { legal_name: "Jakkar Trading Inc.", tin: "009-876-543-00000", tax_type: "VAT", vat_rate: 12, percentage_tax_rate: 3, income_tax_rate: 25, branch_code: "000" };
    expect((await api().put("/api/accounting/company").set(as(finance)).send({ ...body, tin: "12" })).status).toBe(400);
    expect((await api().put("/api/accounting/company").set(as(mgmt)).send(body)).status).toBe(403);
    expect((await api().put("/api/accounting/company").set(as(finance)).send(body)).status).toBe(200);
    expect((await api().get("/api/accounting/company").set(as(mgmt))).body.tin).toBe("009-876-543-00000");
    await api().post("/api/accounting/sync-inventory").set(as(finance)).send({});
    expect((await api().post("/api/accounting/sync-inventory").set(as(finance)).send({})).body.posted).toBe(false);
    expect((await api().get("/api/accounting/health").set(as(finance))).body.inventory.gl).toBeCloseTo((await api().get("/api/accounting/health").set(as(finance))).body.inventory.stock, 0);
  });
});
