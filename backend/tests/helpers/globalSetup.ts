import { Pool } from "pg";
import { runMigrations } from "../../src/db/migrator";

/** Rebuilds the schema from the migrations once per run, so tests always see the real, current database. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://yuna:yuna@localhost:5432/yuna_test";
  if (!/test/i.test(new URL(url).pathname)) {
    throw new Error(`Refusing to reset a database that isn't named like a test database: ${url}`);
  }
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query("drop schema public cascade; create schema public;");
    await runMigrations(pool, () => undefined);
  } finally {
    await pool.end();
  }
}
