import { describe, expect, it } from "vitest";
import { payrollEstimate, rates } from "../../src/services/compensation";

describe("pay rates (DOLE factors)", () => {
  it("monthly pay gives daily, hourly and half-month figures", () => {
    const r = rates({ payType: "MONTHLY", rate: 26_000, hoursPerDay: 8, daysPerYear: 313 });
    expect(r.monthly).toBe(26_000); expect(r.semiMonthly).toBe(13_000);
    expect(r.daily).toBeCloseTo(996.805, 2); expect(r.hourly).toBeCloseTo(124.6, 1);
  });
  it("a daily wage is turned into a monthly equivalent", () => {
    const r = rates({ payType: "DAILY", rate: 610, hoursPerDay: 8, daysPerYear: 313 });
    expect(r.monthly).toBeCloseTo(15_910.83, 2); expect(r.hourly).toBe(76.25);
  });
  it("an hourly rate follows hours per day and the year factor", () => {
    const r = rates({ payType: "HOURLY", rate: 100, hoursPerDay: 8, daysPerYear: 261 });
    expect(r.daily).toBe(800); expect(r.monthly).toBe(17_400);
  });
});

describe("payroll estimate", () => {
  it("computes SSS, PhilHealth, Pag-IBIG and withholding tax on 30,000 a month", () => {
    const e = payrollEstimate({ monthly: 30_000, allowance: 0, sss: true, philhealth: true, pagibig: true, minimumWage: false });
    expect(e.sss.employee).toBe(1500); expect(e.philhealth.employee).toBe(750); expect(e.pagibig.employee).toBe(200);
    // taxable (30,000 - 2,450) x 12 = 330,600 -> 15% of 80,600 = 12,090 a year
    expect(e.withholdingTax).toBeCloseTo(1007.5, 2);
    expect(e.netMonthly).toBeCloseTo(30_000 - 2450 - 1007.5, 2);
  });
  it("no tax at or below 20,833 and none for a minimum wage earner", () => {
    expect(payrollEstimate({ monthly: 15_000, allowance: 0, sss: true, philhealth: true, pagibig: true, minimumWage: false }).withholdingTax).toBe(0);
    expect(payrollEstimate({ monthly: 80_000, allowance: 0, sss: true, philhealth: true, pagibig: true, minimumWage: true }).withholdingTax).toBe(0);
  });
  it("a zero rate gives zero, not an error", () => {
    const e = payrollEstimate({ monthly: 0, allowance: 0, sss: true, philhealth: true, pagibig: true, minimumWage: false });
    expect(e.withholdingTax).toBe(0); expect(e.netMonthly).toBeLessThanOrEqual(0);
  });
  it("respects the caps and the opt-outs", () => {
    const e = payrollEstimate({ monthly: 200_000, allowance: 1000, sss: true, philhealth: true, pagibig: false, minimumWage: false });
    expect(e.sss.msc).toBe(35_000); expect(e.philhealth.employee).toBe(2500); expect(e.pagibig.employee).toBe(0);
  });
});
