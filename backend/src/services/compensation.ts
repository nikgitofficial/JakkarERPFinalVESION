/** Pay arithmetic for the HR module. Pure functions, so they can be tested without a database. */
export type PayType = "MONTHLY" | "DAILY" | "HOURLY";
export interface RateInput { payType: PayType; rate: number; hoursPerDay: number; daysPerYear: number }

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** DOLE method: daily = monthly x 12 / days per year (261, 313 or 365); hourly = daily / hours per day. */
export function rates({ payType, rate, hoursPerDay, daysPerYear }: RateInput) {
  const monthly = payType === "MONTHLY" ? rate : payType === "DAILY" ? (rate * daysPerYear) / 12 : (rate * hoursPerDay * daysPerYear) / 12;
  const daily = payType === "DAILY" ? rate : payType === "HOURLY" ? rate * hoursPerDay : (monthly * 12) / daysPerYear;
  const hourly = payType === "HOURLY" ? rate : daily / hoursPerDay;
  return { monthly: r2(monthly), semiMonthly: r2(monthly / 2), daily: r2(daily), hourly: r2(hourly), annual: r2(monthly * 12), weekly: r2((monthly * 12) / 52) };
}

// Statutory tables. They change by law, so they live here and nowhere else. Check them against the agencies' current circulars.
const SSS = { rateEmployee: 0.05, rateEmployer: 0.10, minMsc: 5000, maxMsc: 35000, step: 500 };
const PHILHEALTH = { rate: 0.05, floor: 10000, ceiling: 100000 };
const PAGIBIG = { rate: 0.02, lowRate: 0.01, lowLimit: 1500, maxBase: 10000 };
/** Annual withholding tax on compensation, 2023 onward (TRAIN). */
const TAX: { over: number; base: number; rate: number }[] = [
  { over: 0, base: 0, rate: 0 }, { over: 250_000, base: 0, rate: 0.15 }, { over: 400_000, base: 22_500, rate: 0.20 },
  { over: 800_000, base: 102_500, rate: 0.25 }, { over: 2_000_000, base: 402_500, rate: 0.30 }, { over: 8_000_000, base: 2_202_500, rate: 0.35 },
];

/** Annual withholding tax on annual taxable compensation. */
export function annualTax(taxableAnnual: number): number {
  const b = [...TAX].reverse().find((x) => taxableAnnual >= x.over)!;
  return b.base + (taxableAnnual - b.over) * b.rate;
}

/** Statutory deductions for one month on a monthly salary (employee side), for payroll to split across cut-offs. */
export const statutoryMonthly = (m: number, f: { sss: boolean; philhealth: boolean; pagibig: boolean }, manual?: ManualAmounts) => {
  const e = payrollEstimate({ monthly: m, allowance: 0, sss: f.sss, philhealth: f.philhealth, pagibig: f.pagibig, minimumWage: true, manual });
  return { sss: e.sss.employee, philhealth: e.philhealth.employee, pagibig: e.pagibig.employee };
};

/** Monthly amounts typed by HR for one employee. A number (even 0) replaces the table figure; null/undefined keeps it. */
export interface ManualAmounts { sss?: number | null; philhealth?: number | null; pagibig?: number | null; tax?: number | null }
export interface EstimateInput { monthly: number; allowance: number; sss: boolean; philhealth: boolean; pagibig: boolean; minimumWage: boolean; manual?: ManualAmounts }

/** Monthly deductions and take-home, as an estimate for the HR screen. Payroll runs are not part of this module. */
export function payrollEstimate(i: EstimateInput) {
  const m = i.monthly;
  const msc = Math.min(SSS.maxMsc, Math.max(SSS.minMsc, Math.round(m / SSS.step) * SSS.step));
  const man = i.manual ?? {};
  const sssEe = man.sss != null ? r2(man.sss) : i.sss ? r2(msc * SSS.rateEmployee) : 0, sssEr = i.sss ? r2(msc * SSS.rateEmployer) : 0;
  const phBase = Math.min(PHILHEALTH.ceiling, Math.max(PHILHEALTH.floor, m));
  const phEe = man.philhealth != null ? r2(man.philhealth) : i.philhealth ? r2((phBase * PHILHEALTH.rate) / 2) : 0, phEr = i.philhealth ? r2((phBase * PHILHEALTH.rate) / 2) : 0;
  const piBase = Math.min(m, PAGIBIG.maxBase), piRate = m <= PAGIBIG.lowLimit ? PAGIBIG.lowRate : PAGIBIG.rate;
  const piEe = man.pagibig != null ? r2(man.pagibig) : i.pagibig ? r2(piBase * piRate) : 0, piEr = i.pagibig ? r2(piBase * PAGIBIG.rate) : 0;
  const taxMonthly = man.tax != null ? r2(man.tax) : i.minimumWage ? 0 : r2(annualTax(Math.max(0, (m - sssEe - phEe - piEe) * 12)) / 12);
  const gross = r2(m + i.allowance), deductions = r2(sssEe + phEe + piEe + taxMonthly), net = r2(gross - deductions);
  return {
    sss: { employee: sssEe, employer: sssEr, msc }, philhealth: { employee: phEe, employer: phEr }, pagibig: { employee: piEe, employer: piEr },
    withholdingTax: taxMonthly, grossMonthly: gross, deductionsMonthly: deductions, netMonthly: net, netPerCutoff: r2(net / 2),
  };
}
