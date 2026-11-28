import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { isoDate, opt, tinField, uuid } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";
import { ACCT, postJournal, reverseEntry } from "../services/ledger";

/** Company/tax settings, chart of accounts, journal, periods and the statements and BIR reports built from them. */
export const accountingRouter = Router();
uuidParams(accountingRouter, "id");
accountingRouter.use(requireAuth);

const view = requireRole("finance", "management");
const write = requireRole("finance");
const range = z.object({ from: isoDate, to: isoDate }).refine((r) => r.from <= r.to, { message: "The start date is after the end date", path: ["from"] });
const sum = (n: any) => Number(n ?? 0);

// ---- Company and tax settings ----------------------------------------------

accountingRouter.get("/company", wrap(async (_req, res) => {
  const [c] = await query(
    `select legal_name, trade_name, tin, branch_code, rdo_code, address, phone, email, tax_type, vat_rate::float8 as vat_rate,
            percentage_tax_rate::float8 as percentage_tax_rate, income_tax_rate::float8 as income_tax_rate,
            atp_no, atp_date::text as atp_date, series_from, series_to, invoice_footer from company_settings where id = 1`);
  res.json(c);
}));

accountingRouter.put("/company", write, wrap(async (req, res) => {
  const b = z.object({
    legal_name: z.string().trim().min(2, "Enter the registered business name").max(150), trade_name: opt(150), tin: tinField,
    branch_code: z.string().trim().regex(/^\d{3,5}$/, "Branch code is 3 to 5 digits, e.g. 000").default("000"),
    rdo_code: opt(10), address: opt(250), phone: opt(40), email: z.string().trim().email().nullish().or(z.literal("")).transform((v) => v || null),
    tax_type: z.enum(["VAT", "NON_VAT"]), vat_rate: z.coerce.number().min(0).max(30), percentage_tax_rate: z.coerce.number().min(0).max(30),
    income_tax_rate: z.coerce.number().min(0).max(50), atp_no: opt(60), atp_date: z.union([isoDate, z.literal("")]).nullish().transform((v) => v || null),
    series_from: opt(30), series_to: opt(30), invoice_footer: opt(300),
  }).parse(req.body);
  await withTx(async (c) => {
    await c.query(
      `update company_settings set legal_name=$1, trade_name=$2, tin=$3, branch_code=$4, rdo_code=$5, address=$6, phone=$7, email=$8, tax_type=$9, vat_rate=$10,
              percentage_tax_rate=$11, income_tax_rate=$12, atp_no=$13, atp_date=$14, series_from=$15, series_to=$16, invoice_footer=$17, updated_at=now(), updated_by=$18 where id=1`,
      [b.legal_name, b.trade_name, b.tin, b.branch_code, b.rdo_code, b.address, b.phone, b.email, b.tax_type, b.vat_rate, b.percentage_tax_rate, b.income_tax_rate,
       b.atp_no, b.atp_date, b.series_from, b.series_to, b.invoice_footer, req.user!.id]);
    await audit(c, { user: req.user!, action: "company.update", entityType: "company_settings", summary: `Company/tax settings updated (${b.tax_type}, VAT ${b.vat_rate}%)`, data: { tax_type: b.tax_type, vat_rate: b.vat_rate } });
  });
  res.json({ ok: true });
}));

// ---- Withholding tax codes ---------------------------------------------------

accountingRouter.get("/atc", wrap(async (_req, res) => {
  res.json({ items: await query("select code, description, rate::float8 as rate, payee_type, is_active from atc_codes order by code") });
}));
accountingRouter.put("/atc/:atc", write, wrap(async (req, res) => {
  const b = z.object({ rate: z.coerce.number().min(0).max(100), is_active: z.boolean(), description: z.string().trim().min(3).max(200) }).parse(req.body);
  const [r] = await query("update atc_codes set rate=$2, is_active=$3, description=$4 where code=$1 returning code", [req.params.atc, b.rate, b.is_active, b.description]);
  if (!r) throw new AppError(404, "ATC not found");
  res.json({ ok: true });
}));

