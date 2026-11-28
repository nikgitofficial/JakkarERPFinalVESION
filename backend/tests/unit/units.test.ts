import { describe, expect, it } from "vitest";
import { pcsPerUnit } from "../../src/lib/units";

const p = { pcs_per_pack: 10, packs_per_box: 12 };

describe("pcsPerUnit", () => {
  it("converts every unit to PCS", () => {
    expect(pcsPerUnit(p, "PCS")).toBe(1);
    expect(pcsPerUnit(p, "PACK")).toBe(10);
    expect(pcsPerUnit(p, "BOX")).toBe(120);
  });
  it("handles a product packed one-to-one", () => {
    expect(pcsPerUnit({ pcs_per_pack: 1, packs_per_box: 1 }, "BOX")).toBe(1);
  });
});
