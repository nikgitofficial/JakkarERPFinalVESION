import "dotenv/config";
import { z } from "zod";

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 chars"),
    JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 chars"),
    WEB_ORIGIN: z.string().default("http://localhost:3000"),
    SEED_ADMIN_EMAIL: z.string().default("admin@jakkar.local"),
    SEED_ADMIN_PASSWORD: z.string().default("ChangeMe123!"),
    /** Vercel Blob token for time clock photos. Empty = photos are kept on this server's disk instead. */
    BLOB_READ_WRITE_TOKEN: z.string().optional().transform((v) => v || undefined),
    BLOB_ACCESS: z.enum(["private", "public"]).default("private"),
    /** Scrambles PINs before they are stored. Falls back to a value derived from JWT_ACCESS_SECRET. */
    TIMECLOCK_SECRET: z.string().optional().transform((v) => v || undefined),
    /** Outgoing email for password resets. Leave SMTP_HOST empty and the reset link is only written to the server log. */
    SMTP_HOST: z.string().optional().transform((v) => v || undefined),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_USER: z.string().optional().transform((v) => v || undefined),
    SMTP_PASS: z.string().optional().transform((v) => v || undefined),
    MAIL_FROM: z.string().default("Jakkar ERP <no-reply@jakkar.local>"),
    /** Public web address used in email links. Defaults to the first WEB_ORIGIN. */
    APP_URL: z.string().optional().transform((v) => v || undefined),
    /** Optional: a Slack/Discord/Teams-style incoming webhook that gets a message when a new server error appears. */
    ERROR_WEBHOOK_URL: z.string().url().optional().or(z.literal("")).transform((v) => v || undefined),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    /** Requests per minute per IP across the whole API (health checks excluded). */
    RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).default(600),
    /** Write requests (POST/PUT/PATCH/DELETE) per minute per IP. */
    WRITE_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).default(240),
  })
  .refine((e) => e.JWT_ACCESS_SECRET !== e.JWT_REFRESH_SECRET, {
    message: "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different",
    path: ["JWT_REFRESH_SECRET"],
  })
  .refine((e) => e.NODE_ENV !== "production" || !/change-?me/i.test(e.JWT_ACCESS_SECRET + e.JWT_REFRESH_SECRET), {
    message: "Replace the example JWT secrets before running in production (generate with: openssl rand -hex 48)",
    path: ["JWT_ACCESS_SECRET"],
  });

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "env"}: ${i.message}`);
  throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";
export const isTest = env.NODE_ENV === "test";
