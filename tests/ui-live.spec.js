/* global localStorage, window */
import { test, expect } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import net from "node:net";
import mysql from "mysql2/promise";

const mysqld =
  process.env.DAILY_MYSQLD_PATH ||
  "C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqld.exe";
const evidence = process.env.DAILY_UI_EVIDENCE_DIR;
let dataDir;
let daemon;
let server;
let root;
let base;

async function freePort() {
  const socket = net.createServer();
  await new Promise((done) => socket.listen(0, "127.0.0.1", done));
  const value = socket.address().port;
  await new Promise((done) => socket.close(done));
  return value;
}

async function stop(child) {
  if (!child) return;
  if (process.platform === "win32")
    spawnSync("taskkill.exe", ["/PID", String(child.pid), "/F", "/T"], {
      stdio: "ignore",
    });
  else child.kill();
  await new Promise((done) => setTimeout(done, 500));
}

async function capture(page, name) {
  if (evidence)
    await page.screenshot({
      path: resolve(evidence, `${name}.png`),
      fullPage: true,
    });
}

async function register(page, name, email, jobTitle) {
  await page.goto(base);
  await page.locator("#goRegister").click();
  await page.locator("#regName").fill(name);
  await page.locator("#regEmail").fill(email);
  await page.locator("#regJob").fill(jobTitle);
  await page.locator("#regPassword").fill("A long test password 123");
  await page.locator("#regConfirm").fill("A long test password 123");
  await page.locator("#registerForm button.primary").click();
  await expect(page.locator("#loginForm")).toBeVisible();
}

async function login(page, email) {
  await page.locator("#loginEmail").fill(email);
  await page.locator("#loginPassword").fill("A long test password 123");
  await page.locator("#loginForm button.primary").click();
  await expect(page.locator("#workspace")).toBeVisible();
}

