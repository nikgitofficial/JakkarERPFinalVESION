import { describe, expect, it } from "vitest";
import { buildPatch } from "../../src/lib/patch";
import { likeTerm, money, opt, qty, reason } from "../../src/lib/validators";

describe("validators", () => {
  it("opt trims and turns empty into null", () => {
    expect(opt(10).parse("  hi ")).toBe("hi");
    expect(opt(10).parse("   ")).toBeNull();
    expect(opt(10).parse(undefined)).toBeNull();
    expect(() => opt(3).parse("toolong")).toThrow();
  });
  it("reason needs at least three characters", () => {
    expect(() => reason().parse("ab")).toThrow();
    expect(reason().parse(" ok! ")).toBe("ok!");
  });
  it("qty is a whole number of at least one", () => {
    expect(qty.parse("5")).toBe(5);
    expect(() => qty.parse(0)).toThrow();
    expect(() => qty.parse(1.5)).toThrow();
  });
  it("money allows at most two decimals", () => {
    expect(money.parse("10.25")).toBe(10.25);
    expect(() => money.parse(10.255)).toThrow();
    expect(() => money.parse(-1)).toThrow();
  });
  it("likeTerm escapes wildcard characters", () => {
    expect(likeTerm("50%_off")).toBe("%50\\%\\_off%");
    expect(likeTerm(undefined)).toBeNull();
  });
});

describe("buildPatch", () => {
  const cols = ["name", "category"] as const;
  it("changes only the fields that were sent, and null clears", () => {
    const r = buildPatch({ name: "X", category: null }, cols);
    expect(r.sets).toBe("name = $2, category = $3");
    expect(r.params).toEqual(["X", null]);
    expect(buildPatch({ category: null }, cols).sets).toBe("category = $2");
  });
  it("refuses an empty change", () => {
    expect(() => buildPatch({}, cols)).toThrow(/Nothing to change/);
    expect(() => buildPatch({ other: 1 }, cols)).toThrow();
  });
});
