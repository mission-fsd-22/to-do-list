import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";
import mysql from "mysql2/promise";
import {
  TaskValidationError,
  validateTaskDraft,
} from "../src/task-contract.js";

const mysqld =
  process.env.DAILY_MYSQLD_PATH ||
  "C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqld.exe";
const dataDir = await mkdtemp(join(tmpdir(), "daily-m2-mysql-"));
let daemon;
let root;

function freePort() {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const value = socket.address().port;
      socket.close(() => resolve(value));
    });
  });
}

function migrate(env) {
  const result = spawnSync(process.execPath, ["src/migrate.js"], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function rejected(input, field) {
  assert.throws(
    () => validateTaskDraft(input),
    (error) => error instanceof TaskValidationError && error.field === field,
  );
}

const content = {
  format: "quill-delta",
  version: 1,
  data: {
    ops: [
      { insert: "Plan", attributes: { bold: true } },
      { insert: "\n", attributes: { list: "unchecked" } },
      { insert: { divider: true } },
      { insert: "Done\n", attributes: { list: "checked" } },
    ],
  },
};
const draft = {
  title: "  Plan release  ",
  priority: "HIGH",
  status: "TODO",
  startDate: "2026-12-29",
  dueDate: "2026-12-30",
  content,
};

try {
  assert.equal(
    spawnSync(
      mysqld,
      ["--no-defaults", "--initialize-insecure", `--datadir=${dataDir}`],
      {
        encoding: "utf8",
      },
    ).status,
    0,
    "MySQL initialization failed",
  );
  const port = await freePort();
  daemon = spawn(
    mysqld,
    [
      "--no-defaults",
      `--datadir=${dataDir}`,
      "--bind-address=127.0.0.1",
      `--port=${port}`,
      "--console",
    ],
    { stdio: "ignore" },
  );
  for (let attempt = 0; attempt < 150; attempt++) {
    try {
      root = await mysql.createConnection({
        host: "127.0.0.1",
        port,
        user: "root",
        connectTimeout: 1000,
      });
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  assert.ok(root, "Disposable MySQL did not start");
  const password = randomBytes(24).toString("hex");
  for (const database of ["daily_empty", "daily_upgrade"]) {
    await root.query(`CREATE DATABASE ${database}`);
  }
  await root.query("CREATE USER 'daily_test'@'127.0.0.1' IDENTIFIED BY ?", [
    password,
  ]);
  await root.query(
    "GRANT ALL PRIVILEGES ON daily_empty.* TO 'daily_test'@'127.0.0.1'",
  );
  await root.query(
    "GRANT ALL PRIVILEGES ON daily_upgrade.* TO 'daily_test'@'127.0.0.1'",
  );
  const env = (database) => ({
    DAILY_DB_HOST: "127.0.0.1",
    DAILY_DB_PORT: String(port),
    DAILY_DB_NAME: database,
    DAILY_DB_USER: "daily_test",
    DAILY_DB_PASSWORD: password,
    DAILY_DB_SSL_CA_PATH: join(dataDir, "ca.pem"),
  });

  console.log(`Empty migration: ${migrate(env("daily_empty"))}`);
  console.log(`Repeat migration: ${migrate(env("daily_empty"))}`);
  const [tables] = await root.query(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'daily_empty' ORDER BY TABLE_NAME",
  );
  assert.deepEqual(
    tables.map((row) => row.TABLE_NAME),
    ["accounts", "schema_migrations", "sessions", "tasks"],
  );
  const [columns] = await root.query(
    "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'daily_empty' AND TABLE_NAME = 'tasks' ORDER BY ORDINAL_POSITION",
  );
  assert.deepEqual(
    columns.map((row) => row.COLUMN_NAME),
    [
      "id",
      "account_id",
      "modified_by_account_id",
      "title",
      "priority",
      "status",
      "start_date",
      "due_date",
      "content",
      "created_at",
      "updated_at",
      "completed_at",
    ],
  );
  assert.deepEqual(
    columns.map((row) => row.COLUMN_TYPE),
    [
      "bigint unsigned",
      "bigint unsigned",
      "bigint unsigned",
      "varchar(255)",
      "enum('LOW','MEDIUM','HIGH')",
      "enum('TODO','DONE')",
      "date",
      "date",
      "json",
      "timestamp(3)",
      "timestamp(3)",
      "timestamp(3)",
    ],
  );
  assert.deepEqual(
    columns.map((row) => row.IS_NULLABLE),
    ["NO", "NO", "NO", "NO", "NO", "NO", "YES", "YES", "NO", "NO", "NO", "YES"],
  );
  assert.equal(columns[0].COLUMN_KEY, "PRI");
  const [fks] = await root.query(
    "SELECT COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = 'daily_empty' AND TABLE_NAME = 'tasks' AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY COLUMN_NAME",
  );
  assert.deepEqual(
    fks.map((row) => [
      row.COLUMN_NAME,
      row.REFERENCED_TABLE_NAME,
      row.REFERENCED_COLUMN_NAME,
    ]),
    [
      ["account_id", "accounts", "id"],
      ["modified_by_account_id", "accounts", "id"],
    ],
  );
  const [index] = await root.query(
    "SELECT COLUMN_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = 'daily_empty' AND TABLE_NAME = 'tasks' AND INDEX_NAME = 'ix_tasks_account_updated_id' ORDER BY SEQ_IN_INDEX",
  );
  assert.deepEqual(
    index.map((row) => row.COLUMN_NAME),
    ["account_id", "updated_at", "id"],
  );
  const [ledger] = await root.query(
    "SELECT version FROM daily_empty.schema_migrations ORDER BY version",
  );
  assert.deepEqual(
    ledger.map((row) => row.version),
    ["001_accounts", "002_tasks", "003_account_theme"],
  );
  const [empty] = await root.query(
    "SELECT COUNT(*) AS count FROM daily_empty.tasks",
  );
  assert.equal(empty[0].count, 0);
  console.log(
    "Schema: 12 approved task columns/types/nullability; PK, two account FKs, owner/update/id index; ledger=001,002,003; tasks=0",
  );

  await root.query(`CREATE TABLE daily_upgrade.schema_migrations (
    version VARCHAR(100) NOT NULL PRIMARY KEY,
    applied_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ENGINE=InnoDB`);
  const m1 = await readFile(
    new URL("../src/migrations/001_accounts.sql", import.meta.url),
    "utf8",
  );
  await root.query("USE daily_upgrade");
  for (const statement of m1.split(";")) {
    if (statement.trim()) await root.query(statement);
  }
  await root.query(
    "INSERT INTO daily_upgrade.schema_migrations (version) VALUES ('001_accounts')",
  );
  await root.query(
    "INSERT INTO daily_upgrade.accounts (email_normalized,name,password_hash) VALUES ('existing@example.test','Existing','test-only')",
  );
  await root.query(
    "INSERT INTO daily_upgrade.sessions (token_hash,account_id,expires_at) VALUES (RANDOM_BYTES(32),1,DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL 1 DAY))",
  );
  console.log(`Upgrade migration: ${migrate(env("daily_upgrade"))}`);
  console.log(`Repeat upgrade: ${migrate(env("daily_upgrade"))}`);
  const [preserved] = await root.query(
    "SELECT (SELECT COUNT(*) FROM daily_upgrade.accounts) AS accounts, (SELECT COUNT(*) FROM daily_upgrade.sessions) AS sessions, (SELECT COUNT(*) FROM daily_upgrade.tasks) AS tasks",
  );
  assert.deepEqual(
    [preserved[0].accounts, preserved[0].sessions, preserved[0].tasks],
    [1, 1, 0],
  );
  const [upgradedTheme] = await root.query(
    "SELECT theme FROM daily_upgrade.accounts WHERE email_normalized = 'existing@example.test'",
  );
  assert.equal(upgradedTheme[0].theme, "light");
  console.log(
    "Upgrade: existing account/session preserved; no task seed; repeat migration unchanged",
  );

  const valid = validateTaskDraft(draft);
  assert.equal(valid.title, "Plan release");
  rejected({ ...draft, title: "   " }, "title");
  rejected({ ...draft, title: "x".repeat(256) }, "title");
  rejected({ ...draft, priority: "URGENT" }, "priority");
  rejected({ ...draft, status: "ARCHIVED" }, "status");
  rejected({ ...draft, startDate: "2026-02-30" }, "startDate");
  rejected({ ...draft, startDate: "0001-01-01" }, "startDate");
  rejected({ ...draft, dueDate: "2026-12-28" }, "dueDate");
  rejected({ ...draft, accountId: "1" }, "task");
  rejected({ ...draft, modifiedByAccountId: "1" }, "task");
  rejected({ ...draft, completedAt: "2026-12-29T00:00:00.000Z" }, "task");
  rejected(
    {
      ...draft,
      content: {
        ...content,
        data: {
          ops: [{ insert: { image: "javascript:alert(1)" } }, { insert: "\n" }],
        },
      },
    },
    "content",
  );
  rejected(
    {
      ...draft,
      content: {
        ...content,
        data: {
          ops: [
            { insert: "click", attributes: { link: "javascript:alert(1)" } },
            { insert: "\n" },
          ],
        },
      },
    },
    "content",
  );
  rejected(
    {
      ...draft,
      content: {
        ...content,
        data: { ops: [{ insert: "x".repeat(30001) + "\n" }] },
      },
    },
    "content",
  );
  rejected(
    {
      ...draft,
      content: {
        ...content,
        data: {
          ops: Array.from({ length: 2001 }, () => ({ insert: "x" })).concat({
            insert: "\n",
          }),
        },
      },
    },
    "content",
  );
  rejected(
    {
      ...draft,
      content: {
        ...content,
        data: { ops: [{ insert: "é".repeat(30000) + "\n" }] },
      },
    },
    "content",
  );
  rejected(
    {
      ...draft,
      content: {
        ...content,
        data: { ops: [{ insert: "😀".repeat(20000) + "\n" }] },
      },
    },
    "content",
  );
  rejected(
    { ...draft, content: { ...content, data: { ops: [{ insert: "x" }] } } },
    "content",
  );
  assert.deepEqual(
    validateTaskDraft({
      ...draft,
      content: {
        format: "quill-delta",
        version: 1,
        data: { ops: [{ insert: "\n" }] },
      },
    }).content.data.ops,
    [{ insert: "\n" }],
  );
  console.log(
    "Validator: title, enums, real/order dates, identity/timestamp injection, unsupported embed/attribute, 2000 ops, 30000 code points, 64 KiB, terminal/blank newline checked",
  );

  await root.query(
    "INSERT INTO daily_upgrade.tasks (account_id,modified_by_account_id,title,priority,status,start_date,due_date,content) VALUES (1,1,?,?,?,?,?,?)",
    [
      valid.title,
      valid.priority,
      valid.status,
      valid.startDate,
      valid.dueDate,
      JSON.stringify(valid.content),
    ],
  );
  const [roundTrip] = await root.query(
    "SELECT id, account_id, modified_by_account_id, content, completed_at FROM daily_upgrade.tasks",
  );
  assert.equal(roundTrip.length, 1);
  assert.deepEqual(roundTrip[0].content, content);
  assert.equal(roundTrip[0].completed_at, null);
  await assert.rejects(
    root.query(
      "INSERT INTO daily_upgrade.tasks (account_id,modified_by_account_id,title,priority,status,content) VALUES (999,1,'Bad','LOW','TODO','{}')",
    ),
    { code: "ER_NO_REFERENCED_ROW_2" },
  );
  await assert.rejects(
    root.query(
      "INSERT INTO daily_upgrade.tasks (account_id,modified_by_account_id,title,priority,status,content) VALUES (1,999,'Bad','LOW','TODO','{}')",
    ),
    { code: "ER_NO_REFERENCED_ROW_2" },
  );
  console.log(
    "Round-trip: checklist/divider JSON preserved; TODO completed_at=NULL; both account FKs reject missing identity",
  );
} finally {
  if (root) await root.end();
  if (daemon) {
    if (process.platform === "win32") {
      spawnSync("taskkill.exe", ["/PID", String(daemon.pid), "/F", "/T"], {
        stdio: "ignore",
      });
    } else {
      daemon.kill();
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await rm(dataDir, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 300,
  });
}