test.beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "daily-m1-04-mysql-"));
  const init = spawnSync(
    mysqld,
    ["--no-defaults", "--initialize-insecure", `--datadir=${dataDir}`],
    { encoding: "utf8" },
  );
  if (init.status !== 0) throw new Error(init.stderr);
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
      await new Promise((done) => setTimeout(done, 200));
    }
  }
  if (!root) throw new Error("Disposable MySQL did not start");
  const password = randomBytes(24).toString("hex");
  await root.query("CREATE DATABASE daily_test");
  await root.query("CREATE USER 'daily_test'@'127.0.0.1' IDENTIFIED BY ?", [
    password,
  ]);
  await root.query(
    "GRANT ALL PRIVILEGES ON daily_test.* TO 'daily_test'@'127.0.0.1'",
  );
  const env = {
    ...process.env,
    DAILY_DB_HOST: "127.0.0.1",
    DAILY_DB_PORT: String(dbPort),
    DAILY_DB_NAME: "daily_test",
    DAILY_DB_USER: "daily_test",
    DAILY_DB_PASSWORD: password,
    DAILY_DB_SSL_CA_PATH: join(dataDir, "ca.pem"),
    DAILY_PORT: String(await freePort()),
  };
  const migration = spawnSync(process.execPath, ["src/migrate.js"], {
    env,
    encoding: "utf8",
  });
  if (migration.status !== 0) throw new Error(migration.stderr);
  server = spawn(process.execPath, ["src/server.js"], { env, stdio: "ignore" });
  base = `http://127.0.0.1:${env.DAILY_PORT}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) break;
    } catch {
      // Wait for server startup.
    }
    await new Promise((done) => setTimeout(done, 100));
    if (attempt === 99) throw new Error("Daily server did not start");
  }
  if (evidence) await mkdir(evidence, { recursive: true });
});

test.afterAll(async () => {
  await stop(server);
  if (root) await root.end();
  await stop(daemon);
  if (dataDir)
    await rm(dataDir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 300,
    });
});

test("registration, login, reload, two accounts and sign-out use MySQL", async ({
  browser,
}) => {
  const alice = await browser.newContext();
  const bob = await browser.newContext();
  const a = await alice.newPage();
  const b = await bob.newPage();
  try {
    await a.goto(base);
    await expect(a.locator("#welcome")).toBeVisible();
    await expect(a.locator("#workspace")).toBeHidden();
    await register(a, "Alice", "alice@example.test", "Designer");
    const [stored] = await root.query(
      "SELECT name, email_normalized FROM daily_test.accounts",
    );
    expect(stored).toMatchObject([
      { name: "Alice", email_normalized: "alice@example.test" },
    ]);
    await a.locator("#loginEmail").fill("alice@example.test");
    await a.locator("#loginPassword").fill("wrong");
    await a.locator("#loginForm button.primary").click();
    await expect(a.locator("#authError")).toHaveText(
      "Email atau password tidak cocok.",
    );
    await expect(a.locator("#workspace")).toBeHidden();
    await login(a, "alice@example.test");
    await a.reload();
    await expect(a.locator("#profile")).toContainText("Alice");
    await register(b, "Bob", "bob@example.test", "Engineer");
    await login(b, "bob@example.test");
    await expect(b.locator("#profile")).toContainText("Bob");
    await expect(b.locator("#profile")).not.toContainText("Alice");
    await expect(a.locator("#profile")).not.toContainText("Bob");
    await a.locator("#logout").click();
    await expect(a.locator("#welcome")).toBeVisible();
    await a.goBack();
    await a.goto(base);
    await a.reload();
    await expect(a.locator("#workspace")).toBeHidden();
    await expect(b.locator("#profile")).toContainText("Bob");
    expect(await a.evaluate(() => localStorage.length)).toBe(0);
    const fresh = await browser.newPage();
    await fresh.goto(base);
    await expect(fresh.locator("#welcome")).toBeVisible();
    await expect(fresh.locator("#workspace")).toBeHidden();
    await fresh.close();
    const [accounts] = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.accounts",
    );
    expect(accounts[0].count).toBe(2);
  } finally {
    await alice.close();
    await bob.close();
  }
});

for (const viewport of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`${viewport.name} live auth and empty shell`, async ({ browser }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    try {
      await page.goto(base);
      await capture(page, `live-${viewport.name}-welcome`);
      await page.locator("#goLogin").click();
      await capture(page, `live-${viewport.name}-login`);
      await page.locator("#loginRegister").click();
      await capture(page, `live-${viewport.name}-register`);
      await page.locator("#regName").fill("Aditya");
      await page.locator("#regEmail").fill(`${viewport.name}@example.test`);
      await page.locator("#regJob").fill("Personal workspace");
      await page.locator("#regPassword").fill("A long test password 123");
      await page.locator("#regConfirm").fill("A different password 123");
      await page.locator("#registerForm button.primary").click();
      await expect(page.locator("#authError")).toHaveText(
        "Konfirmasi password tidak cocok.",
      );
      await capture(page, `live-${viewport.name}-error`);
      await page.locator("#regConfirm").fill("A long test password 123");
      await page.locator("#registerForm button.primary").click();
      await expect(page.locator("#loginForm")).toBeVisible();
      await login(page, `${viewport.name}@example.test`);
      await expect(page.locator("#heading")).toHaveText("My Tasks");
      await expect(page.locator("#tasks")).toHaveText(
        "No tasks match the current filters.",
      );
      await expect(page.getByText("Settings")).toHaveCount(0);
      await expect(page.locator("#new")).toBeVisible();
      await expect(page.locator("#date")).toHaveText(
        await page.evaluate(() =>
          new Date().toLocaleDateString(undefined, {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          }),
        ),
      );
      await capture(page, `live-${viewport.name}-workspace`);
      if (viewport.name === "mobile") {
        await page.locator("#mobileMenu").click();
        await expect(page.locator("#mobileClose")).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(page.locator("#logout")).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(page.locator("#mobileClose")).toBeFocused();
        await expect(page.locator("#sidebar")).toHaveCSS("transform", "none");
        await capture(page, "live-mobile-drawer");
        await page.keyboard.press("Escape");
        await expect(page.locator("#mobileMenu")).toBeFocused();
      }
    } finally {
      await context.close();
    }
  });
}

test("shared transport keeps account and task failure policy in Chromium", async ({
  browser,
}) => {
  const page = await browser.newPage();
  try {
    await register(
      page,
      "Transport Owner",
      "transport@example.test",
      "Designer",
    );
    await page.route("**/api/sessions", (route) =>
      route.fulfill({ status: 503, json: { error: "service_unavailable" } }),
    );
    await page.locator("#loginEmail").fill("transport@example.test");
    await page.locator("#loginPassword").fill("A long test password 123");
    await page.locator("#loginForm button.primary").click();
    await expect(page.locator("#authError")).toHaveText(
      "Layanan sedang tidak tersedia. Coba lagi nanti.",
    );
    await capture(page, "transport-account-http-error");
    await page.unroute("**/api/sessions");
    await page.route("**/api/sessions", (route) => route.abort());
    await page.locator("#loginForm button.primary").click();
    await expect(page.locator("#workspace")).toBeHidden();
    await expect(page.locator("#authError")).toHaveText(
      "Layanan sedang tidak tersedia. Coba lagi nanti.",
    );
    await page.unroute("**/api/sessions");
    await page.route("**/api/tasks", (route) =>
      route.fulfill({ status: 200, body: "not json" }),
    );
    await login(page, "transport@example.test");
    await expect(page.locator("#taskError")).toHaveText(
      "Layanan tugas sedang tidak tersedia. Coba lagi nanti.",
    );
    await expect(page.locator(".tasktitle")).toHaveCount(0);
    await capture(page, "transport-task-invalid-body");
    await page.unroute("**/api/tasks");
    await page.reload();
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Transport task");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.route("**/api/tasks", (route) => route.abort());
    await page.locator(".task-editor-dialog button[type=submit]").click();
    await expect(page.locator("#task-editor-error")).toContainText(
      "Layanan tugas sedang tidak tersedia",
    );
    await expect(page.locator("#task-editor-title")).toHaveValue(
      "Transport task",
    );
    await capture(page, "transport-task-network-error");
    await page.unroute("**/api/tasks");
    await page.locator(".task-editor-dialog button[type=submit]").click();
    await expect(page.locator(".tasktitle")).toHaveText("Transport task");
    await page.getByRole("button", { name: "Delete Transport task" }).click();
    const deleted = page.waitForResponse(
      (response) =>
        /\/api\/tasks\/\d+$/.test(response.url()) &&
        response.request().method() === "DELETE",
    );
    await page.locator("#confirmDelete").click();
    expect((await deleted).status()).toBe(204);
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await page.route("**/api/profile", (route) =>
      route.fulfill({ status: 200, body: "" }),
    );
    await page.reload();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#authError")).toHaveText(
      "Layanan sedang tidak tersedia. Coba lagi nanti.",
    );
    await capture(page, "transport-profile-invalid-body");
  } finally {
    await page.close();
  }
});

test("task list, editor, persistence and account isolation in Chromium", async ({
  browser,
}) => {
  for (const viewport of [
    { name: "desktop", width: 1280, height: 900 },
    { name: "mobile", width: 390, height: 844 },
  ]) {
    const owner = await browser.newContext({ viewport });
    const other = await browser.newContext({ viewport });
    const page = await owner.newPage();
    const second = await other.newPage();
    const email = `task-${viewport.name}@example.test`;
    try {
      await register(page, "Task Owner", email, "Designer");
      await login(page, email);
      await expect(page.locator("#tasks")).toHaveText(
        "No tasks match the current filters.",
      );
      await capture(page, `task-${viewport.name}-empty`);
      await page.locator("#new").click();
      await expect(page.locator("#task-editor-dialog")).toHaveCount(0);
      await expect(page.locator(".task-editor-dialog")).toBeVisible();
      await page.locator("#task-editor-title").fill(`Plan ${viewport.name}`);
      await page.locator("#task-editor-priority").selectOption("HIGH");
      await page.locator("#task-editor-start").fill("2026-12-29");
      await page.locator("#task-editor-due").fill("2027-01-02");
      await page
        .locator("#task-editor-content .ql-editor")
        .fill("Review notes");
      await page
        .getByRole("button", { name: "Checklist", exact: true })
        .click();
      await page.getByRole("button", { name: "Divider" }).click();
      await page.locator(".task-editor-dialog button[type=submit]").click();
      await expect(page.locator(".task-editor-dialog")).toBeHidden();
      await expect(page.locator(".tasktitle")).toHaveText(
        `Plan ${viewport.name}`,
      );
      await expect(page.locator(".tag.HIGH")).toBeVisible();
      await expect(page.locator(".preview-wrap .ql-editor")).toContainText(
        "Review notes",
      );
      await expect(page.locator(".detail small")).toContainText(
        "0/2 checklist items",
      );
      await page.getByRole("button", { name: "Show full details" }).click();
      await expect(page.locator(".preview-wrap")).not.toHaveClass(/clipped/);
      await page.locator(".preview-wrap .ql-ui").first().click();
      await expect(page.locator(".detail small")).toContainText(
        "1/2 checklist items",
      );
      await page.getByRole("button", { name: "Show less" }).click();
      if (viewport.name === "mobile") {
        const scroll = page.locator(".table-scroll");
        expect(
          await scroll.evaluate(
            (element) => element.scrollWidth > element.clientWidth,
          ),
        ).toBe(true);
      }
      await capture(page, `task-${viewport.name}-filled`);
      const [rows] = await root.query(
        "SELECT t.id, t.status, t.content, a.email_normalized FROM daily_test.tasks t JOIN daily_test.accounts a ON a.id = t.account_id WHERE a.email_normalized = ?",
        [email],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("TODO");
      expect(
        rows[0].content.data.ops.map((op) => op.insert).join(""),
      ).toContain("Review notes");
      expect(
        rows[0].content.data.ops.some(
          (op) => op.attributes?.list === "checked",
        ),
      ).toBe(true);
      await page.reload();
      await expect(page.locator(".tasktitle")).toHaveText(
        `Plan ${viewport.name}`,
      );
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator("#logout").click();
      await expect(page.locator("#welcome")).toBeVisible();
      await page.locator("#goLogin").click();
      await login(page, email);
      await expect(page.locator(".tasktitle")).toHaveText(
        `Plan ${viewport.name}`,
      );
      await page.locator(".table-actions button", { hasText: "Edit" }).click();
      await expect(page.locator("#task-editor-title")).toHaveValue(
        `Plan ${viewport.name}`,
      );
      await page.locator("#task-editor-title").fill(`Revised ${viewport.name}`);
      await page.locator(".task-editor-dialog button[type=submit]").click();
      await expect(page.locator(".tasktitle")).toHaveText(
        `Revised ${viewport.name}`,
      );
      await page.locator(".task-row-name input[type=checkbox]").click();
      await expect(page.locator(".done-title")).toBeVisible();
      await capture(page, `task-${viewport.name}-done`);
      await page.reload();
      await expect(
        page.locator(".task-row-name input[type=checkbox]"),
      ).toBeChecked();
      await page.locator(".task-row-name input[type=checkbox]").click();
      await expect(page.locator(".done-title")).toHaveCount(0);
      await capture(page, `task-${viewport.name}-reopened`);
      const [reopenedRows] = await root.query(
        "SELECT status, completed_at FROM daily_test.tasks WHERE id = ?",
        [rows[0].id],
      );
      expect(reopenedRows[0].status).toBe("TODO");
      expect(reopenedRows[0].completed_at).toBeNull();
      await register(
        second,
        "Other Owner",
        `other-${viewport.name}@example.test`,
        "Engineer",
      );
      await login(second, `other-${viewport.name}@example.test`);
      await expect(second.locator("#tasks")).toHaveText(
        "No tasks match the current filters.",
      );
      await page
        .getByRole("button", { name: `Delete Revised ${viewport.name}` })
        .click();
      await expect(page.locator(".task-delete-dialog")).toBeVisible();
      await page.locator(".task-delete-dialog button[value=cancel]").click();
      await expect(page.locator(".tasktitle")).toBeVisible();
      await expect(
        page.getByRole("button", { name: `Delete Revised ${viewport.name}` }),
      ).toBeFocused();
      await page
        .getByRole("button", { name: `Delete Revised ${viewport.name}` })
        .click();
      await page.locator("#confirmDelete").click();
      await expect(page.locator("#tasks")).toHaveText(
        "No tasks match the current filters.",
      );
      await expect(page.locator("#new")).toBeFocused();
      const [after] = await root.query(
        "SELECT id FROM daily_test.tasks WHERE id = ?",
        [rows[0].id],
      );
      expect(after).toHaveLength(0);
      if (viewport.name === "mobile") {
        await page.locator("#mobileMenu").click();
        await expect(page.locator("#sidebar")).toHaveCSS("transform", "none");
        await capture(page, "task-mobile-drawer");
      }
    } finally {
      await owner.close();
      await other.close();
    }
  }
});

test("task failures preserve draft and server-backed list", async ({
  browser,
}) => {
  const page = await browser.newPage();
  try {
    await register(page, "Fault Owner", "fault-owner@example.test", "Designer");
    await login(page, "fault-owner@example.test");
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Keep draft");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await root.query(
      "CREATE TRIGGER daily_test.fail_task_insert BEFORE INSERT ON daily_test.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    await page.locator(".task-editor-dialog button[type=submit]").click();
    await expect(page.locator(".task-editor-dialog")).toBeVisible();
    await expect(page.locator("#task-editor-title")).toHaveValue("Keep draft");
    await expect(page.locator("#task-editor-error")).toContainText(
      "Layanan tugas sedang tidak tersedia",
    );
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    const [failed] = await root.query(
      "SELECT id FROM daily_test.tasks WHERE title = 'Keep draft'",
    );
    expect(failed).toHaveLength(0);
    await root.query("DROP TRIGGER daily_test.fail_task_insert");
    await page.locator(".task-editor-dialog button[type=submit]").click();
    await expect(page.locator(".tasktitle")).toHaveText("Keep draft");
    await root.query(
      "CREATE TRIGGER daily_test.fail_task_update BEFORE UPDATE ON daily_test.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    await page.locator(".task-row-name input[type=checkbox]").click();
    await expect(
      page.locator(".task-row-name input[type=checkbox]"),
    ).not.toBeChecked();
    await expect(page.locator("#taskError")).toContainText(
      "Layanan tugas sedang tidak tersedia",
    );
    await root.query("DROP TRIGGER daily_test.fail_task_update");
    const [unchanged] = await root.query(
      "SELECT status FROM daily_test.tasks WHERE title = 'Keep draft'",
    );
    expect(unchanged[0].status).toBe("TODO");
    await root.query(
      "CREATE TRIGGER daily_test.fail_task_delete BEFORE DELETE ON daily_test.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    await page.getByRole("button", { name: "Delete Keep draft" }).click();
    const failedDelete = page.waitForResponse(
      (response) =>
        /\/api\/tasks\/\d+$/.test(response.url()) &&
        response.request().method() === "DELETE",
    );
    await page.locator("#confirmDelete").click();
    expect((await failedDelete).status()).toBe(503);
    await expect(page.locator("#taskError")).toContainText(
      "Layanan tugas sedang tidak tersedia",
    );
    await expect(page.locator(".tasktitle")).toHaveText("Keep draft");
    await root.query("DROP TRIGGER daily_test.fail_task_delete");
    await root.query("DELETE FROM daily_test.tasks WHERE title = 'Keep draft'");
    await page
      .locator(".table-actions button", { hasText: "Edit" })
      .dispatchEvent("click");
    await expect(page.locator("#taskError")).toContainText(
      "no longer available",
    );
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
  } finally {
    await page.close();
  }
});

test("hostile task text remains text and session expiry hides task data", async ({
  browser,
}) => {
  const page = await browser.newPage();
  const hostile = '<img src=x onerror="window.__injected=1">';
  try {
    await register(page, "Safe Owner", "safe-owner@example.test", "Designer");
    await login(page, "safe-owner@example.test");
    await page.evaluate(() => {
      window.__injected = 0;
    });
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill(hostile);
    await page.locator("#task-editor-priority").selectOption("MEDIUM");
    await page.locator("#task-editor-content .ql-editor").fill(hostile);
    await page.locator(".task-editor-dialog button[type=submit]").click();
    await expect(page.locator(".tasktitle")).toHaveText(hostile);
    await expect(page.locator(".preview-wrap")).toContainText(hostile);
    await expect(page.locator("#tasks img")).toHaveCount(0);
    expect(await page.evaluate(() => window.__injected)).toBe(0);
    const [stored] = await root.query(
      "SELECT content FROM daily_test.tasks WHERE title = ?",
      [hostile],
    );
    expect(stored).toHaveLength(1);
    expect(stored[0].content.data.ops[0].insert).toContain(hostile);
    await root.query(
      "UPDATE daily_test.sessions SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE account_id = (SELECT id FROM daily_test.accounts WHERE email_normalized = 'safe-owner@example.test')",
    );
    await page.locator(".task-row-name input[type=checkbox]").click();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#workspace")).toBeHidden();
    const [after] = await root.query(
      "SELECT status FROM daily_test.tasks WHERE title = ?",
      [hostile],
    );
    expect(after[0].status).toBe("TODO");
  } finally {
    await page.close();
  }
});

test("duplicate, invalid and expired sessions, and database outage stay signed out", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto(base);
    await page.locator("#goRegister").click();
    await page.locator("#regName").fill("Duplicate");
    await page.locator("#regEmail").fill("alice@example.test");
    await page.locator("#regJob").fill("Designer");
    await page.locator("#regPassword").fill("A long test password 123");
    await page.locator("#regConfirm").fill("A long test password 123");
    await page.locator("#registerForm button.primary").click();
    await expect(page.locator("#authError")).toHaveText(
      "Email sudah terdaftar. Silakan masuk.",
    );
    await expect(page.locator("#workspace")).toBeHidden();
    await context.addCookies([
      {
        name: "daily_session",
        value: "x".repeat(43),
        url: base,
      },
    ]);
    await page.reload();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#profile")).toBeEmpty();
    await page.locator("#goLogin").click();
    await login(page, "bob@example.test");
    await root.query(
      "UPDATE daily_test.sessions SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE account_id = (SELECT id FROM daily_test.accounts WHERE email_normalized = 'bob@example.test')",
    );
    await page.reload();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#workspace")).toBeHidden();
    await stop(daemon);
    daemon = null;
    await page.locator("#goRegister").click();
    await page.locator("#regName").fill("Unavailable");
    await page.locator("#regEmail").fill("unavailable@example.test");
    await page.locator("#regJob").fill("Designer");
    await page.locator("#regPassword").fill("A long test password 123");
    await page.locator("#regConfirm").fill("A long test password 123");
    await page.locator("#registerForm button.primary").click();
    await expect(page.locator("#authError")).toHaveText(
      "Layanan sedang tidak tersedia. Coba lagi nanti.",
    );
    await expect(page.locator("#workspace")).toBeHidden();
  } finally {
    await context.close();
  }
});
