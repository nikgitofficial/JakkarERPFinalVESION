import { annualTax, rates, statutoryMonthly, type ManualAmounts, type PayType } from "./compensation";

/** Payroll arithmetic for one employee and one cut-off. Pure, so it is tested without a database. */
export interface PayDay {
  date: string;
  employed: boolean;                       // false before the hire date or after separation
  rest: boolean;                           // weekly rest day
  holiday: "REGULAR" | "SPECIAL" | null;
  att: null | { status: "PRESENT" | "ABSENT" | "LEAVE_PAID" | "LEAVE_UNPAID"; lateMin: number; underMin: number; otHours: number; workedHours: number | null };
}
export interface PayInput {
  payType: PayType; rate: number; hoursPerDay: number; daysPerYear: number; allowanceMonthly: number;
  frequency: "SEMI_MONTHLY" | "MONTHLY" | "WEEKLY";
  deductSss: boolean; deductPhilhealth: boolean; deductPagibig: boolean; minimumWage: boolean;
  days: PayDay[];
  lines: { kind: "EARNING" | "DEDUCTION"; amount: number; taxable: boolean }[];
  /** Absence and late/undertime come from HR instead of attendance. Null = automatic (or 0 when manualDeductions is on). */
  /** Monthly SSS / PhilHealth / Pag-IBIG / tax typed on the employee record; split across the cut-offs like the tables are. */
  statutoryManual?: ManualAmounts;
  manualDeductions?: boolean; absenceManual?: number | null; lateManual?: number | null;
}

export const PERIODS_PER_YEAR = { SEMI_MONTHLY: 24, MONTHLY: 12, WEEKLY: 52 } as const;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Pay as a multiple of the hourly rate for work on that kind of day (first eight hours). */
export const dayMultiplier = (rest: boolean, holiday: PayDay["holiday"]) =>
  holiday === "REGULAR" ? (rest ? 2.6 : 2.0) : holiday === "SPECIAL" ? (rest ? 1.5 : 1.3) : rest ? 1.3 : 1.0;
/** Overtime hours: 125% on an ordinary day, otherwise the day's rate plus 30%. */
export const overtimeMultiplier = (rest: boolean, holiday: PayDay["holiday"]) => (!rest && !holiday ? 1.25 : dayMultiplier(rest, holiday) * 1.3);