// ---- Chart of accounts -------------------------------------------------------

accountingRouter.get("/accounts", wrap(async (req, res) => {
  const all = req.query.all === "true";
  res.json({ items: await query(
    `select a.id, a.code, a.name, a.type, a.group_name, a.is_system, a.is_active, exists (select 1 from journal_lines l where l.account_id = a.id) as has_entries
       from accounts a where ($1::boolean or a.is_active) order by a.code`, [all]) });
}));

accountingRouter.post("/accounts", write, wrap(async (req, res) => {
  const b = z.object({
    code: z.string().trim().regex(/^[0-9A-Za-z.-]{2,12}$/, "Use 2 to 12 letters, numbers, . or -"), name: z.string().trim().min(2).max(100),
    type: z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "COGS", "EXPENSE"]), group_name: opt(60),
  }).parse(req.body);
  const [dup] = await query("select 1 from accounts where code = $1", [b.code]);
  if (dup) throw new AppError(409, `Account ${b.code} already exists`);
  const [a] = await query("insert into accounts (code, name, type, group_name) values ($1,$2,$3,$4) returning id", [b.code, b.name, b.type, b.group_name]);
  res.status(201).json(a);
}));

accountingRouter.patch("/accounts/:id", write, wrap(async (req, res) => {
  const b = z.object({ name: z.string().trim().min(2).max(100), group_name: opt(60), is_active: z.boolean() }).parse(req.body);
  const [cur] = await query("select is_system from accounts where id = $1", [req.params.id]);
  if (!cur) throw new AppError(404, "Account not found");
  if (cur.is_system && !b.is_active) throw new AppError(409, "The system uses this account for automatic postings, so it can't be switched off");
  await query("update accounts set name=$2, group_name=$3, is_active=$4 where id=$1", [req.params.id, b.name, b.group_name, b.is_active]);
  res.json({ ok: true });
}));

// ---- Journal -----------------------------------------------------------------

accountingRouter.get("/journal", view, wrap(async (req, res) => {
  const q = z.object({ from: isoDate.optional(), to: isoDate.optional(), search: z.string().trim().optional(), source: z.string().trim().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }).parse(req.query);
  const p = [q.from ?? null, q.to ?? null, q.search ? `%${q.search}%` : null, q.source ?? null];
  const where = `($1::date is null or e.entry_date >= $1) and ($2::date is null or e.entry_date <= $2)
     and ($3::text is null or e.entry_no ilike $3 or e.description ilike $3 or e.reference ilike $3) and ($4::text is null or e.source_type = $4)`;
  const items = await query(
    `select e.id, e.entry_no, e.entry_date::text as entry_date, e.description, e.reference, e.source_type, e.status, e.reverses_id,
            (select sum(debit)::float8 from journal_lines where entry_id = e.id) as total
       from journal_entries e where ${where} order by e.entry_date desc, e.entry_no desc limit $5 offset $6`, [...p, q.limit, q.offset]);
  const [{ total }] = await query(`select count(*)::int as total from journal_entries e where ${where}`, p);
  res.json({ items, total });
}));

accountingRouter.get("/journal/:id", view, wrap(async (req, res) => {
  const [e] = await query("select e.*, e.entry_date::text as entry_date, u.name as created_by_name from journal_entries e left join users u on u.id = e.created_by where e.id = $1", [req.params.id]);
  if (!e) throw new AppError(404, "Journal entry not found");
  const lines = await query(
    `select l.line_no, a.code, a.name as account_name, l.debit::float8 as debit, l.credit::float8 as credit, l.memo,
            coalesce(cu.name, su.name) as party
       from journal_lines l join accounts a on a.id = l.account_id
       left join customers cu on l.party_type = 'CUSTOMER' and cu.id = l.party_id
       left join suppliers su on l.party_type = 'SUPPLIER' and su.id = l.party_id
      where l.entry_id = $1 order by l.line_no`, [req.params.id]);
  res.json({ entry: e, lines });
}));

