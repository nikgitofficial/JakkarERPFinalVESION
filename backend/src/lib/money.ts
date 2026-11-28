/** Money is worked out in whole cents so sums never drift; the database stores numeric(14,2). */
export const toCents = (v: number | string | null | undefined): number => Math.round((Number(v) || 0) * 100);
export const centsToString = (c: number): string => (c / 100).toFixed(2);
export const round2 = (n: number): number => Math.round(n * 100) / 100;
export const fmtPeso = (cents: number): string =>
  `₱${(cents / 100).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
