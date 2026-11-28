import type { PoolClient } from "pg";
import { AppError } from "../lib/errors";
import { round2, toCents } from "../lib/money";
import { postJournal } from "./ledger";

/** Books one payroll (a pay run, 13th month or final pay): expense up, withholdings and contributions owed, cash out. */
export interface PayTotals { expense: number; tax: number; contributions: number; other: number; net: number }
export async function postPayroll(c: PoolClient, o: { date: string; description: string; reference: string; sourceType: string; sourceId: string; userId: string | null; cashAccount: "1000" | "1010"; expenseAccount: "6000" | "6020"; t: PayTotals }) {
  const credits = toCents(o.t.tax) + toCents(o.t.contributions) + toCents(o.t.other);
  const cash = toCents(o.t.expense) - credits;
  if (cash <= 0) throw new AppError(409, "Nothing to post: take-home pay is zero");
  if (Math.abs(cash - toCents(o.t.net)) > 5) throw new AppError(409, "The payslip totals don't add up to the net pay, so this can't be posted. Rebuild the payslips first.");
  return postJournal(c, {
    date: o.date, description: o.description, reference: o.reference, sourceType: o.sourceType, sourceId: o.sourceId, userId: o.userId,
    lines: [
      { account: o.expenseAccount, debit: round2(o.t.expense), memo: "Salaries and wages" },
      { account: "2210", credit: round2(o.t.tax), memo: "Withholding tax on compensation" },
      { account: "2220", credit: round2(o.t.contributions), memo: "SSS / PhilHealth / Pag-IBIG (employee share)" },
      { account: "2230", credit: round2(o.t.other), memo: "Loans and other deductions" },
      { account: o.cashAccount, credit: cash / 100, memo: "Net pay released" },
    ],
  });
}
