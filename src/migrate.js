import { readFile } from "node:fs/promises";
import { readConfig } from "./platform/config.js";
import { createDb } from "./platform/db.js";

try {
  const config = readConfig();
  const pool = createDb(config);
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(100) NOT NULL PRIMARY KEY,
      applied_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB`);
    for (const version of ["001_accounts", "002_tasks", "003_account_theme"]) {
      const [existing] = await pool.execute(
        "SELECT version FROM schema_migrations WHERE version = ?",
        [version],
      );
      if (!existing.length) {
        const sql = await readFile(
          new URL(`./migrations/${version}.sql`, import.meta.url),
          "utf8",
        );
        for (const statement of sql.split(";")) {
          if (statement.trim()) await pool.query(statement);
        }
        await pool.execute(
          "INSERT INTO schema_migrations (version) VALUES (?)",
          [version],
        );
        console.log(`Applied ${version}`);
      } else {
        console.log(`Already applied ${version}`);
      }
    }
  } finally {
    await pool.end();
  }
} catch (error) {
  console.error(`Migration failed: ${error.code || error.message}`);
  process.exitCode = 1;
}
