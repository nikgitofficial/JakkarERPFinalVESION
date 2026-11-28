import { pool } from "../db/pool";
import { errFields, logger } from "../lib/logger";

/** Deletes refresh tokens that can never be used again. Expired ones go after a day, revoked ones after a week. */
export async function purgeRefreshTokens(): Promise<number> {
  const res = await pool.query(
    `delete from refresh_tokens
      where expires_at < now() - interval '1 day'
         or (revoked_at is not null and revoked_at < now() - interval '7 days')`);
  return res.rowCount ?? 0;
}

const SIX_HOURS = 6 * 60 * 60 * 1000;

export function startMaintenance(): () => void {
  const run = () =>
    purgeRefreshTokens()
      .then((n) => { if (n) logger.info("purged refresh tokens", { count: n }); })
      .catch((e) => logger.warn("token purge failed", errFields(e)));
  void run();
  const timer = setInterval(run, SIX_HOURS);
  timer.unref();
  return () => clearInterval(timer);
}