accountingRouter.post("/journal", write, wrap(async (req, res) => {
  const b = z.object({
    date: isoDate, description: z.string().trim().min(3, "Describe the entry").max(200), reference: opt(60),
    lines: z.array(z.object({ accountId: uuid, debit: z.coerce.number().min(0).max(1e10).default(0), credit: z.coerce.number().min(0).max(1e10).default(0), memo: opt(120) })).min(2, "Add at least two lines").max(100),
  }).parse(req.body);
  const out = await withTx(async (c) => {
    const { rows: accts } = await c.query("select id, code from accounts where id = any($1)", [b.lines.map((l) => l.accountId)]);
    const codeOf = new Map<string, string>(accts.map((a: any) => [a.id as string, a.code as string] as [string, string]));
    const je = await postJournal(c, {
      date: b.date, description: b.description, reference: b.reference, sourceType: "MANUAL", userId: req.user!.id,
      lines: b.lines.map((l) => { const code = codeOf.get(l.accountId); if (!code) throw new AppError(400, "A line uses an account that doesn't exist"); return { account: code, debit: l.debit, credit: l.credit, memo: l.memo ?? undefined }; }),
    });
    await audit(c, { user: req.user!, action: "journal.create", entityType: "journal_entry", entityId: je.id, summary: `${je.entry_no} ${b.description}` });
    return je;
  });
  res.status(201).json(out);
}));

accountingRouter.post("/journal/:id/reverse", write, wrap(async (req, res) => {
  const b = z.object({ reason: z.string().trim().min(3, "Give a reason").max(200), date: isoDate.optional() }).parse(req.body);
  const out = await withTx(async (c) => {
    const rev = await reverseEntry(c, req.params.id, req.user!.id, b.reason, b.date);
    await audit(c, { user: req.user!, action: "journal.reverse", entityType: "journal_entry", entityId: req.params.id, summary: `Reversed as ${rev.entry_no}`, data: { reason: b.reason } });
    return rev;
  });
  res.status(201).json(out);
}));

// ---- Periods -----------------------------------------------------------------

accountingRouter.get("/periods", view, wrap(async (_req, res) => {
  res.json({ items: await query("select period_year as year, period_month as month, status, closed_at from accounting_periods where status = 'CLOSED' order by period_year desc, period_month desc") });
}));
const periodBody = z.object({ year: z.coerce.number().int().min(2000).max(2100), month: z.coerce.number().int().min(1).max(12) });
accountingRouter.post("/periods/close", write, wrap(async (req, res) => {
  const b = periodBody.parse(req.body);
  const [{ d: today }] = await query("select (now() at time zone 'Asia/Manila')::date::text as d");
  if (`${b.year}-${String(b.month).padStart(2, "0")}` >= today.slice(0, 7)) throw new AppError(409, "A month can only be closed after it has ended");
  await withTx(async (c) => {
    await c.query(
      `insert into accounting_periods (period_year, period_month, status, closed_by, closed_at) values ($1,$2,'CLOSED',$3,now())
       on conflict (period_year, period_month) do update set status='CLOSED', closed_by=$3, closed_at=now()`, [b.year, b.month, req.user!.id]);
    await audit(c, { user: req.user!, action: "period.close", entityType: "accounting_period", summary: `Closed ${b.year}-${String(b.month).padStart(2, "0")}` });
  });
  res.json({ ok: true });
}));
accountingRouter.post("/periods/reopen", requireRole(), wrap(async (req, res) => {
  const b = periodBody.parse(req.body);
  await withTx(async (c) => {
    await c.query("delete from accounting_periods where period_year = $1 and period_month = $2", [b.year, b.month]);
    await audit(c, { user: req.user!, action: "period.reopen", entityType: "accounting_period", summary: `Reopened ${b.year}-${String(b.month).padStart(2, "0")}` });
  });
  res.json({ ok: true });
}));

