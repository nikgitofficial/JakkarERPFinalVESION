import { describe, expect, it } from "vitest";
import { renderSheet } from "../src/lib/print";

const base = { company: { name: "Jakkar Marketing Corp.", address: "Davao City", tin: "123-456-789" }, title: "Customer Order CO-0001", meta: [["Date", "2026-11-10"]] as [string, string][] };

describe("renderSheet", () => {
  it("shows the company, document title, fields, lines and total", () => {
    const html = renderSheet({ ...base, head: ["Item", "Qty"], rows: [["Rice 25kg", 4]], numeric: [1], total: "₱4,800.00" });
    for (const t of ["Jakkar Marketing Corp.", "TIN 123-456-789", "Customer Order CO-0001", "Rice 25kg", "₱4,800.00", "Prepared by"]) expect(html).toContain(t);
    expect(html).toContain('<td class="n">4</td>');
  });
  it("escapes anything typed by a user, so a name can't inject markup into the printout", () => {
    const html = renderSheet({ ...base, meta: [["Customer", '<img src=x onerror="alert(1)">']], head: ["Item"], rows: [["<script>x</script>"]] });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>x");
    expect(html).toContain("&lt;img");
  });
  it("leaves out the table and total when the document has none", () => {
    const html = renderSheet(base);
    expect(html).not.toContain("<table");
    expect(html).not.toContain('class="total"');
  });
});
