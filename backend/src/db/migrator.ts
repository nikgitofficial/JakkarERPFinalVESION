import fs from "node:fs";
import path from "node:path";
import type { Pool } from "pg";

const LOCK_KEY = 727_001;

/**
 * Applies every pending .sql file in order, each in its own transaction.
 * An advisory lock makes concurrent runs (two instances starting together) safe.
 */
export async function runMigrations(pool: Pool, log: (msg: string) => void = console.log): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query("select pg_advisory_lock($1)", [LOCK_KEY]);
    await client.query(`create table if not exists schema_migrations (
      name text primary key, applied_at timestamptz not null default now())`);

    const dir = path.join(__dirname, "migrations");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const done = new Set((await client.query("select name from schema_migrations")).rows.map((r) => r.name as string));

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(dir, file), "utf8");
      try {
        await client.query("begin");
        await client.query(sql);
        await client.query("insert into schema_migrations(name) values($1)", [file]);
        await client.query("commit");
        applied.push(file);
        log(`✔ applied ${file}`);
      } catch (e) {
        await client.query("rollback").catch(() => undefined);
        log(`✘ failed ${file}`);
        throw e;
      }
    }
    log(applied.length ? "Migrations up to date." : "Nothing to migrate. Database is up to date.");
    return applied;
  } finally {
    await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
