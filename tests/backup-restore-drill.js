import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
  createDisposableFixture,
  freePort,
  stopChild,
} from "./support/disposable-fixture.js";

const mysqlBin =
  process.env.DAILY_MYSQL_BIN ||
  "C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin";
const source = "daily_recovery_source";
const target = "daily_recovery_target";
const user = "daily_recovery";
const password = randomBytes(24).toString("hex");
const accountPassword = randomBytes(24).toString("hex");
let fixture;
let app;

async function startApp(env) {
  app = spawn("cmd.exe", ["/d", "/s", "/c", "npm start"], {
    cwd: process.cwd(),
    env,
    stdio: "ignore",
  });
  const health = `http://127.0.0.1:${env.DAILY_PORT}/health`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (app.exitCode !== null) break;
    try {
      if ((await fetch(health)).status === 200) return;
    } catch {
      /* startup pending */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("npm start did not reach ready health");
}

async function stopApp() {
  if (app) await stopChild(app);
  app = null;
}

function mysqlTool(name, args, input) {
  const result = spawnSync(
    join(mysqlBin, `${name}.exe`),
    [
      "--no-defaults",
      "--host=127.0.0.1",
      `--port=${fixture.port}`,
      "--user=root",
      ...args,
    ],
    { input, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
  );
  if (result.status !== 0)
    throw new Error(`${name} failed: ${result.error?.code || result.status}`);
  return result.stdout;
}

async function request(base, path, { method = "GET", body, cookie } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(method === "GET"
        ? {}
        : { origin: base, "content-type": "application/json" }),
      ...(cookie ? { cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    body: await response.json(),
    cookie: response.headers.get("set-cookie"),
  };
}

function expectStatus(response, status) {
  assert.equal(
    response.status,
    status,
    `expected HTTP ${status}, got ${response.status}`,
  );
  return response;
}

try {
  fixture = await createDisposableFixture({ prefix: "daily-m7-recovery-" });
  const root = fixture.root;
  await root.query(`CREATE DATABASE ${source}`);
  await root.query(`CREATE DATABASE ${target}`);
  await root.query(`CREATE USER '${user}'@'127.0.0.1' IDENTIFIED BY ?`, [
    password,
  ]);
  await root.query(
    `GRANT ALL PRIVILEGES ON ${source}.* TO '${user}'@'127.0.0.1'`,
  );
  await root.query(
    `GRANT ALL PRIVILEGES ON ${target}.* TO '${user}'@'127.0.0.1'`,
  );
  const sourceEnv = fixture.env(source, user, password, {
    DAILY_PORT: String(await freePort()),
  });
  const emptyMigration = fixture.migrate(sourceEnv);
  assert.match(emptyMigration, /Applied 003_account_theme/);
  const [initial] = await root.query(
    `SELECT (SELECT COUNT(*) FROM ${source}.accounts) accounts, (SELECT COUNT(*) FROM ${source}.sessions) sessions, (SELECT COUNT(*) FROM ${source}.tasks) tasks`,
  );
  assert.deepEqual(initial[0], { accounts: 0, sessions: 0, tasks: 0 });
  await startApp(sourceEnv);
  let base = `http://127.0.0.1:${sourceEnv.DAILY_PORT}`;
  expectStatus(await request(base, "/health"), 200);
  console.log(
    "Empty UUID startup: migrations applied; counts 0/0/0; health 200 ready",
  );

  async function addAccount(name) {
    const email = `${name.toLowerCase()}@example.test`;
    const registration = expectStatus(
      await request(base, "/api/accounts", {
        method: "POST",
        body: {
          name,
          email,
          jobTitle: "",
          password: accountPassword,
          confirmation: accountPassword,
        },
      }),
      201,
    );
    const login = expectStatus(
      await request(base, "/api/sessions", {
        method: "POST",
        body: { email, password: accountPassword },
      }),
      201,
    );
    return {
      id: registration.body.id,
      email,
      cookie: login.cookie.split(";")[0],
    };
  }
  const alice = await addAccount("Alice");
  const bob = await addAccount("Bob");
  const delta = {
    format: "quill-delta",
    version: 1,
    data: {
      ops: [
        { insert: "Recovery" },
        { insert: "\n", attributes: { list: "checked" } },
      ],
    },
  };
  for (const [account, title] of [
    [alice, "Alice task"],
    [bob, "Bob task"],
  ]) {
    expectStatus(
      await request(base, "/api/tasks", {
        method: "POST",
        cookie: account.cookie,
        body: {
          title,
          priority: "HIGH",
          status: "TODO",
          startDate: null,
          dueDate: null,
          content: delta,
        },
      }),
      201,
    );
  }
  expectStatus(
    await request(base, "/api/profile/theme", {
      method: "PATCH",
      cookie: bob.cookie,
      body: { theme: "dark" },
    }),
    200,
  );
  const [before] = await root.query(
    `SELECT (SELECT COUNT(*) FROM ${source}.accounts) accounts, (SELECT COUNT(*) FROM ${source}.sessions) sessions, (SELECT COUNT(*) FROM ${source}.tasks) tasks, (SELECT COUNT(*) FROM ${source}.schema_migrations) migrations`,
  );
  const [beforeRows] = await root.query(
    `SELECT id, account_id, modified_by_account_id, title, content FROM ${source}.tasks ORDER BY title`,
  );
  const [beforeTheme] = await root.query(
    `SELECT id, theme FROM ${source}.accounts ORDER BY id`,
  );
  const [beforeSessions] = await root.query(
    `SELECT id, account_id, token_hash, expires_at, revoked_at FROM ${source}.sessions ORDER BY id`,
  );
  const [beforeVersions] = await root.query(
    `SELECT version FROM ${source}.schema_migrations ORDER BY version`,
  );
  assert.deepEqual(before[0], {
    accounts: 2,
    sessions: 2,
    tasks: 2,
    migrations: 3,
  });
  await stopApp();

  const dumpPath = join(fixture.dataDir, "recovery.sql");
  mysqlTool("mysqldump", [
    "--single-transaction",
    "--set-gtid-purged=OFF",
    "--no-tablespaces",
    `--result-file=${dumpPath}`,
    source,
  ]);
  mysqlTool("mysql", [
    target,
    `--execute=source ${dumpPath.replaceAll("\\", "/")}`,
  ]);
  const [after] = await root.query(
    `SELECT (SELECT COUNT(*) FROM ${target}.accounts) accounts, (SELECT COUNT(*) FROM ${target}.sessions) sessions, (SELECT COUNT(*) FROM ${target}.tasks) tasks, (SELECT COUNT(*) FROM ${target}.schema_migrations) migrations`,
  );
  const [afterRows] = await root.query(
    `SELECT id, account_id, modified_by_account_id, title, content FROM ${target}.tasks ORDER BY title`,
  );
  const [afterTheme] = await root.query(
    `SELECT id, theme FROM ${target}.accounts ORDER BY id`,
  );
  const [afterSessions] = await root.query(
    `SELECT id, account_id, token_hash, expires_at, revoked_at FROM ${target}.sessions ORDER BY id`,
  );
  const [afterVersions] = await root.query(
    `SELECT version FROM ${target}.schema_migrations ORDER BY version`,
  );
  const [foreignKeys] = await root.query(
    `SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME = 'accounts' ORDER BY TABLE_NAME, COLUMN_NAME`,
    [target],
  );
  assert.deepEqual(after[0], before[0]);
  assert.deepEqual(afterRows, beforeRows);
  assert.deepEqual(afterTheme, beforeTheme);
  assert.deepEqual(afterSessions, beforeSessions);
  assert.deepEqual(afterVersions, beforeVersions);
  assert.equal(foreignKeys.length, 3);
  console.log(
    "Dump/restore: counts 2/2/2/3; UUID/FK, Delta, theme equal in separate target DB",
  );

  const targetEnv = fixture.env(target, user, password, {
    DAILY_PORT: String(await freePort()),
  });
  assert.match(fixture.migrate(targetEnv), /Already applied 003_account_theme/);
  await startApp(targetEnv);
  base = `http://127.0.0.1:${targetEnv.DAILY_PORT}`;
  expectStatus(await request(base, "/health"), 200);
  for (const account of [alice, bob]) {
    const login = expectStatus(
      await request(base, "/api/sessions", {
        method: "POST",
        body: { email: account.email, password: accountPassword },
      }),
      201,
    );
    const cookie = login.cookie.split(";")[0];
    const profile = expectStatus(
      await request(base, "/api/profile", { cookie }),
      200,
    );
    assert.equal(profile.body.id, account.id);
    const tasks = expectStatus(
      await request(base, "/api/tasks", { cookie }),
      200,
    );
    assert.equal(tasks.body.tasks.length, 1);
    assert.deepEqual(tasks.body.tasks[0].content, delta);
  }
  console.log(
    "Restored startup/login/read: health 200; both UUID accounts read one owned Delta task",
  );
  await fixture.stopDatabase();
  expectStatus(await request(base, "/health"), 503);
  console.log("DB outage: health 503 unavailable");
  await stopApp();
  const failedStartup = spawnSync("cmd.exe", ["/d", "/s", "/c", "npm start"], {
    cwd: process.cwd(),
    env: targetEnv,
    encoding: "utf8",
  });
  assert.notEqual(failedStartup.status, 0);
  assert.match(failedStartup.stderr, /Migration failed:/);
  assert.doesNotMatch(failedStartup.stdout, /Daily listening/);
  console.log(
    "DB outage: npm start exits nonzero at migration; no listening server",
  );
  await rm(dumpPath);
} finally {
  await stopApp();
  await fixture?.close();
}