// ---- Statements --------------------------------------------------------------

accountingRouter.get("/trial-balance", view, wrap(async (req, res) => {
  const q = range.parse(req.query);
  const rows = await query(
    `select a.id, a.code, a.name, a.type,
            (coalesce(sum(l.debit) filter (where e.entry_date < $1), 0) - coalesce(sum(l.credit) filter (where e.entry_date < $1), 0))::float8 as opening,
            coalesce(sum(l.debit) filter (where e.entry_date between $1 and $2), 0)::float8 as debit,
            coalesce(sum(l.credit) filter (where e.entry_date between $1 and $2), 0)::float8 as credit
       from accounts a left join journal_lines l on l.account_id = a.id left join journal_entries e on e.id = l.entry_id and e.entry_date <= $2
      group by a.id order by a.code`, [q.from, q.to]);
  const out = rows.map((r: any) => ({ ...r, closing: r.opening + r.debit - r.credit })).filter((r: any) => r.opening || r.debit || r.credit);
  const t = out.reduce((s: any, r: any) => ({ debit: s.debit + r.debit, credit: s.credit + r.credit, closingDr: s.closingDr + Math.max(r.closing, 0), closingCr: s.closingCr + Math.max(-r.closing, 0) }), { debit: 0, credit: 0, closingDr: 0, closingCr: 0 });
  res.json({ rows: out, totals: t });
}));

accountingRouter.get("/ledger", view, wrap(async (req, res) => {
  const q = z.object({ accountId: uuid }).and(range).parse(req.query);
  const [a] = await query("select code, name, type from accounts where id = $1", [q.accountId]);
  if (!a) throw new AppError(404, "Account not found");
  const [{ opening }] = await query(
    `select (coalesce(sum(l.debit),0) - coalesce(sum(l.credit),0))::float8 as opening from journal_lines l join journal_entries e on e.id = l.entry_id
      where l.account_id = $1 and e.entry_date < $2`, [q.accountId, q.from]);
  const lines = await query(
    `select e.entry_date::text as entry_date, e.entry_no, e.id as entry_id, e.description, e.reference, l.debit::float8 as debit, l.credit::float8 as credit, l.memo,
            coalesce(cu.name, su.name) as party
       from journal_lines l join journal_entries e on e.id = l.entry_id
       left join customers cu on l.party_type = 'CUSTOMER' and cu.id = l.party_id left join suppliers su on l.party_type = 'SUPPLIER' and su.id = l.party_id
      where l.account_id = $1 and e.entry_date between $2 and $3 order by e.entry_date, e.entry_no, l.line_no`, [q.accountId, q.from, q.to]);
  let run = opening;
  res.json({ account: a, opening, rows: lines.map((l: any) => { run += l.debit - l.credit; return { ...l, balance: run }; }) });
}));

async function movement(from: string, to: string) {
  return query(
    `select a.code, a.name, a.type, a.group_name,
            (coalesce(sum(l.debit),0) - coalesce(sum(l.credit),0))::float8 as net
       from accounts a join journal_lines l on l.account_id = a.id join journal_entries e on e.id = l.entry_id
      where e.entry_date between $1 and $2 and a.type in ('INCOME','COGS','EXPENSE') group by a.id order by a.code`, [from, to]);
}

