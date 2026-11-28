import { Pool, PoolClient, QueryResultRow, types } from "pg";
import { env } from "../config/env";
import { errFields, logger } from "../lib/logger";

// Keep SQL dates as plain "YYYY-MM-DD" strings so they never shift with the server's timezone.
types.setTypeParser(1082, (v) => v);

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 20_000, // a sleeping Neon database can take a few seconds to wake
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  statement_timeout: 30_000,
  application_name: "yuna-api",
});

// An idle client can be dropped by the server (restart, failover). Without a handler that would crash the process.
pool.on("error", (e) => logger.error("idle database client error", errFields(e)));

/** Connection-level failures (not SQL errors) that are safe to retry once for a plain read or write that never started. */
const isConnectError = (e: unknown) => /connection (terminated|timeout)|ECONNRESET|ETIMEDOUT|Connection terminated/i.test((e as Error)?.message ?? "");

export async function query<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T[]> {
  try {
    return (await pool.query<T>(text, params as any[])).rows;
  } catch (e) {
    // The pool could not get a working connection (idle one dropped, database waking up): try once more on a fresh one.
    if (!isConnectError(e) || /^\s*(insert|update|delete)/i.test(text)) throw e;
    logger.warn("database connection failed, retrying once", errFields(e));
    return (await pool.query<T>(text, params as any[])).rows;
  }
}

export async function withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (err) {
    // If the rollback itself fails the connection is gone; the original error is the one worth reporting.
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
