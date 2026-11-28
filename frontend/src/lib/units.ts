export type Unit = "BOX" | "PACK" | "PCS";
export interface Packaging { pcs_per_pack: number; packs_per_box: number }

export const pcsPerUnit = (p: Packaging, u: Unit) =>
  u === "PCS" ? 1 : u === "PACK" ? p.pcs_per_pack : p.pcs_per_pack * p.packs_per_box;

/** Split a PCS quantity into whole boxes, packs and loose pieces. */
export function breakdown(pcs: number, p: Packaging) {
  const perBox = p.pcs_per_pack * p.packs_per_box;
  const box = Math.floor(pcs / perBox);
  const rest = pcs % perBox;
  return { box, pack: Math.floor(rest / p.pcs_per_pack), pcs: rest % p.pcs_per_pack };
}

export const nf = new Intl.NumberFormat("en-PH");
export const peso = (n: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(n);
export const dt = (s: string) =>
  new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(s));