accountingRouter.get("/income-statement", view, wrap(async (req, res) => {
  const q = range.parse(req.query);
  const rows = await movement(q.from, q.to);
  const pick = (t: string) => rows.filter((r: any) => r.type === t).map((r: any) => ({ code: r.code, name: r.name, amount: t === "INCOME" ? -r.net : r.net }));
  const tax = rows.filter((r: any) => r.type === "EXPENSE" && r.code.startsWith("7")).map((r: any) => ({ code: r.code, name: r.name, amount: r.net }));
  const revenue = pick("INCOME"), cogs = pick("COGS"), opex = pick("EXPENSE").filter((r: any) => !r.code.startsWith("7"));
  const t = (a: { amount: number }[]) => a.reduce((s, r) => s + r.amount, 0);
  const gross = t(revenue) - t(cogs), preTax = gross - t(opex), taxBooked = t(tax);
  const [{ it }] = await query("select income_tax_rate::float8 as it from company_settings where id = 1");
  res.json({ revenue, cogs, opex, tax, totals: { revenue: t(revenue), cogs: t(cogs), gross_profit: gross, opex: t(opex), pre_tax: preTax, tax_booked: taxBooked, net_income: preTax - taxBooked },
    estimate: { rate: it, income_tax: Math.max(0, preTax) * it / 100 } });
}));

accountingRouter.get("/balance-sheet", view, wrap(async (req, res) => {
  const q = z.object({ asOf: isoDate }).parse(req.query);
  const rows = await query(
    `select a.code, a.name, a.type, a.group_name, (coalesce(sum(l.debit),0) - coalesce(sum(l.credit),0))::float8 as net
       from accounts a join journal_lines l on l.account_id = a.id join journal_entries e on e.id = l.entry_id and e.entry_date <= $1
      group by a.id order by a.code`, [q.asOf]);
  const of = (t: string, sign: number) => rows.filter((r: any) => r.type === t && Math.abs(r.net) > 0.004).map((r: any) => ({ code: r.code, name: r.name, group: r.group_name, amount: sign * r.net }));
  const assets = of("ASSET", 1), liabilities = of("LIABILITY", -1), equity = of("EQUITY", -1);
  const inc = rows.filter((r: any) => r.type === "INCOME").reduce((s: number, r: any) => s - r.net, 0);
  const cost = rows.filter((r: any) => r.type === "COGS" || r.type === "EXPENSE").reduce((s: number, r: any) => s + r.net, 0);
  const t = (a: { amount: number }[]) => a.reduce((s, r) => s + r.amount, 0);
  const current = inc - cost;
  res.json({ assets, liabilities, equity, current_earnings: current,
    totals: { assets: t(assets), liabilities: t(liabilities), equity: t(equity) + current, liabilities_and_equity: t(liabilities) + t(equity) + current },
    balanced: Math.abs(t(assets) - (t(liabilities) + t(equity) + current)) < 0.005 });
}));

// ---- BIR reports -------------------------------------------------------------

/** Sales book: every invoice and credit note, with the VAT breakdown. Basis for SLSP and the VAT return. */
accountingRouter.get("/sales-book", view, wrap(async (req, res) => {
  const q = range.parse(req.query);
  const rows = await query(
    `select * from (
       select (i.issued_at at time zone 'Asia/Manila')::date::text as date, i.invoice_no as doc_no, 'Invoice' as kind, coalesce(i.bill_to_name, cu.name) as party, coalesce(i.bill_to_tin, cu.tin) as tin,
              i.total::float8 as gross, i.vatable_sales::float8 as vatable, i.vat_exempt_sales::float8 as exempt, i.zero_rated_sales::float8 as zero, i.vat_amount::float8 as vat
         from invoices i join customers cu on cu.id = i.customer_id where i.status <> 'VOID'
       union all
       select (n.issued_at at time zone 'Asia/Manila')::date::text, n.credit_no, 'Credit note', cu.name, cu.tin,
              -n.amount::float8, case when i.vat_type = 'VATABLE' then -n.net_amount::float8 else 0 end, case when i.vat_type = 'VAT_EXEMPT' then -n.net_amount::float8 else 0 end,
              case when i.vat_type = 'ZERO_RATED' then -n.net_amount::float8 else 0 end, -n.vat_amount::float8
         from credit_notes n join invoices i on i.id = n.invoice_id join customers cu on cu.id = n.customer_id where n.status = 'POSTED') x
      where date between $1 and $2 order by date, doc_no`, [q.from, q.to]);
  res.json({ rows });
}));

