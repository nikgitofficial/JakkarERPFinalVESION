import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { itemHref, navGroups, slugify } from "../src/lib/nav";

const appDir = path.resolve(__dirname, "../src/app/(app)");

/** Walks the route folders the way Next does: a folder name matches exactly, or a [param] folder matches anything. */
function pageExists(href: string): boolean {
  const segs = href.split("?")[0].split("/").filter(Boolean);
  let dir = appDir;
  for (const seg of segs) {
    const names = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    const next = names.includes(seg) ? seg : names.find((n) => /^\[[^\]]+\]$/.test(n));
    if (!next) return false;
    dir = path.join(dir, next);
  }
  return existsSync(path.join(dir, "page.tsx"));
}

describe("sidebar", () => {
  const items = navGroups.flatMap((g) => g.items.map((i) => ({ group: g.label, ...i })));

  it("every menu entry opens a page that exists", () => {
    for (const i of items) expect(pageExists(itemHref(i)), `${i.group} / ${i.label} -> ${itemHref(i)}`).toBe(true);
  });

  it("has no two entries with the same name in one group", () => {
    for (const g of navGroups) {
      const names = g.items.map((i) => i.label);
      expect(new Set(names).size, g.label).toBe(names.length);
    }
  });

  it("every screen from the Jakkar menu is present", () => {
    const wanted = ["Banks", "Warehouse", "Truck Profile", "PO Approval", "Purchase Request Approval", "Quotation", "Pick List", "Bank Recon",
      "Check Clearing", "Journal Voucher", "Stock Adjustment", "Physical Onhand", "Post To GL", "Daily Attendance Report", "Roles"];
    const have = new Set(items.map((i) => slugify(i.label)));
    for (const w of wanted) expect(have.has(slugify(w)), w).toBe(true);
  });
});
