export type Unit = "BOX" | "PACK" | "PCS";
export interface Packaging { pcs_per_pack: number; packs_per_box: number }

/** How many base units (PCS) one entered unit is worth for this product. */
export function pcsPerUnit(p: Packaging, unit: Unit): number {
  if (unit === "PCS") return 1;
  if (unit === "PACK") return p.pcs_per_pack;
  return p.pcs_per_pack * p.packs_per_box;
}