accountingRouter.get("/purchase-book", view, wrap(async (req, res) => {
  const q = range.parse(req.query);
  const rows = await query(
    `select b.bill_date::text as date, b.bill_no as doc_no, coalesce(b.supplier_ref, '') as supplier_ref, s.name as party, s.tin, b.source_type,
            b.gross::float8 as gross, b.net_amount::float8 as net, b.vat_amount::float8 as vat, b.vat_type
       from ap_bills b join suppliers s on s.id = b.supplier_id where b.status <> 'VOID' and b.bill_date between $1 and $2 order by b.bill_date, b.bill_no`, [q.from, q.to]);
  res.json({ rows });
}));

/** The numbers that go on BIR Form 2550M / 2550Q. */
accountingRouter.get("/vat-summary", view, wrap(async (req, res) => {
  const q = range.parse(req.query);
  const [s] = await query(
    `select coalesce(sum(vatable),0)::float8 as vatable, coalesce(sum(exempt),0)::float8 as exempt, coalesce(sum(zero),0)::float8 as zero, coalesce(sum(vat),0)::float8 as output_vat, coalesce(sum(gross),0)::float8 as gross
       from (
         select (i.issued_at at time zone 'Asia/Manila')::date as d, i.total as gross, i.vatable_sales as vatable, i.vat_exempt_sales as exempt, i.zero_rated_sales as zero, i.vat_amount as vat from invoices i where i.status <> 'VOID'
         union all
         select (n.issued_at at time zone 'Asia/Manila')::date, -n.amount, case when i.vat_type='VATABLE' then -n.net_amount else 0 end, case when i.vat_type='VAT_EXEMPT' then -n.net_amount else 0 end,
                case when i.vat_type='ZERO_RATED' then -n.net_amount else 0 end, -n.vat_amount from credit_notes n join invoices i on i.id = n.invoice_id where n.status = 'POSTED') x
      where d between $1 and $2`, [q.from, q.to]);
  const [p] = await query("select coalesce(sum(vat_amount),0)::float8 as input_vat, coalesce(sum(net_amount) filter (where vat_amount > 0),0)::float8 as vatable_purchases from ap_bills where status <> 'VOID' and bill_date between $1 and $2", [q.from, q.to]);
  const [co] = await query("select tax_type, vat_rate::float8 as vat_rate from company_settings where id = 1");
  const payable = s.output_vat - p.input_vat;
  res.json({ tax_type: co.tax_type, vat_rate: co.vat_rate, sales: s, purchases: p, vat_payable: payable });
}));

/** QAP (tax we withheld from suppliers) and SAWT (tax customers withheld from us), grouped by party and ATC. */
accountingRouter.get("/withholding", view, wrap(async (req, res) => {
  const q = z.object({ direction: z.enum(["WITHHELD_BY_US", "WITHHELD_FROM_US"]) }).and(range).parse(req.query);
  const rows = await query(
    `select coalesce(s.name, cu.name) as party, coalesce(s.tin, cu.tin) as tin, w.atc, w.rate::float8 as rate,
            sum(w.income_payment)::float8 as income_payment, sum(w.amount)::float8 as tax, count(*)::int as entries
       from withholding_entries w left join suppliers s on w.party_type = 'SUPPLIER' and s.id = w.party_id left join customers cu on w.party_type = 'CUSTOMER' and cu.id = w.party_id
      where w.direction = $1 and not w.is_void and w.entry_date between $2 and $3 group by 1, 2, w.atc, w.rate order by 1, w.atc`, [q.direction, q.from, q.to]);
  res.json({ rows });
}));

