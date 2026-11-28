import { captureError } from "./services/monitor";
import { createApp } from "./app";
import { env } from "./config/env";
import { pool } from "./db/pool";
import { startMaintenance } from "./jobs/maintenance";
import { errFields, logger } from "./lib/logger";

const app = createApp();
const server = app.listen(env.PORT, () => logger.info("Jakkar ERP API listening", { port: env.PORT, env: env.NODE_ENV }));
const stopMaintenance = startMaintenance();

let closing = false;
function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  logger.info("shutting down", { signal });
  stopMaintenance();
  // Give in-flight requests 10 seconds, then leave anyway.
  const force = setTimeout(() => { logger.warn("forcing exit"); process.exit(1); }, 10_000);
  force.unref();
  server.close(() => pool.end().then(() => process.exit(0), () => process.exit(1)));
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (e) => { logger.error("unhandled rejection", errFields(e)); void captureError(e, { path: "unhandledRejection" }); });
process.on("uncaughtException", (e) => { logger.error("uncaught exception", errFields(e)); void captureError(e, { path: "uncaughtException" }); shutdown("uncaughtException"); });
