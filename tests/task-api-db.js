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
import { changeProfile } from "../src/account-repository.js";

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
  const discovery = (query, cookie = alice.cookie) =>
    api(`/api/tasks?localDay=2026-03-08${query}`, { cookie });
  const emptyAccount = await account("Empty");
  assert.deepEqual((await discovery("&page=99", emptyAccount.cookie)).body, {
    tasks: [],
    counts: { Today: 0, Upcoming: 0, "To Do": 0, Completed: 0, Overdue: 0 },
    total: 0,
    page: 1,
    pageSize: 10,
  });
  const first = await api("/api/tasks", {
    method: "POST",
    body: { ...draft, title: "First", startDate: null, dueDate: "2026-03-08" },
    cookie: emptyAccount.cookie,
  });
  assert.equal(first.status, 201);
  assert.deepEqual(
    (await discovery("&view=Today&page=99", emptyAccount.cookie)).body.counts,
    {
      Today: 1,
      Upcoming: 0,
      "To Do": 1,
      Completed: 0,
      Overdue: 0,
    },
  );
  assert.equal(
    (await discovery("&view=Today&page=99", emptyAccount.cookie)).body.page,
    1,
  );
  const fixture = [
    ["Plan launch", "TODO", "HIGH", "2026-03-08", "2026-03-10"],
    ["File taxes", "TODO", "LOW", null, "2026-03-07"],
    ["Plan travel", "TODO", "MEDIUM", "2026-03-10", null],
    ["Open inbox", "TODO", "LOW", null, null],
    ["File archive", "DONE", "HIGH", null, "2026-03-07"],
    ["Call team", "TODO", "MEDIUM", "2026-03-09", "2026-03-09"],
    ["Anomalous row", "TODO", "HIGH", "2026-03-10", "2026-03-07"],
    ["Mail draft", "TODO", "LOW", null, "2026-03-08"],
  ];
  const matrixAccount = await account("Matrix");
  const matrixDiscovery = (query) => discovery(query, matrixAccount.cookie);
  await root.query("SET time_zone = '+00:00'");
  for (const [title, status, priority, start, due] of fixture) {
    await root.query(
      "INSERT INTO daily_task_api.tasks (account_id,modified_by_account_id,title,status,priority,start_date,due_date,content,completed_at) VALUES (?,?,?,?,?,?,?,?,?)",
      [
        matrixAccount.id,
        matrixAccount.id,
        title,
        status,
        priority,
        start,
        due,
        JSON.stringify(content),
        status === "DONE" ? "2026-03-08 06:00:00.000" : null,
      ],
    );
  }
  const ny = await matrixDiscovery("");
  assert.equal(ny.status, 200);
  assert.deepEqual(ny.body.counts, {
    Today: 2,
    Upcoming: 4,
    "To Do": 7,
    Completed: 1,
    Overdue: 2,
  });
  assert.equal(ny.body.total, 8);
  assert.equal(ny.body.tasks.length, 8);
  assert.deepEqual(Object.keys(ny.body.tasks[0]), Object.keys(created.body));
  const tokyo = await api("/api/tasks?localDay=2026-03-09", {
    cookie: matrixAccount.cookie,
  });
  assert.deepEqual(tokyo.body.counts, {
    Today: 1,
    Upcoming: 3,
    "To Do": 7,
    Completed: 1,
    Overdue: 3,
  });
  for (const [view, expected] of [
    ["Today", ["Plan launch", "Mail draft"]],
    ["Upcoming", ["Plan launch", "Plan travel", "Call team", "Anomalous row"]],
    ["Overdue", ["File taxes", "Anomalous row"]],
    ["Completed", ["File archive"]],
  ]) {
    const result = await matrixDiscovery(`&view=${encodeURIComponent(view)}`);
    assert.equal(result.body.total, expected.length);
    assert.deepEqual(
      result.body.tasks.map((task) => task.title).sort(),
      expected.sort(),
    );
  }
  assert.deepEqual((await matrixDiscovery("&search=%25")).body.tasks, []);
  assert.equal(
    (await matrixDiscovery("&search=plan&priority=HIGH")).body.total,
    1,
  );
  assert.equal(
    (await matrixDiscovery("&search=FILE&view=Completed")).body.tasks[0].title,
    "File archive",
  );
  assert.equal(
    (await matrixDiscovery("&dateField=dueDate&from=2026-03-10")).body.total,
    1,
  );
  assert.equal(
    (await matrixDiscovery("&dateField=dueDate&to=2026-03-07")).body.total,
    3,
  );
  assert.equal(
    (await matrixDiscovery("&dateField=dueDate&from=2026-03-08&to=2026-03-08"))
      .body.total,
    1,
  );
  assert.equal(
    (
      await matrixDiscovery(
        "&dateField=completedAt&from=2026-03-08&to=2026-03-08&fromInstant=2026-03-08T05%3A00%3A00.000Z&toExclusive=2026-03-09T04%3A00%3A00.000Z",
      )
    ).body.total,
    1,
  );
  await root.query(
    "INSERT INTO daily_task_api.tasks (account_id,modified_by_account_id,title,status,priority,content) VALUES (?, ?, '100%_ literal', 'TODO', 'LOW', ?)",
    [matrixAccount.id, matrixAccount.id, JSON.stringify(content)],
  );
  assert.equal((await matrixDiscovery("&search=%25%5F")).body.total, 1);
  assert.equal((await matrixDiscovery("&search=%5F%25")).body.total, 0);
  const bobDiscovery = await discovery("&view=Today&accountId=1", bob.cookie);
  assert.deepEqual(bobDiscovery.body, {
    error: "validation_error",
    field: "accountId",
  });
  assert.equal(bobDiscovery.status, 400);
  assert.equal((await discovery("", bob.cookie)).body.total, 1);
  assert.equal((await api("/api/tasks?accountId=1")).status, 401);
  const invalidQueries = [
    ["&view=Tomorrow", "view"],
    ["&view=", "view"],
    ["&localDay=2026-03-09", "localDay"],
    ["&from=2026-02-30", "from"],
    ["&localDay=2026-02-30", "localDay"],
    ["&from=2026-03-10&to=2026-03-08", "to"],
    ["&priority=URGENT", "priority"],
    ["&dateField=bad", "dateField"],
    ["&dateField=title", "dateField"],
    ["&dateField=__proto__", "dateField"],
    ["&dateField=", "dateField"],
    ["&sort=bad", "sort"],
    ["&sort=__proto__", "sort"],
    ["&sort=", "sort"],
    ["&order=bad", "order"],
    ["&order=", "order"],
    ["&page=0", "page"],
    ["&page=-1", "page"],
    ["&page=1.5", "page"],
    ["&page=9007199254740992", "page"],
    ["&pageSize=11", "pageSize"],
    ["&unknown=x", "unknown"],
    ["&search=x&search=y", "search"],
    ["&search=" + "x".repeat(256), "search"],
    ["&dateField=createdAt&from=2026-03-08", "fromInstant"],
    ["&dateField=createdAt&from=2026-03-08&fromInstant=bad", "fromInstant"],
    [
      "&dateField=createdAt&from=2026-03-08&fromInstant=2026-03-08T05%3A00%3A00.000Z&to=2026-03-08",
      "toExclusive",
    ],
    ["&toExclusive=", "toExclusive"],
    [
      "&dateField=createdAt&fromInstant=2026-03-08T05%3A00%3A00.000Z",
      "fromInstant",
    ],
  ];
  for (const [query, field] of invalidQueries) {
    const result = await discovery(query);
    assert.equal(result.status, 400, query);
    assert.deepEqual(result.body, { error: "validation_error", field });
  }
  const edgeAccount = await account("Edges");
  const edgeDiscovery = (query) => discovery(query, edgeAccount.cookie);
  await root.query(
    "INSERT INTO daily_task_api.tasks (account_id,modified_by_account_id,title,status,priority,content) VALUES (?, ?, 'T4 null', 'TODO', 'LOW', ?)",
    [edgeAccount.id, edgeAccount.id, JSON.stringify(content)],
  );
  for (const [title, completedAt] of [
    ["T0", "2026-03-08 04:59:59.999"],
    ["T1", "2026-03-08 05:00:00.000"],
    ["T2", "2026-03-09 03:59:59.999"],
    ["T3", "2026-03-09 04:00:00.000"],
    ["F0", "2026-11-01 03:59:59.999"],
    ["F1", "2026-11-01 04:00:00.000"],
    ["F2", "2026-11-02 04:59:59.999"],
    ["F3", "2026-11-02 05:00:00.000"],
  ]) {
    await root.query(
      "INSERT INTO daily_task_api.tasks (account_id,modified_by_account_id,title,status,priority,content,completed_at,created_at,updated_at) VALUES (?,? ,?,'DONE','LOW',?,?,?,?)",
      [
        edgeAccount.id,
        edgeAccount.id,
        title,
        JSON.stringify(content),
        completedAt,
        completedAt,
        completedAt,
      ],
    );
  }
  for (const field of ["completedAt", "createdAt", "modifiedAt"]) {
    const spring = await edgeDiscovery(
      `&dateField=${field}&from=2026-03-08&to=2026-03-08&fromInstant=2026-03-08T05%3A00%3A00.000Z&toExclusive=2026-03-09T04%3A00%3A00.000Z`,
    );
    assert.deepEqual(spring.body.tasks.map((task) => task.title).sort(), [
      "T1",
      "T2",
    ]);
    assert.equal(spring.body.total, 2);
    const fall = await api(
      `/api/tasks?localDay=2026-11-01&dateField=${field}&from=2026-11-01&to=2026-11-01&fromInstant=2026-11-01T04%3A00%3A00.000Z&toExclusive=2026-11-02T05%3A00%3A00.000Z`,
      { cookie: edgeAccount.cookie },
    );
    assert.deepEqual(fall.body.tasks.map((task) => task.title).sort(), [
      "F1",
      "F2",
    ]);
    assert.equal(fall.body.total, 2);
  }
  const pageAccount = await account("Pages");
  const pageDiscovery = (query) => discovery(query, pageAccount.cookie);
  for (let index = 1; index <= 53; index++) {
    await root.query(
      "INSERT INTO daily_task_api.tasks (account_id,modified_by_account_id,title,status,priority,content,updated_at) VALUES (?, ?, ?, 'TODO', 'LOW', ?, '2026-03-08 12:00:00.000')",
      [
        pageAccount.id,
        pageAccount.id,
        `Row ${String(index).padStart(2, "0")}`,
        JSON.stringify(content),
      ],
    );
  }
  for (const [query, page, length] of [
    ["&page=1", 1, 10],
    ["&page=6", 6, 3],
    ["&page=99", 6, 3],
    ["&pageSize=25&page=3", 3, 3],
    ["&pageSize=50&page=2", 2, 3],
  ]) {
    const result = await pageDiscovery(query);
    assert.equal(result.body.total, 53);
    assert.equal(result.body.page, page);
    assert.equal(result.body.tasks.length, length);
  }
  assert.deepEqual(
    (await pageDiscovery("&page=99")).body.tasks.map((task) => task.title),
    ["Row 03", "Row 02", "Row 01"],
  );
  assert.equal((await pageDiscovery("&search=Row%2001&page=99")).body.page, 1);
  const sortAccount = await account("Sorts");
  const sortDiscovery = (query) => discovery(query, sortAccount.cookie);
  for (const [title, priority, start] of [
    ["Alpha", "LOW", "2026-03-08"],
    ["Alpha", "LOW", "2026-03-08"],
    ["Beta", "MEDIUM", null],
    ["Gamma", "HIGH", "2026-03-09"],
  ]) {
    await root.query(
      "INSERT INTO daily_task_api.tasks (account_id,modified_by_account_id,title,status,priority,start_date,content) VALUES (?, ?, ?, 'TODO', ?, ?, ?)",
      [
        sortAccount.id,
        sortAccount.id,
        title,
        priority,
        start,
        JSON.stringify(content),
      ],
    );
  }
  for (const sort of ["startDate", "priority", "title"]) {
    const asc = (await sortDiscovery(`&sort=${sort}&order=asc`)).body.tasks;
    const desc = (await sortDiscovery(`&sort=${sort}&order=desc`)).body.tasks;
    assert.ok(BigInt(asc[0].id) > BigInt(asc[1].id));
    if (sort === "startDate") {
      assert.equal(asc[3].startDate, null);
      assert.equal(desc[3].startDate, null);
      assert.equal(desc[0].title, "Gamma");
    } else {
      assert.equal(asc[0].title, "Alpha");
      assert.equal(desc[0].title, "Gamma");
    }
  }
  let insertedDuringSnapshot = false;
  const snapshotPool = new Proxy(pool, {
    get(target, property) {
      if (property === "getConnection") {
        return async () => {
          const connection = await target.getConnection();
          return new Proxy(connection, {
            get(inner, key) {
              if (key === "execute") {
                return async (...args) => {
                  const result = await inner.execute(...args);
                  if (
                    !insertedDuringSnapshot &&
                    String(args[0]).includes("AS Overdue")
                  ) {
                    insertedDuringSnapshot = true;
                    await root.query(
                      "INSERT INTO daily_task_api.tasks (account_id,modified_by_account_id,title,status,priority,content) VALUES (?, ?, 'Concurrent row', 'TODO', 'LOW', ?)",
                      [pageAccount.id, pageAccount.id, JSON.stringify(content)],
                    );
                  }
                  return result;
                };
              }
              const value = Reflect.get(inner, key, inner);
              return typeof value === "function" ? value.bind(inner) : value;
            },
          });
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const snapshotPort = await freePort();
  const snapshotServer = createApp(snapshotPool).listen(
    snapshotPort,
    "127.0.0.1",
  );
  try {
    const snapshotResponse = await fetch(
      `http://127.0.0.1:${snapshotPort}/api/tasks?localDay=2026-03-08&pageSize=50&page=2`,
      {
        headers: { cookie: pageAccount.cookie },
      },
    );
    assert.equal(snapshotResponse.status, 200);
    const snapshot = await snapshotResponse.json();
    assert.equal(insertedDuringSnapshot, true);
    assert.equal(snapshot.total, 53);
    assert.equal(snapshot.counts["To Do"], 53);
    assert.equal(snapshot.tasks.length, 3);
  } finally {
    await new Promise((resolve) => snapshotServer.close(resolve));
  }
  assert.equal((await pageDiscovery("")).body.total, 54);
  const beforeReadFault = (await matrixDiscovery("&view=Today")).body.total;
  await root.query(
    "RENAME TABLE daily_task_api.tasks TO daily_task_api.tasks_fault",
  );
  try {
    assert.deepEqual(await matrixDiscovery("&view=Today"), {
      status: 503,
      body: { error: "service_unavailable" },
      cookie: null,
    });
  } finally {
    await root.query(
      "RENAME TABLE daily_task_api.tasks_fault TO daily_task_api.tasks",
    );
  }
  assert.equal(
    (await matrixDiscovery("&view=Today")).body.total,
    beforeReadFault,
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
  const initialProfile = await api("/api/profile", { cookie: alice.cookie });
  assert.equal(initialProfile.body.theme, "light");
  assert.equal(initialProfile.body.id, alice.id);
  assert.equal((await api("/api/profile")).status, 401);
  assert.equal(
    (await api("/api/profile", { cookie: bob.cookie })).body.name,
    "Bob",
  );
  const changedProfile = await api("/api/profile", {
    method: "PATCH",
    cookie: alice.cookie,
    body: {
      name: "  New Alice  ",
      jobTitle: "  Engineer  ",
      accountId: bob.id,
    },
  });
  assert.equal(changedProfile.status, 200);
  assert.equal(changedProfile.body.name, "New Alice");
  assert.equal(changedProfile.body.jobTitle, "Engineer");
  assert.equal(changedProfile.body.email, initialProfile.body.email);
  assert.equal(changedProfile.body.id, alice.id);
  const changedTheme = await api("/api/profile/theme", {
    method: "PATCH",
    cookie: alice.cookie,
    body: { theme: "dark", accountId: bob.id },
  });
  assert.equal(changedTheme.status, 200);
  assert.equal(changedTheme.body.theme, "dark");
  assert.equal(
    (await api("/api/profile", { cookie: alice.cookie })).body.theme,
    "dark",
  );
  const newLogin = await api("/api/sessions", {
    method: "POST",
    body: { email: "alice@example.test", password: "A long test password 123" },
  });
  assert.equal(newLogin.status, 201);
  assert.equal(
    (await api("/api/profile", { cookie: newLogin.cookie.split(";")[0] })).body
      .theme,
    "dark",
  );
  const [profileRows] = await root.query(
    "SELECT id, name, job_title, theme FROM daily_task_api.accounts WHERE id IN (?, ?) ORDER BY id",
    [alice.id, bob.id],
  );
  assert.deepEqual(
    profileRows.map((row) => [row.name, row.job_title, row.theme]),
    [
      ["New Alice", "Engineer", "dark"],
      ["Bob", "", "light"],
    ],
  );
  await assert.rejects(
    changeProfile(pool, "999999999", { name: "Missing", jobTitle: "Role" }),
    { message: "Account missing" },
  );
  const [afterMissingProfile] = await root.query(
    "SELECT id, name, job_title, theme FROM daily_task_api.accounts WHERE id IN (?, ?) ORDER BY id",
    [alice.id, bob.id],
  );
  assert.deepEqual(afterMissingProfile, profileRows);
  const readFailure = new Error("profile read failed after update");
  const faultedPool = {
    async getConnection() {
      const connection = await pool.getConnection();
      return {
        beginTransaction: () => connection.beginTransaction(),
        async execute(sql, values) {
          if (sql.startsWith("SELECT id, email_normalized AS email"))
            throw readFailure;
          return connection.execute(sql, values);
        },
        commit: () => connection.commit(),
        rollback: () => connection.rollback(),
        destroy: () => connection.destroy(),
        release: () => connection.release(),
      };
    },
  };
  await assert.rejects(
    changeProfile(faultedPool, alice.id, {
      name: "Rolled back",
      jobTitle: "Role",
    }),
    (error) => error === readFailure,
  );
  const [afterReadFailure] = await root.query(
    "SELECT id, name, job_title, theme FROM daily_task_api.accounts WHERE id IN (?, ?) ORDER BY id",
    [alice.id, bob.id],
  );
  assert.deepEqual(afterReadFailure, profileRows);
  for (const [path, body, field] of [
    ["/api/profile", { name: " ", jobTitle: "Engineer" }, "name"],
    ["/api/profile", { name: "Alice", jobTitle: " " }, "jobTitle"],
    ["/api/profile", { name: "x".repeat(161), jobTitle: "Engineer" }, "name"],
    ["/api/profile", { name: "Alice", jobTitle: "x".repeat(161) }, "jobTitle"],
    ["/api/profile/theme", { theme: "system" }, "theme"],
    ["/api/profile/theme", { theme: null }, "theme"],
  ]) {
    const result = await api(path, {
      method: "PATCH",
      cookie: alice.cookie,
      body,
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.field, field);
  }
  for (const path of ["/api/profile", "/api/profile/theme"]) {
    assert.equal(
      (
        await api(path, {
          method: "PATCH",
          body: {},
          cookie: alice.cookie,
          origin: "http://evil.test",
        })
      ).status,
      403,
    );
    assert.equal((await api(path, { method: "PATCH", body: {} })).status, 401);
  }
  assert.equal(
    (
      await fetch(base + "/api/profile", {
        method: "PATCH",
        headers: { origin: base, cookie: alice.cookie },
        body: JSON.stringify({ name: "Alice", jobTitle: "Engineer" }),
      })
    ).status,
    415,
  );
  assert.equal(
    (
      await api("/api/profile/theme", {
        method: "PATCH",
        cookie: alice.cookie,
        raw: "{",
      })
    ).status,
    400,
  );
  await root.query(
    "CREATE TRIGGER daily_task_api.fail_profile_update BEFORE UPDATE ON daily_task_api.accounts FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
  );
  assert.equal(
    (
      await api("/api/profile", {
        method: "PATCH",
        cookie: alice.cookie,
        body: { name: "Failed", jobTitle: "Role" },
      })
    ).status,
    503,
  );
  assert.equal(
    (
      await api("/api/profile/theme", {
        method: "PATCH",
        cookie: alice.cookie,
        body: { theme: "light" },
      })
    ).status,
    503,
  );
  await root.query("DROP TRIGGER daily_task_api.fail_profile_update");
  assert.equal(
    (await api("/api/profile", { cookie: alice.cookie })).body.theme,
    "dark",
  );
  assert.equal(
    (await api("/api/profile", { cookie: alice.cookie })).body.name,
    "New Alice",
  );
  assert.equal(
    (
      await api("/api/tasks", {
        method: "DELETE",
        cookie: alice.cookie,
        origin: "http://evil.test",
      })
    ).status,
    403,
  );
  assert.equal((await api("/api/tasks", { method: "DELETE" })).status, 401);
  const todo = await api("/api/tasks", {
    method: "POST",
    cookie: alice.cookie,
    body: draft,
  });
  const finishedForDelete = await api("/api/tasks", {
    method: "POST",
    cookie: alice.cookie,
    body: { ...draft, title: "Finished", status: "DONE" },
  });
  assert.equal(todo.status, 201);
  assert.equal(finishedForDelete.status, 201);
  const [beforeDelete] = await root.query(
    "SELECT status, COUNT(*) AS count FROM daily_task_api.tasks WHERE account_id = ? GROUP BY status",
    [alice.id],
  );
  assert.deepEqual(beforeDelete.map((row) => [row.status, row.count]).sort(), [
    ["DONE", 1],
    ["TODO", 2],
  ]);
  await root.query(
    "CREATE TRIGGER daily_task_api.fail_delete_all BEFORE DELETE ON daily_task_api.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
  );
  assert.equal(
    (await api("/api/tasks", { method: "DELETE", cookie: alice.cookie }))
      .status,
    503,
  );
  await root.query("DROP TRIGGER daily_task_api.fail_delete_all");
  assert.equal(
    (await api("/api/tasks", { cookie: alice.cookie })).body.tasks.length,
    3,
  );
  assert.equal(
    (
      await api(`/api/tasks?accountId=${bob.id}`, {
        method: "DELETE",
        cookie: alice.cookie,
        body: { accountId: bob.id },
      })
    ).status,
    204,
  );
  assert.equal(
    (await api("/api/tasks", { method: "DELETE", cookie: alice.cookie }))
      .status,
    204,
  );
  assert.equal(
    (await api("/api/tasks", { cookie: alice.cookie })).body.tasks.length,
    0,
  );
  const clearedDiscovery = await api(
    "/api/tasks?localDay=2026-12-30&view=All",
    {
      cookie: alice.cookie,
    },
  );
  assert.equal(clearedDiscovery.status, 200);
  assert.equal(clearedDiscovery.body.total, 0);
  assert.equal(clearedDiscovery.body.tasks.length, 0);
  assert.equal(
    (await api("/api/profile", { cookie: alice.cookie })).body.theme,
    "dark",
  );
  assert.equal(
    (await api("/api/tasks", { cookie: bob.cookie })).body.tasks.length,
    1,
  );
  const [afterDelete] = await root.query(
    "SELECT account_id, COUNT(*) AS count FROM daily_task_api.tasks WHERE account_id IN (?, ?) GROUP BY account_id",
    [alice.id, bob.id],
  );
  assert.deepEqual(
    afterDelete.map((row) => [String(row.account_id), row.count]),
    [[bob.id, 1]],
  );

  const selectedTodo = await api("/api/tasks", {
    method: "POST",
    cookie: alice.cookie,
    body: { ...draft, title: "Selected todo" },
  });
  const selectedDone = await api("/api/tasks", {
    method: "POST",
    cookie: alice.cookie,
    body: { ...draft, title: "Selected done", status: "DONE" },
  });
  const foreignTask = (await api("/api/tasks", { cookie: bob.cookie })).body
    .tasks[0];
  const missingId = "999999999";
  const selected = [
    selectedTodo.body.id,
    selectedDone.body.id,
    foreignTask.id,
    missingId,
  ];
  const selectedAction = (path, ids, options = {}) =>
    api(path, {
      method: "POST",
      cookie: alice.cookie,
      body: { ids, accountId: bob.id },
      ...options,
    });
  const donePath = "/api/tasks/selected/done";
  for (const path of [donePath, "/delete"]) {
    assert.deepEqual(await selectedAction(path, [missingId]), {
      status: 200,
      body: { changedCount: 0, skippedCount: 1 },
      cookie: null,
    });
    for (const ids of [
      [],
      ["0"],
      [selectedTodo.body.id, selectedTodo.body.id],
      ["01", "1"],
      ["18446744073709551616"],
      [1.5],
      [null],
      "1",
      Array.from({ length: 51 }, (_, index) => String(100000 + index)),
    ]) {
      assert.deepEqual(await selectedAction(path, ids), {
        status: 400,
        body: { error: "validation_error", field: "ids" },
        cookie: null,
      });
    }
    assert.equal(
      (await selectedAction(path, selected, { cookie: undefined })).status,
      401,
    );
    assert.equal(
      (
        await selectedAction(path, selected, {
          cookie: "daily_session=invalid",
        })
      ).status,
      401,
    );
    assert.equal(
      (await selectedAction(path, selected, { origin: "http://evil.test" }))
        .status,
      403,
    );
    const noType = await fetch(base + path, {
      method: "POST",
      headers: { origin: base, cookie: alice.cookie },
      body: JSON.stringify({ ids: selected }),
    });
    assert.equal(noType.status, 415);
  }
  await root.query(
    "UPDATE daily_task_api.tasks SET updated_at = '2020-01-01 00:00:00.000' WHERE id = ?",
    [selectedTodo.body.id],
  );
  const fifty = [
    selectedTodo.body.id,
    ...Array.from({ length: 49 }, (_, index) => String(100000 + index)),
  ];
  assert.deepEqual((await selectedAction(donePath, fifty)).body, {
    changedCount: 1,
    skippedCount: 49,
  });
  const [transition] = await root.query(
    "SELECT status, completed_at, modified_by_account_id, updated_at FROM daily_task_api.tasks WHERE id = ?",
    [selectedTodo.body.id],
  );
  assert.equal(transition[0].status, "DONE");
  assert.ok(transition[0].completed_at);
  assert.equal(String(transition[0].modified_by_account_id), alice.id);
  assert.ok(transition[0].updated_at > new Date("2020-01-01T00:00:00Z"));
  assert.deepEqual((await selectedAction(donePath, selected)).body, {
    changedCount: 0,
    skippedCount: 4,
  });
  assert.deepEqual((await selectedAction(donePath, selected)).body, {
    changedCount: 0,
    skippedCount: 4,
  });
  const [unchangedTransition] = await root.query(
    "SELECT completed_at, updated_at FROM daily_task_api.tasks WHERE id = ?",
    [selectedTodo.body.id],
  );
  assert.deepEqual(
    unchangedTransition,
    transition.map(({ completed_at, updated_at }) => ({
      completed_at,
      updated_at,
    })),
  );
  const faultTodo = await api("/api/tasks", {
    method: "POST",
    cookie: alice.cookie,
    body: { ...draft, title: "Fault todo" },
  });
  await root.query(
    "CREATE TRIGGER daily_task_api.fail_selected_update BEFORE UPDATE ON daily_task_api.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
  );
  assert.deepEqual(await selectedAction(donePath, [faultTodo.body.id]), {
    status: 503,
    body: { error: "service_unavailable" },
    cookie: null,
  });
  await root.query("DROP TRIGGER daily_task_api.fail_selected_update");
  assert.equal((await storedStatus(faultTodo.body.id)).status, "TODO");
  await root.query(
    "CREATE TRIGGER daily_task_api.fail_selected_delete BEFORE DELETE ON daily_task_api.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
  );
  assert.deepEqual(await selectedAction("/delete", [faultTodo.body.id]), {
    status: 503,
    body: { error: "service_unavailable" },
    cookie: null,
  });
  await root.query("DROP TRIGGER daily_task_api.fail_selected_delete");
  const fiftyDelete = await api("/api/tasks", {
    method: "POST",
    cookie: alice.cookie,
    body: { ...draft, title: "Fifty delete" },
  });
  assert.deepEqual(
    (await selectedAction("/delete", [fiftyDelete.body.id, ...fifty.slice(1)]))
      .body,
    { changedCount: 1, skippedCount: 49 },
  );
  assert.deepEqual(
    (await selectedAction("/delete", [...selected, faultTodo.body.id])).body,
    {
      changedCount: 3,
      skippedCount: 2,
    },
  );
  assert.deepEqual(
    (await selectedAction("/delete", [...selected, faultTodo.body.id])).body,
    {
      changedCount: 0,
      skippedCount: 5,
    },
  );
  assert.equal(
    (await api(`/api/tasks/${foreignTask.id}`, { cookie: bob.cookie })).status,
    200,
  );
  console.log(
    "Settings API: profile/theme persistence, validation, session isolation, Delete All TODO/DONE/empty, CSRF and DB faults passed",
  );
  console.log(
    "Discovery API: two-device views/counts, two-account isolation, literal search, date/DST bounds, invalid criteria, 53-row paging, sort/null/tie, concurrent snapshot, empty/first-use and read fault passed",
  );
  console.log(
    "Task API: empty, CRUD/Delta, PUT/PATCH transition matrix, two-account isolation, invalid matrix, 404, CSRF, faulted writes passed",
  );
  console.log(
    "Selected mutations: 1/50/51 bounds, two-account ownership, TODO/DONE, repeat, invalid/auth/origin/media failures and DB faults passed",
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
