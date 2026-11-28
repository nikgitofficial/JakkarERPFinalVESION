/** Philippine VAT arithmetic, in whole cents. Prices are treated as VAT-inclusive (what the customer actually pays). */
export type SalesVatType = "VATABLE" | "VAT_EXEMPT" | "ZERO_RATED" | "NON_VAT";

export interface Split { vatable: number; exempt: number; zero: number; vat: number }

/** Splits a VAT-inclusive amount (cents) into its sale buckets and the VAT inside it. */
export function splitGross(grossC: number, vatType: SalesVatType, ratePct: number): Split {
  switch (vatType) {
    case "VATABLE": {
      const vat = Math.round((grossC * ratePct) / (100 + ratePct));
      return { vatable: grossC - vat, exempt: 0, zero: 0, vat };
    }
    case "VAT_EXEMPT": return { vatable: 0, exempt: grossC, zero: 0, vat: 0 };
    case "ZERO_RATED": return { vatable: 0, exempt: 0, zero: grossC, vat: 0 };
    default: return { vatable: 0, exempt: 0, zero: 0, vat: 0 };   // non-VAT taxpayer: no VAT on the invoice
  }
}

/** A TIN is 9 digits plus a 3-5 digit branch code, written 123-456-789-00000. Returns the cleaned form or null. */
export function cleanTin(v: string | null | undefined): string | null {
  const d = (v ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.length < 9 || d.length > 14) return "INVALID";
  const head = d.slice(0, 9).replace(/(\d{3})(\d{3})(\d{3})/, "$1-$2-$3");
  const branch = d.slice(9);
  return branch ? `${head}-${branch.padStart(3, "0")}` : `${head}-000`;
}
