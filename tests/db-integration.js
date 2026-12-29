import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import net from "node:net";
import mysql from "mysql2/promise";

const mysqld =
  process.env.DAILY_MYSQLD_PATH ||
  "C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqld.exe";
const dataDir = await mkdtemp(join(tmpdir(), "daily-m1-mysql-"));
let daemon;
let server;
let root;

async function stopChild(child) {
  if (!child) return;
  if (process.platform === "win32") {
    spawnSync("taskkill.exe", ["/PID", String(child.pid), "/F", "/T"], {
      stdio: "ignore",
    });
  } else {
    child.kill();
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}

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

function runNode(file, env) {
  const result = spawnSync(process.execPath, [file], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`${file}: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

try {
  const initialized = spawnSync(
    mysqld,
    ["--no-defaults", "--initialize-insecure", `--datadir=${dataDir}`],
    {
      encoding: "utf8",
    },
  );
  if (initialized.status !== 0)
    throw new Error(`MySQL initialize: ${initialized.stderr}`);
  const dbPort = await freePort();
  daemon = spawn(
    mysqld,
    [
      "--no-defaults",
      `--datadir=${dataDir}`,
      "--bind-address=127.0.0.1",
      `--port=${dbPort}`,
      "--console",
    ],
    {
      stdio: "ignore",
    },
  );
  let lastDbError;
  for (let attempt = 0; attempt < 150; attempt++) {
    try {
      root = await mysql.createConnection({
        host: "127.0.0.1",
        port: dbPort,
        user: "root",
        connectTimeout: 1000,
      });
      break;
    } catch (error) {
      lastDbError = error.code;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!root) throw new Error(`Disposable MySQL did not start: ${lastDbError}`);
  const password = randomBytes(24).toString("hex");
  await root.query("CREATE DATABASE daily_test");
  await root.query("CREATE USER 'daily_test'@'127.0.0.1' IDENTIFIED BY ?", [
    password,
  ]);
  await root.query(
    "GRANT ALL PRIVILEGES ON daily_test.* TO 'daily_test'@'127.0.0.1'",
  );
  const env = {
    DAILY_DB_HOST: "127.0.0.1",
    DAILY_DB_PORT: String(dbPort),
    DAILY_DB_NAME: "daily_test",
    DAILY_DB_USER: "daily_test",
    DAILY_DB_PASSWORD: password,
    DAILY_DB_SSL_CA_PATH: join(dataDir, "ca.pem"),
    DAILY_PORT: String(await freePort()),
  };
  console.log(runNode("src/migrate.js", env));
  console.log(runNode("src/migrate.js", env));
  const [tables] = await root.query(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'daily_test' ORDER BY TABLE_NAME",
  );
  const [unique] = await root.query(
    "SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = 'daily_test' AND TABLE_NAME = 'accounts' AND NON_UNIQUE = 0 AND COLUMN_NAME = 'email_normalized'",
  );
  const [foreign] = await root.query(
    "SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = 'daily_test' AND TABLE_NAME = 'sessions' AND REFERENCED_TABLE_NAME = 'accounts'",
  );
  const [columns] = await root.query(
    "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'daily_test' AND TABLE_NAME = 'sessions' AND COLUMN_NAME IN ('expires_at','revoked_at','account_id')",
  );
  const [counts] = await root.query(
    "SELECT (SELECT COUNT(*) FROM daily_test.accounts) AS accounts, (SELECT COUNT(*) FROM daily_test.sessions) AS sessions",
  );
  if (
    tables.length !== 3 ||
    !unique.length ||
    !foreign.length ||
    columns.length !== 3 ||
    counts[0].accounts !== 0 ||
    counts[0].sessions !== 0
  ) {
    throw new Error("Schema or empty state did not meet contract");
  }
  console.log(
    `Schema: ${tables.map((row) => row.TABLE_NAME).join(", ")}; unique email, session owner/expiry/revocation; accounts=0 sessions=0`,
  );
  await root.query(
    "INSERT INTO daily_test.accounts (email_normalized, name, password_hash) VALUES ('same@example.test', 'First', 'test-only')",
  );
  let duplicateRejected = false;
  try {
    await root.query(
      "INSERT INTO daily_test.accounts (email_normalized, name, password_hash) VALUES ('same@example.test', 'Second', 'test-only')",
    );
  } catch (error) {
    duplicateRejected = error.code === "ER_DUP_ENTRY";
  }
  if (!duplicateRejected) throw new Error("Duplicate email was accepted");
  await root.query(
    "DELETE FROM daily_test.accounts WHERE email_normalized = 'same@example.test'",
  );
  console.log(
    "Duplicate normalized email: rejected; temporary account removed",
  );
  server = spawn(process.execPath, ["src/server.js"], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    stdio: "ignore",
  });
  let response;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      response = await fetch(`http://127.0.0.1:${env.DAILY_PORT}/health`);
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  if (response?.status !== 200 || (await response.json()).status !== "ready")
    throw new Error("Ready health failed");
  console.log("Health with MySQL: 200 ready");
  const [afterHealth] = await root.query(
    "SELECT (SELECT COUNT(*) FROM daily_test.accounts) AS accounts, (SELECT COUNT(*) FROM daily_test.sessions) AS sessions",
  );
  if (afterHealth[0].accounts !== 0 || afterHealth[0].sessions !== 0)
    throw new Error("Health created account or session data");
  console.log("After health: accounts=0 sessions=0");
  response = await fetch(`http://127.0.0.1:${env.DAILY_PORT}/missing`);
  if (response.status !== 404 || (await response.json()).error !== "not_found")
    throw new Error("Safe HTTP error failed");
  console.log("Unknown route: 404 not_found, no configuration exposed");
  await root.end();
  root = null;
  await stopChild(daemon);
  daemon = null;
  for (let attempt = 0; attempt < 30; attempt++) {
    response = await fetch(`http://127.0.0.1:${env.DAILY_PORT}/health`);
    if (response.status === 503) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (
    response.status !== 503 ||
    (await response.json()).status !== "unavailable"
  )
    throw new Error("Outage health failed");
  console.log("Health after MySQL outage: 503 unavailable");
} finally {
  if (root) await root.end();
  await stopChild(server);
  await stopChild(daemon);
  await rm(dataDir, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 300,
  });
}
