import { describe, expect, it } from "vitest";
import { day } from "../src/lib/dates";

describe("day", () => {
  it("shows a calendar date without shifting it by timezone", () => {
    expect(day("2030-01-01")).toMatch(/Jan(uary)? 1, 2030/);
    expect(day("2030-12-31T23:59:59Z")).toMatch(/Dec(ember)? 31, 2030/);
  });
});
