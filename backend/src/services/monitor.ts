import crypto from "node:crypto";
import { env, isTest } from "../config/env";
import { pool } from "../db/pool";
import { logger } from "../lib/logger";

const NOTIFY_EVERY_MS = 15 * 60_000;

/** Remembers a server error (grouped by cause) and, for a new or returning one, pings the alert webhook. Never throws. */
export async function captureError(err: any, ctx: { method?: string; path?: string; requestId?: string | null } = {}, force = false) {
  if (isTest && !force) return;
  try {
    const message = String(err?.message ?? err).slice(0, 500);
    const stack = typeof err?.stack === "string" ? err.stack.slice(0, 4000) : null;
    const path = (ctx.path ?? "").split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id").slice(0, 200);
    const fingerprint = crypto.createHash("sha1").update(`${message}|${stack?.split("\n")[1] ?? ""}|${ctx.method ?? ""}|${path}`).digest("hex");
    const { rows: [e] } = await pool.query(
      `insert into error_events (fingerprint, message, stack, method, path, request_id) values ($1,$2,$3,$4,$5,$6)
       on conflict (fingerprint) do update set occurrences = error_events.occurrences + 1, last_seen = now(), resolved_at = null, request_id = excluded.request_id
       returning id, occurrences, last_notified_at`, [fingerprint, message, stack, ctx.method ?? null, path || null, ctx.requestId ?? null]);
    if (env.ERROR_WEBHOOK_URL && (!e.last_notified_at || Date.now() - new Date(e.last_notified_at).getTime() > NOTIFY_EVERY_MS)) {
      await pool.query("update error_events set last_notified_at = now() where id = $1", [e.id]);
      const text = `Jakkar ERP error${e.occurrences > 1 ? ` (x${e.occurrences})` : ""}: ${message}\n${ctx.method ?? ""} ${path}`.trim();
      await fetch(env.ERROR_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(5000) }).catch(() => undefined);
    }
  } catch (e) { logger.warn("could not record error", { error: String((e as any)?.message ?? e) }); }
}
