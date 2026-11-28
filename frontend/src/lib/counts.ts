export interface Count {
  id: string; count_no: string; status: "IN_PROGRESS" | "DONE" | "CANCELLED"; scope: "ALL" | "CATEGORY" | "PRODUCT"; category: string | null; product_name: string | null;
  cutoff_date: string; created_at: string; location_name: string; created_by_name: string; line_count: number; counted_count: number; diff_count: number;
}
export const countTone = { IN_PROGRESS: "warn", DONE: "good", CANCELLED: "bad" } as const;
export const countLabel = { IN_PROGRESS: "In progress", DONE: "Done", CANCELLED: "Cancelled" } as const;
export const scopeText = (c: Pick<Count, "scope" | "category" | "product_name">) => c.scope === "ALL" ? "All products" : c.scope === "CATEGORY" ? `Category: ${c.category}` : `Product: ${c.product_name}`;

