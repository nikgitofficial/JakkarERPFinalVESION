import { describe, expect, it } from "vitest";
import { centsToString, fmtPeso, round2, toCents } from "../../src/lib/money";

describe("money", () => {
  it("converts to whole cents without floating-point drift", () => {
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents("1234.56")).toBe(123456);
    expect(toCents(19.99)).toBe(1999);
    expect(toCents(null)).toBe(0);
    expect(toCents("abc")).toBe(0);
  });
  it("formats cents for the database and for people", () => {
    expect(centsToString(123456)).toBe("1234.56");
    expect(centsToString(5)).toBe("0.05");
    expect(fmtPeso(123456)).toBe("₱1,234.56");
  });
  it("rounds to 2 decimals", () => {
    expect(round2(1.005 + 1e-9)).toBe(1.01);
    expect(round2(2.5)).toBe(2.5);
  });
});
