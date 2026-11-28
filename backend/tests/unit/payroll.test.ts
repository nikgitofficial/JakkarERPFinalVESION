import { describe, expect, it } from "vitest";
import { clockMinutes, computePayslip, dayMultiplier, isRestDay, overtimeMultiplier, type PayDay, type PayInput } from "../../src/services/payroll";

const day = (date: string, o: Partial<PayDay> = {}): PayDay => ({ date, employed: true, rest: isRestDay(date, 313), holiday: null, att: null, ...o });
const present = (o: Partial<NonNullable<PayDay["att"]>> = {}) => ({ status: "PRESENT" as const, lateMin: 0, underMin: 0, otHours: 0, workedHours: 8, ...o });
const base = (o: Partial<PayInput>): PayInput => ({ payType: "MONTHLY", rate: 26000, hoursPerDay: 8, daysPerYear: 313, allowanceMonthly: 0, frequency: "SEMI_MONTHLY",
  deductSss: true, deductPhilhealth: true, deductPagibig: true, minimumWage: false, days: [], lines: [], ...o });

describe("multipliers", () => {
  it("follow the DOLE table", () => {
    expect(dayMultiplier(false, null)).toBe(1); expect(dayMultiplier(true, null)).toBe(1.3); expect(dayMultiplier(false, "SPECIAL")).toBe(1.3);
    expect(dayMultiplier(false, "REGULAR")).toBe(2); expect(dayMultiplier(true, "REGULAR")).toBe(2.6); expect(dayMultiplier(true, "SPECIAL")).toBe(1.5);
    expect(overtimeMultiplier(false, null)).toBe(1.25); expect(overtimeMultiplier(true, null)).toBeCloseTo(1.69, 5); expect(overtimeMultiplier(false, "REGULAR")).toBeCloseTo(2.6, 5);
  });
  it("rest days follow the working-day factor", () => {
    expect(isRestDay("2026-11-01", 313)).toBe(true); expect(isRestDay("2026-11-07", 313)).toBe(false); expect(isRestDay("2026-11-07", 261)).toBe(true); expect(isRestDay("2026-11-01", 365)).toBe(false);
  });
  it("clock times give late, undertime and hours worked", () => {
    expect(clockMinutes("08:00", "17:00", 60, "08:30", "17:00")).toEqual({ late: 30, under: 0, worked: 7.5 });
    expect(clockMinutes("08:00", "17:00", 60, "08:00", "16:00")).toEqual({ late: 0, under: 60, worked: 7 });
    expect(clockMinutes("22:00", "06:00", 60, "22:00", "06:00").worked).toBe(7);   // night shift
  });
});

describe("monthly-paid payslip", () => {
  const days = [day("2026-11-02"), day("2026-11-03", { att: { status: "ABSENT", lateMin: 0, underMin: 0, otHours: 0, workedHours: null } }), day("2026-11-04", { att: present({ lateMin: 30, workedHours: 7.5 }) }),
    day("2026-11-05", { att: present({ otHours: 2 }) }), day("2026-11-08", { att: present() }), day("2026-11-10", { holiday: "REGULAR", att: present() })];
  const p = computePayslip(base({ days }));
  it("starts from half the month and applies each event", () => {
    expect(p.basic).toBe(13000);
    expect(p.absenceDeduction).toBeCloseTo(996.81, 2);
    expect(p.lateDeduction).toBeCloseTo(62.3, 1);
    expect(p.overtime).toBeCloseTo(2 * 124.6 * 1.25, 0);
    expect(p.premium).toBeCloseTo(8 * 124.6 * 1.3 + 8 * 124.6 * 1, 0);     // Sunday work + regular holiday work
    expect(p.absentDays).toBe(1); expect(p.daysWorked).toBe(4); expect(p.lateMinutes).toBe(30);
  });
  it("adds up", () => {
    expect(p.gross).toBeCloseTo(p.basic + p.premium + p.overtime, 2);
    expect(p.net).toBeCloseTo(p.gross - p.totalDeductions, 2);
    expect(p.sss).toBeCloseTo(650, 2); expect(p.philhealth).toBeCloseTo(325, 2); expect(p.pagibig).toBeCloseTo(100, 2);
  });
  it("a day before the hire date is deducted; manual lines count", () => {
    const q = computePayslip(base({ days: [day("2026-11-02", { employed: false }), day("2026-11-03")], lines: [{ kind: "DEDUCTION", amount: 500, taxable: false }, { kind: "EARNING", amount: 1000, taxable: true }] }));
    expect(q.absenceDeduction).toBeCloseTo(996.81, 2); expect(q.otherDeductions).toBe(500); expect(q.otherEarnings).toBe(1000);
  });
});

