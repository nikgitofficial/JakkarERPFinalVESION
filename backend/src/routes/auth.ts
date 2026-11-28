import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { CookieOptions, Request, Response, Router } from "express";
import rateLimit from "express-rate-limit";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env, isProd } from "../config/env";
import { query } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { ACCESS_COOKIE, requireAuth } from "../middleware/auth";
import { appUrl, sendMail } from "../services/mailer";
import { withTx } from "../db/pool";

export const authRouter = Router();

const REFRESH_COOKIE = "yuna_rt";
const SESSION_COOKIE = "yuna_session"; // readable by Next middleware; carries no secret
const ACCESS_TTL_MS = 15 * 60 * 1000;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

const base: CookieOptions = { sameSite: "lax", secure: isProd };
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

const publicUser = (u: any) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

async function startSession(req: Request, res: Response, u: any) {
  const access = jwt.sign({ role: u.role, name: u.name }, env.JWT_ACCESS_SECRET, {
    subject: u.id, expiresIn: Math.floor(ACCESS_TTL_MS / 1000),
  });
  const refresh = crypto.randomBytes(48).toString("hex");
  await query(
    "insert into refresh_tokens (user_id, token_hash, expires_at, user_agent) values ($1,$2,$3,$4)",
    [u.id, sha(refresh), new Date(Date.now() + REFRESH_TTL_MS), req.headers["user-agent"]?.slice(0, 200) ?? null]);
  res.cookie(ACCESS_COOKIE, access, { ...base, httpOnly: true, maxAge: ACCESS_TTL_MS, path: "/" });
  res.cookie(REFRESH_COOKIE, refresh, { ...base, httpOnly: true, maxAge: REFRESH_TTL_MS, path: "/api/auth" });
  res.cookie(SESSION_COOKIE, "1", { ...base, httpOnly: false, maxAge: REFRESH_TTL_MS, path: "/" });
}

function clearSession(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { ...base, path: "/" });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: "/api/auth" });
  res.clearCookie(SESSION_COOKIE, { ...base, path: "/" });
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Try again in 15 minutes." },
});

authRouter.post("/login", loginLimiter, wrap(async (req, res) => {
  const { email, password } = z.object({
    email: z.string().trim().email("Enter a valid email"),
    password: z.string().min(1, "Enter your password"),
  }).parse(req.body);

  const [user] = await query("select * from users where lower(email) = lower($1)", [email]);
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH); // constant-ish time
  if (!user || !ok) throw new AppError(401, "Email or password is incorrect");
  if (!user.is_active) throw new AppError(403, "This account is deactivated. Contact an administrator.");

  await query("update users set last_login_at = now() where id = $1", [user.id]);
  await startSession(req, res, user);
  res.json({ user: publicUser(user) });
}));

// Rotating refresh tokens: each use revokes the old token and issues a new one.
authRouter.post("/refresh", wrap(async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE];
  if (!token) { clearSession(res); throw new AppError(401, "Not signed in"); }
  const [row] = await query(
    `select rt.id as token_id, rt.user_id, rt.revoked_at, rt.expires_at, u.* from refresh_tokens rt
     join users u on u.id = rt.user_id where rt.token_hash = $1`, [sha(token)]);

  if (!row || row.revoked_at || new Date(row.expires_at) < new Date() || !row.is_active) {
    // A revoked token being replayed suggests theft: kill every session for that user.
    if (row?.revoked_at) await query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [row.user_id]);
    clearSession(res);
    throw new AppError(401, "Session expired");
  }
  await query("update refresh_tokens set revoked_at = now() where id = $1", [row.token_id]);
  await startSession(req, res, row);
  res.json({ user: publicUser(row) });
}));

authRouter.post("/logout", wrap(async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE];
  if (token) await query("update refresh_tokens set revoked_at = now() where token_hash = $1 and revoked_at is null", [sha(token)]);
  clearSession(res);
  res.json({ ok: true });
}));

authRouter.get("/me", requireAuth, wrap(async (req, res) => {
  const [user] = await query("select id, email, name, role, is_active from users where id = $1", [req.user!.id]);
  if (!user || !user.is_active) throw new AppError(401, "Not signed in");
  res.json({ user: publicUser(user) });
}));

authRouter.post("/change-password", requireAuth, wrap(async (req, res) => {
  const { currentPassword, newPassword } = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(10, "Use at least 10 characters"),
  }).parse(req.body);
  const [user] = await query("select * from users where id = $1", [req.user!.id]);
  if (!(await bcrypt.compare(currentPassword, user.password_hash))) throw new AppError(400, "Current password is incorrect");
  await query("update users set password_hash = $2, updated_at = now() where id = $1", [user.id, await bcrypt.hash(newPassword, 12)]);
  await query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [user.id]);
  clearSession(res);
  res.json({ ok: true });
}));


// ---- Forgot / reset password by email ---------------------------------------------
const RESET_TTL_MS = 60 * 60 * 1000;
const forgotLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === "test",
  message: { error: "Too many requests. Try again in 15 minutes." },
});

/** Always answers the same way, so nobody can use it to find out which emails have accounts. */
authRouter.post("/forgot", forgotLimiter, wrap(async (req, res) => {
  const { email } = z.object({ email: z.string().trim().email("Enter a valid email") }).parse(req.body);
  const [user] = await query("select id, name, email from users where lower(email) = lower($1) and is_active", [email]);
  if (user) {
    const token = crypto.randomBytes(32).toString("hex");
    await withTx(async (c) => {
      await c.query("update password_resets set used_at = now() where user_id = $1 and used_at is null", [user.id]);
      await c.query("insert into password_resets (user_id, token_hash, expires_at) values ($1,$2,$3)", [user.id, sha(token), new Date(Date.now() + RESET_TTL_MS)]);
    });
    await sendMail(user.email, "Reset your Jakkar ERP password",
      `Hi ${user.name},\n\nUse this link to choose a new password. It works once and expires in 1 hour:\n\n${appUrl()}/reset-password?token=${token}\n\nIf you didn't ask for this, ignore this email. Your password stays the same.`);
  }
  res.json({ ok: true, message: "If that email has an account, a reset link is on its way." });
}));

authRouter.post("/reset", forgotLimiter, wrap(async (req, res) => {
  const b = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/, "This reset link isn't valid"), password: z.string().min(10, "Use at least 10 characters").max(200) }).parse(req.body);
  const hash = await bcrypt.hash(b.password, 12);
  await withTx(async (c) => {
    const { rows: [r] } = await c.query("select id, user_id from password_resets where token_hash = $1 and used_at is null and expires_at > now() for update", [sha(b.token)]);
    if (!r) throw new AppError(400, "This reset link has expired or was already used. Ask for a new one.");
    await c.query("update password_resets set used_at = now() where id = $1", [r.id]);
    await c.query("update users set password_hash = $2, updated_at = now() where id = $1", [r.user_id, hash]);
    await c.query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [r.user_id]);   // signs out every device
  });
  res.json({ ok: true });
}));
