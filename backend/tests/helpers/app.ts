import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import request from "supertest";
import { createApp } from "../../src/app";
import { pool } from "../../src/db/pool";
import type { Role } from "../../src/middleware/auth";

export const app = createApp();
export const api = () => request(app);
export { pool };

let seq = 0;
export const uniq = (p = "T") => `${p}${Date.now().toString(36).slice(-4)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();

export interface TestUser { id: string; role: Role; name: string; email: string; token: string }

/** Inserts a user and signs an access token directly, so tests don't depend on the login endpoint or its rate limit. */
export async function makeUser(role: Role): Promise<TestUser> {
  const email = `${uniq(role)}@test.local`.toLowerCase();
  const name = `Test ${role}`;
  const { rows: [u] } = await pool.query(
    "insert into users (email, name, role, password_hash) values ($1,$2,$3,$4) returning id",
    [email, name, role, bcrypt.hashSync("Passw0rd!Passw0rd", 4)]);
  const token = jwt.sign({ role, name }, process.env.JWT_ACCESS_SECRET!, { subject: u.id, expiresIn: 3600 });
  return { id: u.id, role, name, email, token };
}

export const as = (u: TestUser) => ({ Cookie: `yuna_at=${u.token}` });