export function computePayslip(i: PayInput) {
  const r = rates({ payType: i.payType, rate: i.rate, hoursPerDay: i.hoursPerDay, daysPerYear: i.daysPerYear });
  const monthlyPaid = i.payType === "MONTHLY";
  const ppy = PERIODS_PER_YEAR[i.frequency];
  let basic = monthlyPaid ? (r.monthly * 12) / ppy : 0;
  let absence = 0, late = 0, premium = 0, ot = 0, worked = 0, absent = 0, leave = 0, lateMin = 0, otHours = 0;
  for (const d of i.days) {
    const working = !d.rest && !d.holiday;                 // an ordinary working day
    const a = d.att;
    if (!d.employed) { if (monthlyPaid && !d.rest) absence += r.daily; continue; }
    const present = a?.status === "PRESENT" || (monthlyPaid && !a && working);   // monthly staff are taken as present unless marked
    if (a?.status === "ABSENT") { if (working) { absent += 1; if (monthlyPaid) absence += r.daily; } }
    if (a?.status === "LEAVE_UNPAID") { leave += 1; if (monthlyPaid && working) absence += r.daily; }
    if (a?.status === "LEAVE_PAID") { leave += 1; if (!monthlyPaid && working) basic += r.daily; }
    if (!monthlyPaid) {
      // Daily and hourly staff are paid for days worked, paid leave, and regular holidays that fall on a working day.
      if (present && !d.rest) basic += r.daily;
      else if (!present && d.holiday === "REGULAR" && !d.rest && a?.status !== "ABSENT") basic += r.daily;
    }
    if (a?.status === "PRESENT") {
      worked += 1;
      const hours = Math.min(a.workedHours ?? i.hoursPerDay, i.hoursPerDay);
      const included = monthlyPaid ? (d.rest ? 0 : 1) : (!d.rest ? 1 : 0);
      premium += hours * r.hourly * (dayMultiplier(d.rest, d.holiday) - included);
      late += ((a.lateMin + a.underMin) / 60) * r.hourly; lateMin += a.lateMin + a.underMin;
      ot += a.otHours * r.hourly * overtimeMultiplier(d.rest, d.holiday); otHours += a.otHours;
    }
  }
  const allowance = (i.allowanceMonthly * 12) / ppy;
  const earnLines = i.lines.filter((l) => l.kind === "EARNING"), dedLines = i.lines.filter((l) => l.kind === "DEDUCTION");
  const otherEarn = earnLines.reduce((s, l) => s + l.amount, 0), otherDed = dedLines.reduce((s, l) => s + l.amount, 0);
  const st = statutoryMonthly(r.monthly, { sss: i.deductSss, philhealth: i.deductPhilhealth, pagibig: i.deductPagibig }, i.statutoryManual);
  const f = 12 / ppy;                                       // a month's contribution shared across the cut-offs
  const sss = r2(st.sss * f), philhealth = r2(st.philhealth * f), pagibig = r2(st.pagibig * f);
  if (i.manualDeductions || i.absenceManual != null) absence = i.absenceManual ?? 0;
  if (i.manualDeductions || i.lateManual != null) late = i.lateManual ?? 0;
  basic = r2(basic); absence = r2(absence); late = r2(late); premium = r2(premium); ot = r2(ot);
  const taxable = basic - absence - late + premium + ot + earnLines.filter((l) => l.taxable).reduce((s, l) => s + l.amount, 0) - sss - philhealth - pagibig;
  const tax = i.statutoryManual?.tax != null ? r2(i.statutoryManual.tax * f) : i.minimumWage ? 0 : r2(Math.max(0, annualTax(Math.max(0, taxable) * ppy)) / ppy);
  const gross = r2(basic + premium + ot + allowance + otherEarn);
  const totalDed = r2(absence + late + sss + philhealth + pagibig + tax + otherDed);
  return {
    rates: r, basic, overtime: ot, premium, allowance: r2(allowance), otherEarnings: r2(otherEarn), gross, absenceDeduction: absence, lateDeduction: late,
    sss, philhealth, pagibig, tax, otherDeductions: r2(otherDed), totalDeductions: totalDed, net: r2(gross - totalDed),
    daysWorked: worked, absentDays: absent, leaveDays: leave, lateMinutes: Math.round(lateMin), otHours: r2(otHours),
  };
}

/** Late and undertime against the shift, and the hours actually worked, from clock times ("HH:MM"). */
export function clockMinutes(shiftStart: string, shiftEnd: string, breakMinutes: number, timeIn: string, timeOut: string) {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const s = m(shiftStart), e0 = m(shiftEnd), e = e0 <= s ? e0 + 1440 : e0;
  const tin = m(timeIn); let tout = m(timeOut); if (tout <= tin) tout += 1440;
  const late = Math.max(0, tin - s), under = Math.max(0, e - tout);
  const worked = Math.max(0, tout - tin - breakMinutes) / 60;
  return { late, under, worked: r2(worked) };
}

/**
 * What the time logs suggest against the employee's shift, in minutes: late (in after shift start), undertime
 * (out before shift end) and overtime (out after shift end). These are only hints; HR types the real figures.
 */
export function logTags(shiftStart: string, shiftEnd: string, timeIn: string, timeOut: string | null) {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const s = m(shiftStart), e0 = m(shiftEnd), e = e0 <= s ? e0 + 1440 : e0;
  const tin = m(timeIn);
  const late = Math.max(0, tin - s);
  if (!timeOut) return { late, under: 0, over: 0 };
  let tout = m(timeOut); if (tout <= tin) tout += 1440;
  return { late, under: Math.max(0, e - tout), over: Math.max(0, tout - e) };
}

/** Weekly rest days by working-day factor: 313 = Sunday, 261 = Saturday and Sunday, 365 = none. Date is "YYYY-MM-DD". */
export function isRestDay(date: string, daysPerYear: number) {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return daysPerYear === 365 ? false : daysPerYear === 261 ? dow === 0 || dow === 6 : dow === 0;
}
