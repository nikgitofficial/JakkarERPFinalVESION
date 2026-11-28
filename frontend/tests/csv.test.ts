import { describe, expect, it } from "vitest";
import { toCsv } from "../src/lib/csv";

describe("toCsv", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(toCsv(["a", "b"], [['x,"y"', "line1\nline2"]])).toBe('﻿a,b\r\n"x,""y""","line1\nline2"');
  });
  it("neutralises text that a spreadsheet would run as a formula, but keeps negative numbers", () => {
    const out = toCsv(["v"], [["=SUM(A1)"], ["-5"], [-5], ["@cmd"]]);
    expect(out).toContain("'=SUM(A1)");
    expect(out).toContain("'@cmd");
    expect(out).toContain("\r\n-5\r\n-5\r\n");
  });
  it("writes empty cells for null", () => { expect(toCsv(["a", "b"], [[null, 1]])).toBe("﻿a,b\r\n,1"); });
});
