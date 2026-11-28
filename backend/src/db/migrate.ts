import { pool } from "./pool";
import { runMigrations } from "./migrator";

runMigrations(pool)
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => pool.end());
