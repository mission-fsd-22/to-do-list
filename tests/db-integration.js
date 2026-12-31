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
    "SELECT (SELECT COUNT(*) FROM daily_test.accounts) AS accounts, (SELECT COUNT(*) FROM daily_test.sessions) AS sessions, (SELECT COUNT(*) FROM daily_test.tasks) AS tasks",
  );
  if (
    tables.length !== 4 ||
    !unique.length ||
    !foreign.length ||
    columns.length !== 3 ||
    counts[0].accounts !== 0 ||
    counts[0].sessions !== 0 ||
    counts[0].tasks !== 0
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
  const base = `http://127.0.0.1:${env.DAILY_PORT}`;
  async function api(
    path,
    { method = "GET", body, cookie, origin = base } = {},
  ) {
    const result = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(method !== "GET"
          ? { origin, "content-type": "application/json" }
          : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: result.status,
      body: result.status === 204 ? null : await result.json(),
      cookie: result.headers.get("set-cookie"),
    };
  }
  const profile = (name, email) => ({
    name,
    email,
    jobTitle: "Designer",
    password: "A long test password 123",
    confirmation: "A long test password 123",
  });
  const alice = profile("Alice", "Alice@Example.test");
  const bob = profile("Bob", "bob@example.test");
  if (
    (await api("/api/profile")).status !== 401 ||
    (
      await api("/api/sessions", {
        method: "POST",
        body: { email: alice.email, password: alice.password },
      })
    ).status !== 401
  )
    throw new Error("Empty account state was not unauthorized");
  if (
    (
      await api("/api/accounts", {
        method: "POST",
        body: alice,
        origin: "http://evil.test",
      })
    ).status !== 403
  )
    throw new Error("Cross-origin write accepted");
  if (
    (
      await api("/api/accounts", {
        method: "POST",
        body: { ...alice, confirmation: "mismatch" },
      })
    ).status !== 400
  )
    throw new Error("Invalid registration accepted");
  const registered = await api("/api/accounts", {
    method: "POST",
    body: alice,
  });
  if (
    registered.status !== 201 ||
    registered.cookie ||
    registered.body.email !== "alice@example.test"
  )
    throw new Error("Registration failed or silently logged in");
  if (
    (await api("/api/profile")).status !== 401 ||
    (
      await api("/api/accounts", {
        method: "POST",
        body: { ...alice, name: "Overwrite" },
      })
    ).status !== 409
  )
    throw new Error("Duplicate registration or no-session contract failed");
  const [stored] = await root.query(
    "SELECT email_normalized, name, password_hash FROM daily_test.accounts",
  );
  if (
    stored.length !== 1 ||
    stored[0].name !== "Alice" ||
    !stored[0].password_hash.startsWith("scrypt$v1$131072$8$1$") ||
    stored[0].password_hash.includes(alice.password)
  )
    throw new Error("Account persistence/hash failed");
  const second = await api("/api/accounts", { method: "POST", body: bob });
  if (second.status !== 201) throw new Error("Second registration failed");
  const signedAlice = await api("/api/sessions", {
    method: "POST",
    body: { email: alice.email, password: alice.password },
  });
  const signedBob = await api("/api/sessions", {
    method: "POST",
    body: { email: bob.email, password: bob.password },
  });
  for (const signed of [signedAlice, signedBob]) {
    if (
      signed.status !== 201 ||
      !signed.cookie?.includes("HttpOnly") ||
      !signed.cookie?.includes("SameSite=Lax") ||
      !signed.cookie?.includes("Path=/") ||
      !signed.cookie?.includes("Max-Age=604800") ||
      signed.cookie.includes("Domain=")
    )
      throw new Error("Session cookie contract failed");
  }
  const aliceCookie = signedAlice.cookie.split(";")[0];
  const bobCookie = signedBob.cookie.split(";")[0];
  const [sessionRows] = await root.query(
    "SELECT token_hash, account_id, revoked_at FROM daily_test.sessions",
  );
  if (
    sessionRows.length !== 2 ||
    sessionRows.some((row) => row.token_hash.length !== 32)
  )
    throw new Error("Session persistence failed");
  const readAlice = await api("/api/profile?accountId=" + second.body.id, {
    cookie: aliceCookie,
  });
  const readBob = await api("/api/profile", { cookie: bobCookie });
  if (
    readAlice.status !== 200 ||
    readAlice.body.id !== registered.body.id ||
    readBob.body.id !== second.body.id ||
    Object.keys(readAlice.body).sort().join(",") !==
      "email,id,jobTitle,name,theme" ||
    readAlice.body.theme !== "light" ||
    JSON.stringify(readAlice.body).includes("password")
  )
    throw new Error("Profile ownership failed");
  if (
    (await api("/api/profile", { cookie: "daily_session=forged" })).status !==
      401 ||
    (
      await api("/api/sessions/current", {
        method: "DELETE",
        cookie: aliceCookie,
        origin: "http://evil.test",
      })
    ).status !== 403
  )
    throw new Error("Forged session or CSRF defense failed");
  const concurrent = await Promise.all([
    api("/api/profile", { cookie: aliceCookie }),
    api("/api/profile", { cookie: bobCookie }),
  ]);
  if (concurrent[0].body.id === concurrent[1].body.id)
    throw new Error("Concurrent profile isolation failed");
  const logout = await api("/api/sessions/current", {
    method: "DELETE",
    cookie: aliceCookie,
  });
  if (
    logout.status !== 204 ||
    !logout.cookie?.includes("Expires=Thu, 01 Jan 1970") ||
    (await api("/api/profile", { cookie: aliceCookie })).status !== 401 ||
    (
      await api("/api/sessions/current", {
        method: "DELETE",
        cookie: aliceCookie,
      })
    ).status !== 401
  )
    throw new Error("Session revocation failed");
  await root.query(
    "UPDATE daily_test.sessions SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE account_id = ?",
    [second.body.id],
  );
  if ((await api("/api/profile", { cookie: bobCookie })).status !== 401)
    throw new Error("Expired session accepted");
  for (let attempt = 0; attempt < 5; attempt++) {
    if (
      (
        await api("/api/sessions", {
          method: "POST",
          body: { email: "absent@example.test", password: "wrong" },
        })
      ).status !== 401
    )
      throw new Error("Invalid credentials were not rejected");
  }
  if (
    (
      await api("/api/sessions", {
        method: "POST",
        body: { email: "absent@example.test", password: "wrong" },
      })
    ).status !== 429
  )
    throw new Error("Login attempt limit failed");
  if (
    (
      await api("/api/sessions", {
        method: "POST",
        body: { email: alice.email, password: "wrong" },
      })
    ).status !== 401
  )
    throw new Error("Known account wrong password was not rejected");
  await root.query(
    "CREATE TRIGGER daily_test.fail_account_insert BEFORE INSERT ON daily_test.accounts FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
  );
  const rejectedWrite = await api("/api/accounts", {
    method: "POST",
    body: profile("Carol", "carol@example.test"),
  });
  await root.query("DROP TRIGGER daily_test.fail_account_insert");
  const [afterRejectedAccount] = await root.query(
    "SELECT COUNT(*) AS count FROM daily_test.accounts",
  );
  if (rejectedWrite.status !== 503 || afterRejectedAccount[0].count !== 2)
    throw new Error("Failed account write reported success or persisted data");
  await root.query(
    "CREATE TRIGGER daily_test.fail_session_insert BEFORE INSERT ON daily_test.sessions FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
  );
  const rejectedSession = await api("/api/sessions", {
    method: "POST",
    body: { email: alice.email, password: alice.password },
  });
  await root.query("DROP TRIGGER daily_test.fail_session_insert");
  const [afterRejectedSession] = await root.query(
    "SELECT COUNT(*) AS count FROM daily_test.sessions",
  );
  if (
    rejectedSession.status !== 503 ||
    rejectedSession.cookie ||
    afterRejectedSession[0].count !== 2
  )
    throw new Error("Failed session write reported success or persisted data");
  const [beforeRestart] = await root.query(
    "SELECT COUNT(*) AS accounts FROM daily_test.accounts",
  );
  await stopChild(server);
  server = spawn(process.execPath, ["src/server.js"], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    stdio: "ignore",
  });
  let freshLogin;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      freshLogin = await api("/api/sessions", {
        method: "POST",
        body: { email: alice.email, password: alice.password },
      });
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  if (
    freshLogin?.status !== 201 ||
    (await api("/api/profile", { cookie: freshLogin.cookie.split(";")[0] }))
      .body.id !== registered.body.id ||
    beforeRestart[0].accounts !== 2
  )
    throw new Error("Restart/persisted profile failed");
  console.log(
    "Auth: empty, validation, duplicate, hash, two-account isolation, session lifecycle, CSRF, rate limit, restart passed",
  );
  response = await fetch(`http://127.0.0.1:${env.DAILY_PORT}/api/missing`);
  if (response.status !== 404 || (await response.json()).error !== "not_found")
    throw new Error("Safe HTTP error failed");
  console.log("Unknown API route: 404 not_found, no configuration exposed");
  await root.end();
  root = null;
  await stopChild(daemon);
  daemon = null;
  const failedRegister = await api("/api/accounts", {
    method: "POST",
    body: profile("Carol", "carol@example.test"),
  });
  const failedLogin = await api("/api/sessions", {
    method: "POST",
    body: { email: alice.email, password: alice.password },
  });
  if (
    failedRegister.status !== 503 ||
    failedLogin.status !== 503 ||
    (await api("/api/profile", { cookie: freshLogin.cookie.split(";")[0] }))
      .status !== 503
  )
    throw new Error("Database outage reported auth success");
  console.log(
    "Auth after MySQL outage: 503 safe failure, no reported write success",
  );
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