describe("daily-paid payslip", () => {
  const input = base({ payType: "DAILY", rate: 610, frequency: "WEEKLY", minimumWage: true,
    days: [day("2026-11-02", { att: present() }), day("2026-11-03", { att: present() }), day("2026-11-04"), day("2026-11-05", { holiday: "REGULAR" }), day("2026-11-08", { att: present() })] });
  const p = computePayslip(input);
  it("pays days worked, a regular holiday off, and rest-day work at 130%", () => {
    expect(p.basic).toBe(610 * 3);                                  // two days worked + the regular holiday, nothing for the unmarked day or Sunday
    expect(p.premium).toBeCloseTo(8 * 76.25 * 1.3, 1);
    expect(p.tax).toBe(0);
  });
});

describe("manual absence and late deductions", () => {
  const days = [day("2026-11-02", { att: present({ lateMin: 60 }) }), day("2026-11-03", { att: { status: "ABSENT", lateMin: 0, underMin: 0, otHours: 0, workedHours: null } })];
  it("automatic figures are used by default", () => {
    const p = computePayslip(base({ days }));
    expect(p.absenceDeduction).toBeGreaterThan(0); expect(p.lateDeduction).toBeGreaterThan(0);
  });
  it("manual mode ignores attendance and takes HR's amounts (blank = 0)", () => {
    const off = computePayslip(base({ days, manualDeductions: true }));
    expect(off.absenceDeduction).toBe(0); expect(off.lateDeduction).toBe(0);
    const on = computePayslip(base({ days, manualDeductions: true, absenceManual: 500, lateManual: 75.5 }));
    expect(on.absenceDeduction).toBe(500); expect(on.lateDeduction).toBe(75.5);
    expect(on.totalDeductions).toBeCloseTo(off.totalDeductions + 575.5 - (off.tax - on.tax) , 0);
  });
  it("one amount can be overridden without switching the whole run to manual", () => {
    const auto = computePayslip(base({ days }));
    const p = computePayslip(base({ days, lateManual: 0 }));
    expect(p.lateDeduction).toBe(0); expect(p.absenceDeduction).toBe(auto.absenceDeduction);
  });
});

describe("amounts typed on the employee record", () => {
  const days = [day("2026-11-02", { att: present() })];
  it("replace the agency tables and are split across the cut-offs", () => {
    const auto = computePayslip(base({ days }));
    const p = computePayslip(base({ days, statutoryManual: { sss: 1000, philhealth: 500, pagibig: 200, tax: 2400 } }));
    expect(p.sss).toBe(500); expect(p.philhealth).toBe(250); expect(p.pagibig).toBe(100); expect(p.tax).toBe(1200);   // half a month each (semi-monthly)
    expect(p.sss).not.toBe(auto.sss);
    expect(p.net).toBeCloseTo(p.gross - p.totalDeductions, 2);
  });
  it("0 means no deduction, blank keeps the table figure, and the tick box is ignored once an amount is typed", () => {
    const auto = computePayslip(base({ days }));
    const zero = computePayslip(base({ days, statutoryManual: { sss: 0, tax: 0 } }));
    expect(zero.sss).toBe(0); expect(zero.tax).toBe(0); expect(zero.philhealth).toBe(auto.philhealth);
    const off = computePayslip(base({ days, deductSss: false, statutoryManual: { sss: 600 } }));
    expect(off.sss).toBe(300);
  });
});

