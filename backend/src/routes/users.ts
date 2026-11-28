import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";

export const usersRouter = Router();
uuidParams(usersRouter, "id");
usersRouter.use(requireAuth, requireRole()); // admin only

const roleEnum = z.enum(["admin", "procurement", "warehouse", "sales", "logistics", "finance", "management", "hr"]);
const cols = "id, email, name, role, is_active, last_login_at, created_at";

usersRouter.get("/", wrap(async (_req, res) => {
  res.json({ items: await query(`select ${cols} from users order by created_at`) });
}));

usersRouter.post("/", wrap(async (req, res) => {
  const b = z.object({
    email: z.string().trim().email(),
    name: z.string().trim().min(2).max(80),
    role: roleEnum,
    password: z.string().min(10, "Use at least 10 characters"),
  }).parse(req.body);
  const hash = await bcrypt.hash(b.password, 12);
  const u = await withTx(async (c) => {
    const { rows: [row] } = await c.query(
      `insert into users (email, name, role, password_hash) values ($1,$2,$3,$4) returning ${cols}`,
      [b.email, b.name, b.role, hash]);
    await audit(c, { user: req.user!, action: "user.create", entityType: "user", entityId: row.id,
      summary: `${row.email} created as ${row.role}`, data: { email: row.email, role: row.role } });
    return row;
  });
  res.status(201).json(u);
}));

usersRouter.patch("/:id", wrap(async (req, res) => {
  const b = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    role: roleEnum.optional(),
    is_active: z.boolean().optional(),
    password: z.string().min(10).optional(),
  }).parse(req.body);
  if (req.params.id === req.user!.id && (b.is_active === false || (b.role && b.role !== "admin"))) {
    throw new AppError(400, "You can't deactivate or demote your own account");
  }
  const hash = b.password ? await bcrypt.hash(b.password, 12) : null;
  const u = await withTx(async (c) => {
    const { rows: [row] } = await c.query(
      `update users set name = coalesce($2,name), role = coalesce($3,role), is_active = coalesce($4,is_active),
         password_hash = coalesce($5,password_hash), updated_at = now() where id = $1 returning ${cols}`,
      [req.params.id, b.name ?? null, b.role ?? null, b.is_active ?? null, hash]);
    if (!row) throw new AppError(404, "User not found");
    if (b.is_active === false || b.password) {
      await c.query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [row.id]);
    }
    await audit(c, { user: req.user!, action: "user.update", entityType: "user", entityId: row.id,
      summary: `${row.email} updated`,
      data: { name: b.name, role: b.role, is_active: b.is_active, passwordChanged: !!b.password } });
    return row;
  });
  res.json(u);
}));
