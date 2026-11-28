import { z } from "zod";

export const uuid = z.string().uuid("Invalid identifier");
export const unit = z.enum(["BOX", "PACK", "PCS"]);
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD");

/** Optional free text: trimmed, empty becomes null. */
export const opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
/** Free text that must say something. */
export const reason = (label = "Give a reason", max = 200) => z.string().trim().min(3, label).max(max);
export const qty = z.coerce.number({ invalid_type_error: "Enter a quantity" }).int("Whole numbers only").min(1, "Enter at least 1").max(1_000_000);
export const money = z.coerce.number({ invalid_type_error: "Enter an amount" })
  .min(0, "Amount can't be negative").max(1_000_000_000)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Use at most 2 decimals");

export const pagination = (defaultLimit = 20) => ({
  limit: z.coerce.number().int().min(1).max(100).default(defaultLimit),
  offset: z.coerce.number().int().min(0).default(0),
});

export const likeTerm = (s?: string) => (s ? `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null);

import { cleanTin } from "./tax";
/** Optional Philippine TIN: stored as 123-456-789-000, empty becomes null. */
export const tinField = z.string().trim().nullish().transform((v) => cleanTin(v)).refine((v) => v !== "INVALID", "A TIN has 9 digits plus a branch code, e.g. 123-456-789-000");
