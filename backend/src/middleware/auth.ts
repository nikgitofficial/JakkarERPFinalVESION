import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { AppError } from "../lib/errors";

export type Role = "admin" | "procurement" | "warehouse" | "sales" | "logistics" | "finance" | "management" | "hr";
export interface AuthUser { id: string; role: Role; name: string }

declare global {
  namespace Express { interface Request { user?: AuthUser } }
}

export const ACCESS_COOKIE = "yuna_at";

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[ACCESS_COOKIE] ?? req.headers.authorization?.replace(/^Bearer /i, "");
  if (!token) return next(new AppError(401, "Not signed in"));
  try {
    const p = jwt.verify(token, env.JWT_ACCESS_SECRET) as jwt.JwtPayload;
    req.user = { id: p.sub as string, role: p.role, name: p.name };
    next();
  } catch {
    next(new AppError(401, "Session expired"));
  }
}

/** Admin always passes. */
export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  const role = req.user?.role;
  if (!role) return next(new AppError(401, "Not signed in"));
  if (role === "admin" || roles.includes(role)) return next();
  next(new AppError(403, "You don't have permission to do this"));
};