/** Data for BIR Form 2307 that we issue to a supplier whose tax we withheld, for one quarter. */
accountingRouter.get("/certificate-2307", view, wrap(async (req, res) => {
  const q = z.object({ supplierId: uuid, year: z.coerce.number().int().min(2000).max(2100), quarter: z.coerce.number().int().min(1).max(4) }).parse(req.query);
  const from = `${q.year}-${String((q.quarter - 1) * 3 + 1).padStart(2, "0")}-01`;
  const [sup] = await query("select name, tin, address from suppliers where id = $1", [q.supplierId]);
  if (!sup) throw new AppError(404, "Supplier not found");
  const rows = await query(
    `select w.atc, a.description, w.rate::float8 as rate, extract(month from w.entry_date)::int - ($3 - 1) * 3 as month_in_quarter,
            sum(w.income_payment)::float8 as income_payment, sum(w.amount)::float8 as tax
       from withholding_entries w left join atc_codes a on a.code = w.atc
      where w.direction = 'WITHHELD_BY_US' and not w.is_void and w.party_id = $1 and w.entry_date >= $2::date and w.entry_date < ($2::date + interval '3 months')
      group by w.atc, a.description, w.rate, month_in_quarter order by w.atc, month_in_quarter`, [q.supplierId, from, q.quarter]);
  res.json({ supplier: sup, year: q.year, quarter: q.quarter, rows });
}));

/** Percentage tax for companies that are not VAT-registered (BIR Form 2551Q). */
accountingRouter.get("/percentage-tax", view, wrap(async (req, res) => {
  const q = range.parse(req.query);
  const [co] = await query("select tax_type, percentage_tax_rate::float8 as rate from company_settings where id = 1");
  const [g] = await query(
    `select coalesce(sum(gross),0)::float8 as gross from (
       select (i.issued_at at time zone 'Asia/Manila')::date as d, i.total as gross from invoices i where i.status <> 'VOID'
       union all select (n.issued_at at time zone 'Asia/Manila')::date, -n.amount from credit_notes n where n.status = 'POSTED') x where d between $1 and $2`, [q.from, q.to]);
  res.json({ tax_type: co.tax_type, rate: co.rate, gross_sales: g.gross, tax_due: co.tax_type === "NON_VAT" ? Math.round(g.gross * co.rate) / 100 : 0 });
}));

accountingRouter.get("/ap-aging", view, wrap(async (req, res) => {
  const q = z.object({ asOf: isoDate }).parse(req.query);
  const rows = await query(
    `select s.name as supplier, s.tin,
            sum(b.gross - b.paid) filter (where $1::date - coalesce(b.due_date, b.bill_date) <= 0)::float8 as current,
            sum(b.gross - b.paid) filter (where $1::date - coalesce(b.due_date, b.bill_date) between 1 and 30)::float8 as d30,
            sum(b.gross - b.paid) filter (where $1::date - coalesce(b.due_date, b.bill_date) between 31 and 60)::float8 as d60,
            sum(b.gross - b.paid) filter (where $1::date - coalesce(b.due_date, b.bill_date) between 61 and 90)::float8 as d90,
            sum(b.gross - b.paid) filter (where $1::date - coalesce(b.due_date, b.bill_date) > 90)::float8 as over90,
            sum(b.gross - b.paid)::float8 as total
       from ap_bills b join suppliers s on s.id = b.supplier_id where b.status in ('OPEN','PARTIAL') and b.bill_date <= $1 group by s.id order by s.name`, [q.asOf]);
  res.json({ rows: rows.map((r: any) => ({ ...r, current: sum(r.current), d30: sum(r.d30), d60: sum(r.d60), d90: sum(r.d90), over90: sum(r.over90) })) });
}));

// ---- Health and inventory sync ----------------------------------------------

