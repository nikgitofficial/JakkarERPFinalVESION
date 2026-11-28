import rateLimit from "express-rate-limit";
import { env, isTest } from "../config/env";

const common = { standardHeaders: true, legacyHeaders: false } as const;

/** Broad ceiling for every API call from one address. Health checks are exempt. */
export const apiLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: env.RATE_LIMIT_PER_MIN,
  skip: (req) => isTest || req.path === "/health",
  message: { error: "Too many requests. Please slow down and try again in a minute." },
});

/** Tighter ceiling for anything that changes data. */
export const writeLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: env.WRITE_RATE_LIMIT_PER_MIN,
  skip: (req) => isTest || req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS",
  message: { error: "Too many changes in a short time. Please wait a minute and try again." },
});

/** The phone time clock: generous for a busy shift change, tight enough to stop hammering. Wrong PINs are also counted per device. */
export const timeclockLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: 90,
  skip: () => isTest,
  message: { error: "Too many taps. Wait a moment and try again." },
});

/** Employee app sign-in: a 6-digit PIN is guessable, so this is tight. Wrong tries are also counted per email address. */
export const essLoginLimiter = rateLimit({
  ...common,
  windowMs: 15 * 60_000,
  limit: 30,
  skip: () => isTest,
  message: { error: "Too many sign-in attempts. Please wait a few minutes." },
});

