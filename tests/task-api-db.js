import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";
import mysql from "mysql2/promise";
import { createApp } from "../src/app.js";
import { createDb } from "../src/db.js";

const mysqld =
  process.env.DAILY_MYSQLD_PATH ||
  "C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqld.exe";
const dataDir = await mkdtemp(join(tmpdir(), "daily-m2-api-"));
let daemon;
let root;
let pool;
let server;

async function freePort() {
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

const content = {
  format: "quill-delta",
  version: 1,
  data: {
    ops: [
      { insert: "Check", attributes: { bold: true } },
      { insert: "\n", attributes: { list: "unchecked" } },
      { insert: { divider: true } },
      { insert: "Done\n", attributes: { list: "checked" } },
    ],
  },
};
const draft = {
  title: "  Task one  ",
  priority: "HIGH",
  status: "TODO",
  startDate: "2026-12-29",
  dueDate: "2026-12-30",
  content,
};

try {
  const initialized = spawnSync(
    mysqld,
    ["--no-defaults", "--initialize-insecure", `--datadir=${dataDir}`],
    { encoding: "utf8" },
  );
  assert.equal(initialized.status, 0, initialized.stderr);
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
    { stdio: "ignore" },
  );
  for (let attempt = 0; attempt < 150; attempt++) {
    try {
      root = await mysql.createConnection({
        host: "127.0.0.1",
        port: dbPort,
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
  await root.query("CREATE DATABASE daily_task_api");
  await root.query("CREATE USER 'daily_task_api'@'127.0.0.1' IDENTIFIED BY ?", [
    password,
  ]);
  await root.query(
    "GRANT ALL PRIVILEGES ON daily_task_api.* TO 'daily_task_api'@'127.0.0.1'",
  );
  const env = {
    ...process.env,
    DAILY_DB_HOST: "127.0.0.1",
    DAILY_DB_PORT: String(dbPort),
    DAILY_DB_NAME: "daily_task_api",
    DAILY_DB_USER: "daily_task_api",
    DAILY_DB_PASSWORD: password,
    DAILY_DB_SSL_CA_PATH: join(dataDir, "ca.pem"),
  };
  const migrated = spawnSync(process.execPath, ["src/migrate.js"], {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
  });
  assert.equal(migrated.status, 0, migrated.stderr);
  pool = createDb({
    db: {
      host: "127.0.0.1",
      port: dbPort,
      database: "daily_task_api",
      user: "daily_task_api",
      password,
    },
  });
  const port = await freePort();
  server = createApp(pool).listen(port, "127.0.0.1");
  const base = `http://127.0.0.1:${port}`;
  async function api(
    path,
    { method = "GET", body, cookie, origin = base, raw } = {},
  ) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(method === "GET"
          ? {}
          : { origin, "content-type": "application/json" }),
        ...(cookie ? { cookie } : {}),
      },
      ...(raw !== undefined
        ? { body: raw }
        : body === undefined
          ? {}
          : { body: JSON.stringify(body) }),
    });
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json(),
      cookie: response.headers.get("set-cookie"),
    };
  }
  async function account(name) {
    const email = `${name.toLowerCase()}@example.test`;
    const registration = await api("/api/accounts", {
      method: "POST",
      body: {
        name,
        email,
        jobTitle: "",
        password: "A long test password 123",
        confirmation: "A long test password 123",
      },
    });
    assert.equal(registration.status, 201);
    const login = await api("/api/sessions", {
      method: "POST",
      body: { email, password: "A long test password 123" },
    });
    assert.equal(login.status, 201);
    return { id: registration.body.id, cookie: login.cookie.split(";")[0] };
  }
  const alice = await account("Alice");
  const bob = await account("Bob");
  assert.deepEqual(await api("/api/tasks", { cookie: alice.cookie }), {
    status: 200,
    body: { tasks: [] },
    cookie: null,
  });
  for (const method of ["GET", "PUT", "PATCH", "DELETE"]) {
    const path =
      method === "PATCH" ? "/api/tasks/999/status" : "/api/tasks/999";
    const result = await api(path, {
      method,
      cookie: alice.cookie,
      body:
        method === "PUT"
          ? draft
          : method === "PATCH"
            ? { status: "DONE" }
            : undefined,
    });
    assert.equal(result.status, 404, `${method} unknown ID`);
  }
  assert.equal(
    (await api("/api/tasks", { method: "POST", body: draft })).status,
    401,
  );
  assert.equal(
    (
      await api("/api/tasks", {
        method: "POST",
        body: draft,
        cookie: alice.cookie,
        origin: "http://evil.test",
      })
    ).status,
    403,
  );
  const created = await api("/api/tasks", {
    method: "POST",
    body: draft,
    cookie: alice.cookie,
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.title, "Task one");
  assert.equal(created.body.modifiedBy, "Alice");
  assert.deepEqual(created.body.content, content);
  assert.equal(created.body.completedAt, null);
  assert.match(created.body.createdAt, /^\d{4}-\d\d-\d\dT.*Z$/);
  assert.equal(
    (await api(`/api/tasks/${created.body.id}`, { cookie: alice.cookie })).body
      .id,
    created.body.id,
  );
  assert.equal(
    (await api("/api/tasks", { cookie: bob.cookie })).body.tasks.length,
    0,
  );
  const [row] = await root.query(
    "SELECT account_id, modified_by_account_id, content, status, completed_at FROM daily_task_api.tasks WHERE id = ?",
    [created.body.id],
  );
  assert.equal(String(row[0].account_id), alice.id);
  assert.equal(String(row[0].modified_by_account_id), alice.id);
  assert.deepEqual(row[0].content, content);
  assert.equal(row[0].completed_at, null);
  for (const [method, path, body] of [
    ["GET", `/api/tasks/${created.body.id}`],
    ["PUT", `/api/tasks/${created.body.id}`, draft],
    ["PATCH", `/api/tasks/${created.body.id}/status`, { status: "DONE" }],
    ["DELETE", `/api/tasks/${created.body.id}`],
  ]) {
    assert.equal(
      (await api(path, { method, body, cookie: bob.cookie })).status,
      404,
      `${method} foreign ID`,
    );
  }
  assert.equal(
    (await api("/api/tasks/0", { cookie: alice.cookie })).status,
    400,
  );
  assert.equal(
    (await api("/api/tasks/18446744073709551616", { cookie: alice.cookie }))
      .status,
    400,
  );
  const invalid = [
    [{ ...draft, title: " " }, "title"],
    [{ ...draft, dueDate: "2026-12-28" }, "dueDate"],
    [{ ...draft, startDate: "2026-02-30" }, "startDate"],
    [{ ...draft, priority: "URGENT" }, "priority"],
    [{ ...draft, status: "LATER" }, "status"],
    [{ ...draft, accountId: bob.id }, "task"],
    [{ ...draft, modifiedByAccountId: bob.id }, "task"],
    [
      {
        ...draft,
        content: {
          ...content,
          data: { ops: [{ insert: { image: "x" } }, { insert: "\n" }] },
        },
      },
      "content",
    ],
    [
      {
        ...draft,
        content: {
          ...content,
          data: { ops: [{ insert: "x".repeat(30001) + "\n" }] },
        },
      },
      "content",
    ],
    [
      {
        ...draft,
        content: {
          ...content,
          data: { ops: [{ insert: "😀".repeat(20000) + "\n" }] },
        },
      },
      "content",
    ],
  ];
  for (const [body, field] of invalid) {
    const result = await api("/api/tasks", {
      method: "POST",
      body,
      cookie: alice.cookie,
    });
    assert.deepEqual(result.body, { error: "validation_error", field });
    assert.equal(result.status, 400);
  }
  assert.equal(
    (
      await api("/api/tasks", {
        method: "POST",
        cookie: alice.cookie,
        raw: "{",
      })
    ).body.error,
    "invalid_json",
  );
  assert.equal(
    (
      await api("/api/tasks", {
        method: "POST",
        cookie: alice.cookie,
        raw: "x".repeat(140000),
      })
    ).status,
    400,
  );
  const [afterInvalid] = await root.query(
    "SELECT COUNT(*) AS count FROM daily_task_api.tasks",
  );
  assert.equal(afterInvalid[0].count, 1);
  for (const [body, field] of invalid) {
    const result = await api(`/api/tasks/${created.body.id}`, {
      method: "PUT",
      body,
      cookie: alice.cookie,
    });
    assert.equal(result.status, 400);
    assert.deepEqual(result.body, { error: "validation_error", field });
  }
  assert.equal(
    (await api(`/api/tasks/${created.body.id}`, { cookie: alice.cookie })).body
      .title,
    "Task one",
  );
  const largeContent = {
    ...content,
    data: { ops: [{ insert: "x".repeat(20000) + "\n" }] },
  };
  const large = await api("/api/tasks", {
    method: "POST",
    body: { ...draft, title: "Large valid", content: largeContent },
    cookie: alice.cookie,
  });
  assert.equal(large.status, 201);
  assert.deepEqual(
    (await api(`/api/tasks/${large.body.id}`, { cookie: alice.cookie })).body
      .content,
    largeContent,
  );
  assert.equal(
    (
      await api(`/api/tasks/${large.body.id}`, {
        method: "DELETE",
        cookie: alice.cookie,
      })
    ).status,
    204,
  );
  const done = await api(`/api/tasks/${created.body.id}/status`, {
    method: "PATCH",
    body: { status: "DONE" },
    cookie: alice.cookie,
  });
  assert.equal(done.status, 200);
  assert.equal(done.body.status, "DONE");
  assert.ok(done.body.completedAt);
  const repeated = await api(`/api/tasks/${created.body.id}/status`, {
    method: "PATCH",
    body: { status: "DONE" },
    cookie: alice.cookie,
  });
  assert.equal(repeated.body.completedAt, done.body.completedAt);
  const edited = await api(`/api/tasks/${created.body.id}`, {
    method: "PUT",
    body: { ...draft, title: "Edited", status: "DONE" },
    cookie: alice.cookie,
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.completedAt, done.body.completedAt);
  assert.equal(edited.body.title, "Edited");
  const reopened = await api(`/api/tasks/${created.body.id}`, {
    method: "PUT",
    body: { ...draft, title: "Reopened" },
    cookie: alice.cookie,
  });
  assert.equal(reopened.body.status, "TODO");
  assert.equal(reopened.body.completedAt, null);
  async function storedStatus(id) {
    const [rows] = await root.query(
      "SELECT status, completed_at, account_id, modified_by_account_id FROM daily_task_api.tasks WHERE id = ?",
      [id],
    );
    return rows[0];
  }
  for (const method of ["PUT", "PATCH"]) {
    const fixture = await api("/api/tasks", {
      method: "POST",
      body: { ...draft, title: `${method} transitions` },
      cookie: alice.cookie,
    });
    assert.equal(fixture.status, 201);
    const id = fixture.body.id;
    const path = `/api/tasks/${id}${method === "PATCH" ? "/status" : ""}`;
    const change = (status, cookie = alice.cookie) =>
      api(path, {
        method,
        body: method === "PUT" ? { ...draft, status } : { status },
        cookie,
      });
    const initial = await storedStatus(id);
    assert.equal(initial.status, "TODO");
    assert.equal(initial.completed_at, null);
    const firstDone = await change("DONE");
    const doneRow = await storedStatus(id);
    assert.equal(firstDone.status, 200, `${method} TODO to DONE`);
    assert.equal(firstDone.body.status, doneRow.status);
    assert.equal(
      firstDone.body.completedAt,
      doneRow.completed_at.toISOString(),
    );
    assert.equal(String(doneRow.account_id), alice.id);
    assert.equal(String(doneRow.modified_by_account_id), alice.id);
    const sameDone = await change("DONE");
    const sameDoneRow = await storedStatus(id);
    assert.equal(sameDone.status, 200, `${method} DONE to DONE`);
    assert.equal(sameDone.body.completedAt, firstDone.body.completedAt);
    assert.equal(
      sameDoneRow.completed_at.toISOString(),
      firstDone.body.completedAt,
    );
    const toDo = await change("TODO");
    const toDoRow = await storedStatus(id);
    assert.equal(toDo.status, 200, `${method} DONE to TODO`);
    assert.equal(toDo.body.completedAt, null);
    assert.equal(toDoRow.status, "TODO");
    assert.equal(toDoRow.completed_at, null);
    const sameToDo = await change("TODO");
    const sameToDoRow = await storedStatus(id);
    assert.equal(sameToDo.status, 200, `${method} TODO to TODO`);
    assert.equal(sameToDo.body.completedAt, null);
    assert.equal(sameToDoRow.completed_at, null);
    assert.equal((await change("DONE", bob.cookie)).status, 404);
    assert.deepEqual(await storedStatus(id), sameToDoRow);
    assert.equal(
      (
        await api(`/api/tasks/999${method === "PATCH" ? "/status" : ""}`, {
          method,
          body:
            method === "PUT"
              ? { ...draft, status: "DONE" }
              : { status: "DONE" },
          cookie: alice.cookie,
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await api(path.replace(/\/status$/, ""), {
          method: "DELETE",
          cookie: alice.cookie,
        })
      ).status,
      204,
    );
  }
  assert.equal(
    (
      await api(`/api/tasks/${created.body.id}/status`, {
        method: "PATCH",
        body: { status: "bad" },
        cookie: alice.cookie,
      })
    ).status,
    400,
  );
  const concurrent = await Promise.all([
    api("/api/tasks", {
      method: "POST",
      body: { ...draft, title: "Alice two" },
      cookie: alice.cookie,
    }),
    api("/api/tasks", {
      method: "POST",
      body: { ...draft, title: "Bob one" },
      cookie: bob.cookie,
    }),
  ]);
  assert.deepEqual(
    concurrent.map((result) => result.status),
    [201, 201],
  );
  assert.deepEqual(
    (await api("/api/tasks", { cookie: alice.cookie })).body.tasks
      .map((task) => task.title)
      .sort(),
    ["Alice two", "Reopened"],
  );
  assert.deepEqual(
    (await api("/api/tasks", { cookie: bob.cookie })).body.tasks.map(
      (task) => task.title,
    ),
    ["Bob one"],
  );
  await root.query(
    "CREATE TRIGGER daily_task_api.fail_task_insert BEFORE INSERT ON daily_task_api.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
  );
  assert.equal(
    (
      await api("/api/tasks", {
        method: "POST",
        body: draft,
        cookie: alice.cookie,
      })
    ).status,
    503,
  );
  await root.query("DROP TRIGGER daily_task_api.fail_task_insert");
  await root.query(
    "CREATE TRIGGER daily_task_api.fail_task_update BEFORE UPDATE ON daily_task_api.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
  );
  assert.equal(
    (
      await api(`/api/tasks/${created.body.id}/status`, {
        method: "PATCH",
        body: { status: "DONE" },
        cookie: alice.cookie,
      })
    ).status,
    503,
  );
  assert.equal(
    (
      await api(`/api/tasks/${created.body.id}`, {
        method: "PUT",
        body: { ...draft, status: "DONE" },
        cookie: alice.cookie,
      })
    ).status,
    503,
  );
  await root.query("DROP TRIGGER daily_task_api.fail_task_update");
  const afterFailedWrite = await storedStatus(created.body.id);
  assert.equal(afterFailedWrite.status, "TODO");
  assert.equal(afterFailedWrite.completed_at, null);
  assert.equal(
    (
      await api(`/api/tasks/${created.body.id}`, {
        method: "DELETE",
        cookie: alice.cookie,
      })
    ).status,
    204,
  );
  assert.equal(
    (await api(`/api/tasks/${created.body.id}`, { cookie: alice.cookie }))
      .status,
    404,
  );
  assert.equal(
    (await api("/api/tasks", { cookie: bob.cookie })).body.tasks.length,
    1,
  );
  console.log(
    "Task API: empty, CRUD/Delta, PUT/PATCH transition matrix, two-account isolation, invalid matrix, 404, CSRF, faulted writes passed",
  );
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (pool) await pool.end();
  if (root) await root.end();
  if (daemon) {
    if (process.platform === "win32")
      spawnSync("taskkill.exe", ["/PID", String(daemon.pid), "/F", "/T"], {
        stdio: "ignore",
      });
    else daemon.kill();
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await rm(dataDir, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 300,
  });
}