async function inventoryFigures() {
  const [g] = await query(
    `select (coalesce(sum(l.debit),0) - coalesce(sum(l.credit),0))::float8 as gl from journal_lines l join accounts a on a.id = l.account_id where a.code = $1`, [ACCT.INVENTORY]);
  const [s] = await query(
    `select coalesce(sum(b.qty_pcs * p.cost_price / (p.pcs_per_pack * p.packs_per_box)), 0)::float8 as stock
       from stock_balances b join products p on p.id = b.product_id`);
  return { gl: g.gl, stock: s.stock };
}

accountingRouter.get("/health", view, wrap(async (_req, res) => {
  const warnings: string[] = [];
  const [np] = await query("select count(*)::int as n from products where is_active and cost_price <= 0");
  if (np.n) warnings.push(`${np.n} active product${np.n === 1 ? " has" : "s have"} no cost price, so cost of goods sold and inventory are understated for them.`);
  const [co] = await query("select legal_name, tin, address, tax_type, atp_no from company_settings where id = 1");
  if (!co.tin) warnings.push("The company TIN is not set. Invoices and BIR reports need it (Accounting > Company & tax).");
  if (!co.address) warnings.push("The registered business address is not set.");
  if (co.tax_type === "VAT" && !co.atp_no) warnings.push("No BIR Authority to Print / invoice series is recorded, so printed invoices will not show it.");
  const [nc] = await query("select count(*)::int as n from customers where is_active and tin is null and vat_type = 'VATABLE'");
  if (nc.n) warnings.push(`${nc.n} active customer${nc.n === 1 ? " has" : "s have"} no TIN. Invoices over the BIR threshold need the buyer's TIN.`);
  const [ni] = await query("select count(*)::int as n from invoices i where i.status <> 'VOID' and not exists (select 1 from journal_entries e where e.source_type = 'INVOICE' and e.source_id = i.id)");
  if (ni.n) warnings.push(`${ni.n} invoice${ni.n === 1 ? " was" : "s were"} issued before the books were switched on and ${ni.n === 1 ? "is" : "are"} not in the ledger.`);
  const inv = await inventoryFigures();
  if (Math.abs(inv.gl - inv.stock) >= 0.5) warnings.push(`Inventory in the books (${inv.gl.toFixed(2)}) differs from the stock valuation (${inv.stock.toFixed(2)}). Use "Sync inventory" to post the opening balance.`);
  res.json({ warnings, inventory: inv });
}));

/** Posts the difference between stock valuation and the inventory account as an opening balance (or correction) against Opening Balance Equity. */
accountingRouter.post("/sync-inventory", write, wrap(async (req, res) => {
  const out = await withTx(async (c) => {
    const { rows: [g] } = await c.query(`select (coalesce(sum(l.debit),0) - coalesce(sum(l.credit),0))::float8 as gl from journal_lines l join accounts a on a.id = l.account_id where a.code = $1`, [ACCT.INVENTORY]);
    const { rows: [s] } = await c.query(`select coalesce(sum(b.qty_pcs * p.cost_price / (p.pcs_per_pack * p.packs_per_box)), 0)::float8 as stock from stock_balances b join products p on p.id = b.product_id`);
    const diff = Math.round((s.stock - g.gl) * 100) / 100;
    if (Math.abs(diff) < 0.01) return { posted: false, difference: 0 };
    const { rows: [d] } = await c.query("select (now() at time zone 'Asia/Manila')::date::text as d");
    const je = await postJournal(c, {
      date: d.d, description: "Inventory brought in line with the stock valuation (opening balance)", sourceType: "OPENING", userId: req.user!.id,
      lines: [{ account: ACCT.INVENTORY, debit: diff > 0 ? diff : 0, credit: diff < 0 ? -diff : 0 }, { account: ACCT.OPENING_EQUITY, debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0 }],
    });
    await audit(c, { user: req.user!, action: "inventory.sync", entityType: "journal_entry", entityId: je.id, summary: `Inventory synced by ${diff.toFixed(2)}` });
    return { posted: true, difference: diff, entry_no: je.entry_no };
  });
  res.json(out);
}));
