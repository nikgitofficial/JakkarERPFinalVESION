import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { query } from "../db/pool";
import { AppError } from "../lib/errors";

/** Employee tokens use their own signing key, so they can never be accepted as an ERP user's token (and the reverse). */
const key = () => crypto.createHmac("sha256", env.JWT_ACCESS_SECRET).update("employee-app-v1").digest("hex");
const TTL = "7d";

export interface Staff { id: string; employee_no: string; first_name: string; last_name: string; name: string; email: string }
declare module "express-serve-static-core" { interface Request { staff?: Staff } }

/** `v` is the time the PIN was last set: resetting the PIN signs the employee out everywhere. */
export const signStaffToken = (id: string, pinSetAt: Date | string | null) =>
  jwt.sign({ sub: id, v: pinSetAt ? new Date(pinSetAt).getTime() : 0, typ: "staff" }, key(), { expiresIn: TTL });

export async function requireStaff(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.headers.authorization?.replace(/^Bearer /i, "");
    if (!token) throw new AppError(401, "Please sign in");
    let p: jwt.JwtPayload;
    try { p = jwt.verify(token, key()) as jwt.JwtPayload; } catch { throw new AppError(401, "Your session has ended. Please sign in again."); }
    if (p.typ !== "staff") throw new AppError(401, "Please sign in");
    const [e] = await query(
      `select id, employee_no, first_name, last_name, last_name || ', ' || first_name as name, email, status, pin_hash, pin_set_at
         from employees where id = $1`, [p.sub]);
    if (!e || e.status !== "ACTIVE" || !e.pin_hash) throw new AppError(401, "Your account is not active. Please ask HR.");
    if ((e.pin_set_at ? new Date(e.pin_set_at).getTime() : 0) !== p.v) throw new AppError(401, "Your PIN was changed. Please sign in again.");
    req.staff = { id: e.id, employee_no: e.employee_no, first_name: e.first_name, last_name: e.last_name, name: e.name, email: e.email };
    next();
  } catch (e) { next(e); }
}
