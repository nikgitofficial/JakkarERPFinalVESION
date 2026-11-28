import { describe, expect, it } from "vitest";
import { breakdown, pcsPerUnit, peso } from "../src/lib/units";

const p = { pcs_per_pack: 10, packs_per_box: 12 };

describe("units", () => {
  it("converts units to PCS", () => {
    expect(pcsPerUnit(p, "PCS")).toBe(1);
    expect(pcsPerUnit(p, "PACK")).toBe(10);
    expect(pcsPerUnit(p, "BOX")).toBe(120);
  });
  it("splits a PCS total into boxes, packs and loose pieces", () => {
    expect(breakdown(0, p)).toEqual({ box: 0, pack: 0, pcs: 0 });
    expect(breakdown(125, p)).toEqual({ box: 1, pack: 0, pcs: 5 });
    expect(breakdown(359, p)).toEqual({ box: 2, pack: 11, pcs: 9 });
  });
  it("formats pesos", () => {
    expect(peso(1234.5)).toMatch(/1,234\.50/);
  });
});
