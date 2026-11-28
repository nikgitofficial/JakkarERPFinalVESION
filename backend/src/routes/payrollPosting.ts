import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";
import { reverseEntry } from "../services/ledger";
import { postPayroll } from "../services/payrollJournal";

/** Posting a finalized pay run to the books. HR or Finance can do it. Mounted before the HR-only payroll router. */
export const payrollPostingRouter = Router();
uuidParams(payrollPostingRouter, "id");
const gate = [requireAuth, requireRole("hr", "finance")];
const body = z.object({ cashAccount: z.enum(["1000", "1010"]).default("1010") });

payrollPostingRouter.post("/periods/:id/post", ...gate, wrap(async (req, res) => {
  const b = body.parse(req.body ?? {});
  const out = await withTx(async (c) => {
    const { rows: [p] } = await c.query("select id, period_no, status, pay_date::text as pay_date, journal_entry_id from payroll_periods where id = $1 for update", [req.params.id]);
    if (!p) throw new AppError(404, "Payroll period not found");
    if (p.status !== "FINALIZED") throw new AppError(409, "Finalize the payroll run first, then post it to the books");
    if (p.journal_entry_id) throw new AppError(409, `${p.period_no} is already posted`);
    const { rows: [t] } = await c.query(
      `select coalesce(sum(gross - absence_deduction - late_deduction),0)::float8 as expense, coalesce(sum(tax),0)::float8 as tax, coalesce(sum(sss + philhealth + pagibig),0)::float8 as contributions,
              coalesce(sum(other_deductions),0)::float8 as other, coalesce(sum(net),0)::float8 as net from payslips where period_id = $1`, [p.id]);
    const je = await postPayroll(c, { date: p.pay_date, description: `Payroll ${p.period_no}`, reference: p.period_no, sourceType: "PAYROLL", sourceId: p.id, userId: req.user!.id, cashAccount: b.cashAccount, expenseAccount: "6000", t });
    await c.query("update payroll_periods set journal_entry_id = $2, posted_at = now() where id = $1", [p.id, je.id]);
    await audit(c, { user: req.user!, action: "payroll.post", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no} posted as ${je.entry_no}` });
    return { entry_no: je.entry_no, id: je.id };
  });
  res.status(201).json(out);
}));

payrollPostingRouter.post("/periods/:id/unpost", ...gate, wrap(async (req, res) => {
  await withTx(async (c) => {
    const { rows: [p] } = await c.query("select id, period_no, journal_entry_id from payroll_periods where id = $1 for update", [req.params.id]);
    if (!p) throw new AppError(404, "Payroll period not found");
    if (!p.journal_entry_id) throw new AppError(409, `${p.period_no} is not posted`);
    await reverseEntry(c, p.journal_entry_id, req.user!.id, `Payroll ${p.period_no} un-posted`);
    await c.query("update payroll_periods set journal_entry_id = null, posted_at = null where id = $1", [p.id]);
    await audit(c, { user: req.user!, action: "payroll.unpost", entityType: "payroll_period", entityId: p.id, summary: `${p.period_no} removed from the books` });
  });
  res.json({ ok: true });
}));

payrollPostingRouter.get("/periods/:id/posting", ...gate, wrap(async (req, res) => {
  const [p] = await query("select p.journal_entry_id, p.posted_at, j.entry_no from payroll_periods p left join journal_entries j on j.id = p.journal_entry_id where p.id = $1", [req.params.id]);
  if (!p) throw new AppError(404, "Payroll period not found");
  res.json({ posted: !!p.journal_entry_id, entry_no: p.entry_no ?? null, posted_at: p.posted_at });
}));
