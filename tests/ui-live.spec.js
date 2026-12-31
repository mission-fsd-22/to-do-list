/* global localStorage, window, document, getComputedStyle */
import { test, expect } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import net from "node:net";
import mysql from "mysql2/promise";

const mysqld =
  process.env.DAILY_MYSQLD_PATH ||
  "C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqld.exe";
const evidence = process.env.DAILY_UI_EVIDENCE_DIR;
const source = resolve("requirements/UI/daily-workspace-quill-v12.html");
let dataDir;
let daemon;
let server;
let root;
let base;
let dbPort;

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

async function removeDiscoveryFixtures(emails) {
  if (!root) return;
  const [accounts] = await root.query(
    "SELECT id FROM daily_test.accounts WHERE email_normalized IN (?)",
    [emails],
  );
  const ids = accounts.map((account) => account.id);
  if (!ids.length) return;
  await root.query("DELETE FROM daily_test.tasks WHERE account_id IN (?)", [
    ids,
  ]);
  await root.query("DELETE FROM daily_test.sessions WHERE account_id IN (?)", [
    ids,
  ]);
  await root.query("DELETE FROM daily_test.accounts WHERE id IN (?)", [ids]);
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
  dbPort = await freePort();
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

test("M5-03C selected actions and detail deletion use one confirmed account-scoped request", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  const email = `action-${randomBytes(5).toString("hex")}@example.test`;
  const otherEmail = `other-${randomBytes(5).toString("hex")}@example.test`;
  const content = JSON.stringify({
    format: "quill-delta",
    version: 1,
    data: { ops: [{ insert: "Action details\n" }] },
  });
  try {
    await register(page, "Action Owner", email, "Planner");
    await login(page, email);
    await register(otherPage, "Other Owner", otherEmail, "Planner");
    await login(otherPage, otherEmail);
    const [accounts] = await root.query(
      "SELECT id, email_normalized FROM daily_test.accounts WHERE email_normalized IN (?, ?)",
      [email, otherEmail],
    );
    const owner = accounts.find(
      (account) => account.email_normalized === email,
    ).id;
    const other = accounts.find(
      (account) => account.email_normalized === otherEmail,
    ).id;
    await root.query(
      "INSERT INTO daily_test.tasks (account_id, modified_by_account_id, title, priority, status, content) VALUES ?",
      [
        [
          [owner, owner, "Action todo", "HIGH", "TODO", content],
          [owner, owner, "Action done", "LOW", "DONE", content],
          [owner, owner, "Action stale", "MEDIUM", "TODO", content],
        ],
      ],
    );
    await page.reload();
    await expect(page.locator(".task-card")).toHaveCount(3);
    await expect(page.locator("#selectedActions")).toBeHidden();
    await page.getByLabel("Select Action todo").check();
    await page.getByLabel("Select Action done").check();
    await expect(page.locator("#selectedCount")).toHaveText("2 selected");
    await expect(page.locator("#selectedDone")).toBeEnabled();
    await page.locator("#selectedDone").click();
    await expect(page.locator("#taskError")).toHaveText(
      "1 task marked Done. 1 skipped.",
    );
    await expect(page.locator("#selectedActions")).toBeHidden();
    const [statuses] = await root.query(
      "SELECT title, status FROM daily_test.tasks WHERE account_id = ? ORDER BY title",
      [owner],
    );
    expect(statuses.find((task) => task.title === "Action todo").status).toBe(
      "DONE",
    );
    await page.getByLabel("Select Action done").check();
    await expect(page.locator("#selectedDone")).toBeDisabled();
    await page.getByLabel("Select Action done").uncheck();
    await expect(page.locator("#selectedActions")).toBeHidden();
    await page.getByLabel("Select Action stale").check();
    let deleteRequests = 0;
    const payloads = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/delete")) {
        deleteRequests++;
        payloads.push(request.postDataJSON());
      }
    });
    await page.locator("#selectedDelete").click();
    const dialog = page.getByRole("dialog", { name: "Delete tasks" });
    await expect(dialog).toContainText("Yakin untuk menghapus 1 Tasks?");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator("#selectedDelete")).toBeFocused();
    expect(deleteRequests).toBe(0);
    await page.locator("#selectedDelete").click();
    await page.mouse.click(2, 2);
    await expect(dialog).toBeHidden();
    expect(deleteRequests).toBe(0);
    const [staleRows] = await root.query(
      "SELECT id FROM daily_test.tasks WHERE account_id = ? AND title = 'Action stale'",
      [owner],
    );
    const staleId = String(staleRows[0].id);
    await root.query(
      "UPDATE daily_test.tasks SET account_id = ? WHERE id = ?",
      [other, staleId],
    );
    await page.locator("#selectedDelete").click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(page.locator("#taskError")).toHaveText(
      "0 tasks deleted. 1 skipped.",
    );
    expect(deleteRequests).toBe(1);
    expect(payloads).toEqual([{ ids: [staleId] }]);
    const [foreignRows] = await root.query(
      "SELECT id FROM daily_test.tasks WHERE account_id = ? AND id = ?",
      [other, staleId],
    );
    expect(foreignRows).toHaveLength(1);
    await expect(page.locator(".task-card")).toHaveCount(2);
    const todoId = await page
      .locator(".task-card", { hasText: "Action todo" })
      .getAttribute("data-task-id");
    await page.goto(`${base}/${todoId}`);
    const detailDelete = page.locator("#task-editor-delete");
    await expect(detailDelete).toBeVisible();
    await detailDelete.click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(detailDelete).toBeFocused();
    expect(deleteRequests).toBe(1);
    let releaseDelete;
    await page.route(
      "**/delete",
      async (route) => {
        await new Promise((resolve) => {
          releaseDelete = resolve;
        });
        await route.fulfill({ status: 503, json: { error: "unavailable" } });
      },
      { times: 1 },
    );
    await detailDelete.click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect.poll(() => Boolean(releaseDelete)).toBe(true);
    await expect(detailDelete).toBeDisabled();
    await expect(dialog).toBeHidden();
    expect(deleteRequests).toBe(2);
    releaseDelete();
    await expect(page.locator("#task-editor-error")).toContainText(
      "Layanan tugas",
    );
    await expect(page).toHaveURL(new RegExp(`/${todoId}$`));
    await detailDelete.click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("#taskError")).toContainText("1 task deleted.");
    expect(deleteRequests).toBe(3);
  } finally {
    await removeDiscoveryFixtures([email, otherEmail]);
    await context.close();
    await otherContext.close();
  }
});

test("M5-03C fifty visible IDs and session loss keep server authority", async ({
  page,
}) => {
  const email = `fifty-${randomBytes(5).toString("hex")}@example.test`;
  try {
    await register(page, "Fifty Owner", email, "Planner");
    await login(page, email);
    const [accounts] = await root.query(
      "SELECT id FROM daily_test.accounts WHERE email_normalized = ?",
      [email],
    );
    const owner = accounts[0].id;
    const content = JSON.stringify({
      format: "quill-delta",
      version: 1,
      data: { ops: [{ insert: "Fixture\n" }] },
    });
    const rows = Array.from({ length: 50 }, (_, index) => [
      owner,
      owner,
      `Fifty ${String(index).padStart(2, "0")}`,
      "MEDIUM",
      index === 0 ? "DONE" : "TODO",
      content,
    ]);
    await root.query(
      "INSERT INTO daily_test.tasks (account_id, modified_by_account_id, title, priority, status, content) VALUES ?",
      [rows],
    );
    await page.reload();
    await page.getByLabel("Tasks per page").selectOption("50");
    await expect(page.locator(".task-card")).toHaveCount(50);
    await page.locator("#selectPage").click();
    await expect(page.locator("#selectedCount")).toHaveText("50 selected");
    const requests = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/tasks/selected/done"))
        requests.push(request.postDataJSON());
    });
    await page.locator("#selectedDone").click();
    await expect(page.locator("#taskError")).toHaveText(
      "49 tasks marked Done. 1 skipped.",
    );
    expect(requests).toHaveLength(1);
    expect(new Set(requests[0].ids).size).toBe(50);
    const [doneRows] = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks WHERE account_id = ? AND status = 'DONE'",
      [owner],
    );
    expect(doneRows[0].count).toBe(50);
    await root.query(
      "UPDATE daily_test.tasks SET status = 'TODO' WHERE account_id = ? AND title = 'Fifty 00'",
      [owner],
    );
    await page.reload();
    await page.getByLabel("Select Fifty 00").check();
    await page.route("**/api/tasks/selected/done", (route) =>
      route.fulfill({ status: 401, json: { error: "Unauthorized" } }),
    );
    await page.locator("#selectedDone").click();
    await expect(page.locator("#welcome")).toBeVisible();
    expect(
      await page.evaluate(async () =>
        (await import("/account-client.js")).getTaskSelection(),
      ),
    ).toMatchObject({ selectedTaskIds: [] });
  } finally {
    await removeDiscoveryFixtures([email]);
  }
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

test("M5-03B live routes create edit detail and dirty history", async ({
  page,
}) => {
  const email = `route-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Route Owner", email, "Planner");
  await login(page, email);
  await expect(page.locator(".task-card")).toHaveCount(0);
  await page.locator("#new").click();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.locator("#task-editor-title")).toBeFocused();
  await expect(page.locator("#task-editor-start")).toHaveValue(
    await page.evaluate(() => {
      const date = new Date();
      return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
      ].join("-");
    }),
  );
  await page.locator("#task-editor-title").fill("Route task");
  await page.locator("#task-editor-priority").selectOption("HIGH");
  await page.locator("#task-editor-content .ql-editor").fill("Rich detail");
  await page.goBack();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Tetap di sini" }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    page.getByRole("button", { name: "Keluar tanpa menyimpan" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Tetap di sini" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Tetap di sini" }).click();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.locator("#task-editor-content .ql-editor")).toContainText(
    "Rich detail",
  );
  await page.goBack();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/new$/);
  await page.locator("#task-editor-title").fill("Route task");
  await page.locator("#task-editor-priority").selectOption("HIGH");
  await page.locator("#task-editor-content .ql-editor").fill("Rich detail");
  await page.locator("#task-editor-save").click();
  await expect(page).toHaveURL(/\/\d+$/);
  await expect(page.locator("#task-editor-detail-title")).toHaveText(
    "Route task",
  );
  await expect(page.locator(".task-detail .ql-editor")).toContainText(
    "Rich detail",
  );
  const id = page.url().split("/").at(-1);
  await page.reload();
  await expect(page.locator("#task-editor-detail-title")).toHaveText(
    "Route task",
  );
  await page.locator("#task-editor-status").click();
  await expect(page.locator("#task-editor-status")).toHaveText("Move to To Do");
  await page.locator("#task-editor-edit").click();
  await expect(page).toHaveURL(new RegExp(`/${id}/edit$`));
  await expect(page.locator("#task-editor-title")).toHaveValue("Route task");
  await page.reload();
  await expect(page.locator("#task-editor-title")).toHaveValue("Route task");
  await page.locator("#task-editor-title").fill("Edited route task");
  await page.locator("#task-editor-cancel").click();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#task-editor-title")).toHaveValue(
    "Edited route task",
  );
  await page.goBack();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.getByRole("button", { name: "Tetap di sini" }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}/edit$`));
  await expect(page.locator("#task-editor-title")).toHaveValue(
    "Edited route task",
  );
  await page.goBack();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}$`));
  await page.goForward();
  await expect(page.locator("#task-editor-title")).toHaveValue("Route task");
  await page.locator("#task-editor-title").fill("Edited route task");
  await page.locator("#task-editor-save").click();
  await expect(page).toHaveURL(new RegExp(`/${id}$`));
  await expect(page.locator("#task-editor-detail-title")).toHaveText(
    "Edited route task",
  );
  await page.locator("#task-editor-back").click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".task-card")).toHaveCount(1);
  await page.locator(".task-card").click();
  await expect(page).toHaveURL(new RegExp(`/${id}$`));
  const [stored] = await root.query(
    "SELECT title, priority, status, content FROM daily_test.tasks WHERE id = ?",
    [id],
  );
  expect(stored[0].title).toBe("Edited route task");
  expect(stored[0].priority).toBe("HIGH");
  expect(stored[0].status).toBe("DONE");
  expect(JSON.stringify(stored[0].content)).toContain("Rich detail");
  await page.goto(`${base}/99999999999999999999`);
  await expect(page.locator(".task-unavailable")).toBeVisible();
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live validation failure isolation and safe detail", async ({
  browser,
}) => {
  const owner = await browser.newPage();
  const outsider = await browser.newPage();
  const emailA = `route-a-${randomBytes(5).toString("hex")}@example.test`;
  const emailB = `route-b-${randomBytes(5).toString("hex")}@example.test`;
  try {
    await register(owner, "Owner", emailA, "Planner");
    await login(owner, emailA);
    await owner.locator("#new").click();
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText("Title");
    await owner
      .locator("#task-editor-title")
      .fill("<img src=x onerror=alert(1)>");
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText("priority");
    await owner.locator("#task-editor-priority").selectOption("LOW");
    await owner.locator("#task-editor-due").fill("2020-01-01");
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText("Due date");
    await owner.locator("#task-editor-due").fill("");
    await owner
      .locator("#task-editor-content .ql-editor")
      .fill("D".repeat(30001));
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText(
      "unsupported content",
    );
    await owner.locator("#task-editor-content .ql-editor").fill("Safe detail");
    await owner.route("**/api/tasks", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 503, json: { error: "service_unavailable" } })
        : route.continue(),
    );
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText(
      "tidak tersedia",
    );
    await expect(owner.locator("#task-editor-title")).toHaveValue(
      "<img src=x onerror=alert(1)>",
    );
    await owner.unroute("**/api/tasks");
    let createCalls = 0;
    await owner.route("**/api/tasks", async (route) => {
      if (route.request().method() === "POST") {
        createCalls++;
        await new Promise((done) => setTimeout(done, 200));
      }
      await route.continue();
    });
    await owner.locator("#task-editor-form").evaluate((form) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(owner).toHaveURL(/\/\d+$/);
    expect(createCalls).toBe(1);
    await owner.unroute("**/api/tasks");
    const id = owner.url().split("/").at(-1);
    await expect(owner.locator("#task-editor-detail-title")).toHaveText(
      "<img src=x onerror=alert(1)>",
    );
    await expect(owner.locator(".task-detail img")).toHaveCount(0);
    await owner.locator("#task-editor-status").click();
    await expect(owner.locator("#task-editor-status")).toHaveText(
      "Move to To Do",
    );
    await owner.locator("#task-editor-status").click();
    await expect(owner.locator("#task-editor-status")).toHaveText("Done");
    await owner.locator("#task-editor-edit").click();
    await owner
      .locator("#task-editor-title")
      .fill("Edit failure retains value");
    await owner.route(`**/api/tasks/${id}`, (route) =>
      route.request().method() === "PUT"
        ? route.fulfill({ status: 503, json: { error: "service_unavailable" } })
        : route.continue(),
    );
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText(
      "tidak tersedia",
    );
    await expect(owner.locator("#task-editor-title")).toHaveValue(
      "Edit failure retains value",
    );
    await owner.unroute(`**/api/tasks/${id}`);
    await owner.locator("#task-editor-cancel").click();
    await owner.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
    const richTask = await owner.evaluate(async () => {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Checklist detail",
          priority: "MEDIUM",
          status: "TODO",
          startDate: null,
          dueDate: null,
          content: {
            format: "quill-delta",
            version: 1,
            data: {
              ops: [
                {
                  insert: "Safe <img src=x>\n",
                  attributes: { list: "unchecked" },
                },
              ],
            },
          },
        }),
      });
      if (!response.ok) throw new Error("rich fixture failed");
      return response.json();
    });
    await owner.goto(`${base}/${richTask.id}`);
    await expect(owner.locator(".task-detail .ql-editor")).toContainText(
      "Safe <img src=x>",
    );
    await expect(owner.locator(".task-detail img")).toHaveCount(0);
    await expect(owner.locator(".task-detail .ql-editor")).toHaveAttribute(
      "contenteditable",
      "false",
    );
    await expect(owner.locator(".task-detail .ql-ui")).toHaveCSS(
      "pointer-events",
      "none",
    );
    expect(
      await owner.evaluate(async (taskId) => {
        const response = await fetch(`/api/tasks/${taskId}`);
        return (await response.json()).content.data.ops;
      }, richTask.id),
    ).toEqual(richTask.content.data.ops);
    await register(outsider, "Other", emailB, "Planner");
    await login(outsider, emailB);
    await outsider.goto(`${base}/${id}`);
    await expect(outsider.locator(".task-unavailable")).toBeVisible();
    await outsider.goto(`${base}/${id}/edit`);
    await expect(outsider.locator(".task-unavailable")).toBeVisible();
    await expect(outsider.locator("#task-editor-title")).toHaveCount(0);
    await outsider.goto(`${base}/not-an-id`);
    await expect(outsider.locator(".task-unavailable")).toBeVisible();
  } finally {
    await owner.close();
    await outsider.close();
    await removeDiscoveryFixtures([emailA, emailB]);
  }
});

test("M5-03B live route visuals and modal at responsive widths", async ({
  page,
}) => {
  async function expectPinnedFooter(height) {
    const footer = await page.locator(".task-route-footer").boundingBox();
    expect(footer).not.toBeNull();
    expect(Math.abs(footer.y + footer.height - height)).toBeLessThanOrEqual(2);
  }
  const email = `route-visual-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Aditya", email, "Personal workspace");
  await login(page, email);
  const sample = await page.evaluate(async () => {
    const response = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Prepare presentation",
        priority: "MEDIUM",
        status: "TODO",
        startDate: "2026-12-28",
        dueDate: "2026-12-29",
        content: {
          format: "quill-delta",
          version: 1,
          data: {
            ops: [
              { insert: "Presentation plan" },
              { insert: "\n", attributes: { header: 2 } },
              {
                insert:
                  "Finish the opening slides, check the figures, and send the deck to the team for review.\n",
              },
              { insert: "Outline the story" },
              { insert: "\n", attributes: { list: "checked" } },
              { insert: "Review the figures" },
              { insert: "\n", attributes: { list: "unchecked" } },
              { insert: "Share the draft" },
              { insert: "\n", attributes: { list: "unchecked" } },
            ],
          },
        },
      }),
    });
    if (!response.ok) throw new Error("visual fixture failed");
    return response.json();
  });
  const id = String(sample.id);
  await page.reload();
  for (const width of [320, 390, 520, 902, 1280, 1920]) {
    const height = width === 520 || width === 902 ? 782 : 900;
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      if (
        (await page.locator("body").getAttribute("class")).includes("dark") !==
        (theme === "dark")
      ) {
        if (width <= 700) await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="Settings"]').click();
        await page.locator("#theme").click();
        await expect(page.locator("body")).toHaveClass(
          theme === "dark" ? /dark/ : /^(?!.*dark)/,
        );
        if (width <= 700) await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="My Tasks"]').click();
      }
      await expect(page.locator("#new")).toBeVisible();
      await page.locator("#new").click();
      await expect(page.locator("#task-editor-save")).toBeEnabled();
      await expect(page.locator("#new")).toBeHidden();
      await expectPinnedFooter(height);
      if (width === 902) {
        const hint = await page
          .locator("#task-editor-content + small")
          .boundingBox();
        const footer = await page.locator(".task-route-footer").boundingBox();
        expect(hint.y + hint.height).toBeLessThanOrEqual(footer.y);
      }
      if (width >= 1280) {
        const workspace = await page.locator("#workspace").boundingBox();
        const route = await page.locator(".task-route").boundingBox();
        expect(Math.abs(route.width - workspace.width)).toBeLessThanOrEqual(2);
        expect(
          Math.abs(workspace.x + workspace.width - width * 0.95),
        ).toBeLessThanOrEqual(2);
      }
      if (width === 520)
        expect(
          await page.evaluate(() => document.documentElement.scrollHeight),
        ).toBeLessThanOrEqual(height + 2);
      await capture(page, `m5-03b-new-${width}-${theme}`);
      await page.locator("#task-editor-title").fill("Visual task");
      await page.locator("#task-editor-cancel").click();
      await expect(page.locator(".task-confirmation")).toBeVisible();
      await capture(page, `m5-03b-dirty-${width}-${theme}`);
      await page
        .getByRole("button", { name: "Keluar tanpa menyimpan" })
        .click();
      await page.goto(`${base}/${id}`);
      await expect(page.locator("#task-editor-detail-title")).toHaveText(
        "Prepare presentation",
      );
      await expect(page.locator("#new")).toBeHidden();
      await expectPinnedFooter(height);
      if (width <= 700) {
        const content = await page
          .locator("#task-editor-content")
          .boundingBox();
        const metadata = await page
          .locator(".task-detail .task-mobile-meta")
          .boundingBox();
        const created = await page
          .locator("#task-editor-mobile-created")
          .boundingBox();
        const modified = await page
          .locator("#task-editor-mobile-modified")
          .boundingBox();
        const author = await page
          .locator("#task-editor-mobile-author")
          .boundingBox();
        expect(metadata.y).toBeGreaterThanOrEqual(content.y + content.height);
        expect(Math.abs(created.y - modified.y)).toBeLessThanOrEqual(2);
        expect(author.y).toBeGreaterThan(created.y);
        if (width >= 390) {
          const footer = await page.locator(".task-route-footer").boundingBox();
          expect(author.y + author.height).toBeLessThanOrEqual(footer.y);
        }
      } else {
        await expect(
          page.locator(".task-detail .task-mobile-meta"),
        ).toBeHidden();
      }
      await capture(page, `m5-03b-view-${width}-${theme}`);
      await page.locator("#task-editor-delete").click();
      await expect(
        page.getByRole("dialog", { name: "Delete tasks" }),
      ).toContainText("Yakin untuk menghapus 1 Tasks?");
      await capture(page, `m5-03c-detail-delete-${width}-${theme}`);
      await page
        .getByRole("button", { name: "Cancel", exact: true })
        .last()
        .click();
      await expect(page.locator("#task-editor-delete")).toBeFocused();
      await page.locator("#task-editor-edit").click();
      await expect(page.locator("#task-editor-title")).toHaveValue(
        "Prepare presentation",
      );
      await expect(page.locator("#task-editor-save")).toBeEnabled();
      await expect(page.locator("#new")).toBeHidden();
      await expectPinnedFooter(height);
      if (width === 902) {
        const hint = await page
          .locator("#task-editor-content + small")
          .boundingBox();
        const footer = await page.locator(".task-route-footer").boundingBox();
        expect(hint.y + hint.height).toBeLessThanOrEqual(footer.y);
      }
      await capture(page, `m5-03b-edit-${width}-${theme}`);
      if (width === 520) {
        await page.evaluate(() =>
          window.scrollTo(0, document.documentElement.scrollHeight),
        );
        await expectPinnedFooter(height);
        const meta = await page.locator(".task-mobile-meta").boundingBox();
        const footer = await page.locator(".task-route-footer").boundingBox();
        expect(meta.y + meta.height).toBeLessThanOrEqual(footer.y + 2);
      }
      await page.locator("#task-editor-cancel").click();
      await page.locator("#task-editor-back").click();
      await page.locator(".task-select").first().check();
      await expect(page.locator("#selectedActions")).toBeVisible();
      await capture(page, `m5-03c-selected-${width}-${theme}`);
      await page.locator("#selectedDelete").click();
      await capture(page, `m5-03c-list-delete-${width}-${theme}`);
      await page.keyboard.press("Escape");
      await expect(page.locator("#selectedDelete")).toBeFocused();
      await page.locator(".task-select").first().uncheck();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    }
  }
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live Quill failure blocks route save and session expiry clears draft", async ({
  page,
}) => {
  const email = `route-assets-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Asset Owner", email, "Planner");
  await login(page, email);
  await page.route("**/vendor/quill/quill.js", (route) => route.abort());
  await page.goto(`${base}/new`);
  await expect(page.locator("#task-editor-error")).toContainText("unavailable");
  await expect(page.locator("#task-editor-save")).toBeDisabled();
  await page.unroute("**/vendor/quill/quill.js");
  await page.reload();
  await expect(page.locator("#task-editor-save")).toBeEnabled();
  await page.locator("#task-editor-title").fill("Protected draft");
  await page.route("**/api/tasks?*", (route) =>
    route.fulfill({ status: 401, json: { error: "session_required" } }),
  );
  await page.locator("#task-editor-cancel").click();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page.locator("#welcome")).toBeVisible();
  await expect(page.locator("#task-editor-title")).toHaveCount(0);
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live list context returns after detail", async ({ page }) => {
  const email = `route-list-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "List Owner", email, "Planner");
  await login(page, email);
  await page.evaluate(async () => {
    for (let index = 0; index < 12; index++) {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `Context ${index}`,
          priority: "LOW",
          status: "TODO",
          startDate: null,
          dueDate: null,
          content: {
            format: "quill-delta",
            version: 1,
            data: { ops: [{ insert: "Note\n" }] },
          },
        }),
      });
      if (!response.ok) throw new Error("fixture task failed");
    }
  });
  await page.reload();
  await page.locator("#sortToggle").click();
  await page.locator("#sort").selectOption("title");
  await page.locator("#sortOrder").selectOption("asc");
  await page.locator("#filterToggle").click();
  await page.locator("#priorityFilter").selectOption("LOW");
  await page.locator("#applyFilters").click();
  const searchResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/tasks" &&
      url.searchParams.get("search") === "Context"
    );
  });
  await page.locator("#search").fill("Context");
  await searchResponse;
  await expect(page.locator(".task-card")).toHaveCount(10);
  await page.locator(".task-card").last().scrollIntoViewIfNeeded();
  const scrollBefore = await page.evaluate(() => window.scrollY);
  expect(scrollBefore).toBeGreaterThan(0);
  await page.locator(".task-card").last().click();
  await expect(page.locator("#task-editor-detail-title")).toContainText(
    "Context",
  );
  await page.locator("#task-editor-back").click();
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.locator(".task-card")).toHaveCount(2);
  const before = await page
    .locator(".task-card")
    .first()
    .getAttribute("data-task-id");
  await page.locator(".task-card").first().click();
  await expect(page).toHaveURL(new RegExp(`/${before}$`));
  await page.locator("#task-editor-back").click();
  await expect(page.locator("#search")).toHaveValue("Context");
  await expect(page.locator("#priorityFilter")).toHaveValue("LOW");
  await expect(page.locator("#sort")).toHaveValue("title");
  await expect(page.locator("#sortOrder")).toHaveValue("asc");
  await expect(page.locator("#pager")).toContainText("11–12 of 12 tasks");
  await expect(page.locator(".task-card")).toHaveCount(2);
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live long title and Delta fit detail and edit", async ({
  page,
}) => {
  const email = `route-long-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Long Owner", email, "Planner");
  await login(page, email);
  const task = await page.evaluate(async () => {
    const response = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "T".repeat(255),
        priority: "HIGH",
        status: "TODO",
        startDate: null,
        dueDate: null,
        content: {
          format: "quill-delta",
          version: 1,
          data: { ops: [{ insert: `${"W".repeat(29999)}\n` }] },
        },
      }),
    });
    if (!response.ok) throw new Error("long fixture failed");
    return response.json();
  });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${base}/${task.id}`);
    await expect(page.locator("#task-editor-detail-title")).toHaveText(
      "T".repeat(255),
    );
    await expect(page.locator(".task-detail .ql-editor")).toContainText(
      "W".repeat(200),
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    if (evidence)
      await page.screenshot({
        path: resolve(evidence, `m5-03b-long-view-${width}.png`),
      });
    await page.locator("#task-editor-edit").click();
    await expect(page.locator("#task-editor-save")).toBeEnabled();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    if (evidence)
      await page.screenshot({
        path: resolve(evidence, `m5-03b-long-edit-${width}.png`),
      });
  }
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live dirty Forward preserves and follows original destination", async ({
  page,
}) => {
  const email = `route-forward-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Forward Owner", email, "Planner");
  await login(page, email);
  await page.locator("#new").click();
  await page.locator("#task-editor-title").fill("Forward task");
  await page.locator("#task-editor-priority").selectOption("LOW");
  await page.locator("#task-editor-save").click();
  await expect(page).toHaveURL(/\/\d+$/);
  const id = page.url().split("/").at(-1);
  await page.locator("#task-editor-edit").click();
  await page.locator('#nav button[data-page="My Tasks"]').click();
  await expect(page).toHaveURL(/\/$/);
  await page.locator("#new").click();
  await expect(page).toHaveURL(/\/new$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${id}/edit$`));
  await page.locator("#task-editor-title").fill("Dirty edit");
  await page.goForward();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.getByRole("button", { name: "Tetap di sini" }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}/edit$`));
  await expect(page.locator("#task-editor-title")).toHaveValue("Dirty edit");
  await page.goForward();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/new$/);
  await page.locator('#nav button[data-page="My Tasks"]').click();
  await page.goBack();
  await expect(page).toHaveURL(/\/new$/);
  await page.locator("#task-editor-title").fill("Dirty again");
  await page.goForward();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.getByRole("button", { name: "Tetap di sini" }).click();
  await expect(page.locator("#task-editor-title")).toHaveValue("Dirty again");
  await page.goForward();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page).toHaveURL(/\/$/);
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live dirty reload requests native warning", async ({ page }) => {
  const email = `route-reload-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Reload Owner", email, "Planner");
  await login(page, email);
  await page.locator("#new").click();
  await page.locator("#task-editor-title").fill("Unsaved reload");
  let beforeUnloadSeen = false;
  page.on("dialog", async (dialog) => {
    if (dialog.type() === "beforeunload") {
      beforeUnloadSeen = true;
      await dialog.dismiss();
    }
  });
  await page.evaluate(() => window.location.reload());
  await expect.poll(() => beforeUnloadSeen).toBe(true);
  await expect(page.locator("#task-editor-title")).toHaveValue(
    "Unsaved reload",
  );
  await page.locator("#task-editor-cancel").click();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await removeDiscoveryFixtures([email]);
});

for (const viewport of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`Settings profile, theme, source comparison and delete all ${viewport.name}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
    });
    const page = await context.newPage();
    const email = `settings-${viewport.name}@example.test`;
    const reference = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
    });
    try {
      await register(page, "Settings Owner", email, "Designer");
      await login(page, email);
      await reference.goto(`file:///${source.replaceAll("\\", "/")}`, {
        waitUntil: "domcontentloaded",
      });
      await reference.evaluate((accountEmail) => {
        window.eval(
          `db.users[0].name='Settings Owner';db.users[0].jobTitle='Designer';db.users[0].email=${JSON.stringify(accountEmail)};enterAccount(db.users[0]);page='Settings';render()`,
        );
      }, email);
      if (viewport.name === "mobile") {
        await page.locator("#mobileMenu").click();
        await expect(page.locator("#mobileClose")).toBeFocused();
      }
      await page.locator('#nav button[data-page="Settings"]').click();
      await expect(page.locator("#heading")).toHaveText("Settings");
      await expect(page.locator("#new")).toBeHidden();
      await expect(page.locator("#workspace")).toBeHidden();
      await expect(page.locator("#settings")).toBeVisible();
      await expect(page.locator("#accountEmail")).toHaveText(email);
      await expect(page.locator("#username")).toHaveValue("Settings Owner");
      await expect(page.locator("#job")).toHaveValue("Designer");
      await expect(page.locator("#clear")).toHaveCSS(
        "color",
        "rgb(179, 77, 77)",
      );
      await capture(page, `settings-${viewport.name}-light`);
      await capture(reference, `settings-source-${viewport.name}-light`);
      page.once("dialog", (dialog) => dialog.accept());
      await page.locator("#clear").click();
      await expect(page.locator("#settingsMessage")).toHaveText(
        "All tasks deleted.",
      );
      await expect(page.locator("#clear")).toBeFocused();
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="My Tasks"]').click();
      await capture(page, `settings-${viewport.name}-light-empty-list`);
      await page.locator("#new").click();
      await capture(page, `settings-${viewport.name}-light-editor`);
      await page.locator("#task-editor-title").fill("Light task");
      await page.locator("#task-editor-priority").selectOption("LOW");
      await page.locator("#task-editor-save").click();
      await page.locator("#task-editor-back").click();
      await expect(page.locator(".task-card.low")).toBeVisible();
      await capture(page, `settings-${viewport.name}-light-filled-list`);
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="Settings"]').click();
      await page.locator("#username").fill("  ");
      await page.locator("#saveProfile").click();
      await expect(page.locator("#settingsMessage")).toContainText("required");
      await expect(page.locator("#settingsMessage")).toHaveCSS(
        "color",
        "rgb(179, 77, 77)",
      );
      await capture(page, `settings-${viewport.name}-light-validation`);
      await page.locator("#username").fill("Renamed Owner");
      await page.locator("#job").fill("Engineer");
      await page.locator("#saveProfile").click();
      await expect(page.locator("#settingsMessage")).toHaveText(
        "Profile saved.",
      );
      await expect(page.locator("#profile")).toContainText("Renamed Owner");
      await page.locator("#theme").click();
      await expect(page.locator("body")).toHaveClass(/dark/);
      await expect(page.locator("#clear")).toHaveCSS(
        "color",
        "rgb(239, 153, 153)",
      );
      await capture(page, `settings-${viewport.name}-dark`);
      await reference.evaluate(() =>
        window.eval(
          "db.users[0].name='Renamed Owner';db.users[0].jobTitle='Engineer';db.preferences.theme='dark';render()",
        ),
      );
      await capture(reference, `settings-source-${viewport.name}-dark`);
      await page.locator("#job").fill("  ");
      await page.locator("#saveProfile").click();
      await expect(page.locator("#settingsMessage")).toHaveCSS(
        "color",
        "rgb(239, 153, 153)",
      );
      await capture(page, `settings-${viewport.name}-dark-validation`);
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="My Tasks"]').click();
      await capture(page, `settings-${viewport.name}-dark-empty-list`);
      await page.locator("#new").click();
      await capture(page, `settings-${viewport.name}-dark-editor`);
      await page.locator("#task-editor-title").fill("Theme task");
      await page.locator("#task-editor-priority").selectOption("HIGH");
      await page.locator("#task-editor-save").click();
      await page.locator("#task-editor-back").click();
      await expect(page.locator(".task-card.high")).toBeVisible();
      await capture(page, `settings-${viewport.name}-dark-filled-list`);
      await expect(
        page.locator(".task-title", { hasText: "Theme task" }),
      ).toBeVisible();
      await page.reload();
      await expect(page.locator("body")).toHaveClass(/dark/);
      await expect(page.locator("#profile")).toContainText("Renamed Owner");
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="Settings"]').click();
      await expect(page.locator("#username")).toHaveValue("Renamed Owner");
      await expect(page.locator("#job")).toHaveValue("Engineer");
      const [saved] = await root.query(
        "SELECT name, job_title, theme FROM daily_test.accounts WHERE email_normalized = ?",
        [email],
      );
      expect(saved[0]).toMatchObject({
        name: "Renamed Owner",
        job_title: "Engineer",
        theme: "dark",
      });
      page.once("dialog", async (dialog) => {
        expect(dialog.message()).toBe("Permanently delete all tasks?");
        await dialog.accept();
      });
      await page.locator("#clear").click();
      await expect(page.locator("#settingsMessage")).toHaveText(
        "All tasks deleted.",
      );
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="My Tasks"]').click();
      await expect(page.locator("#pager")).toContainText("0 tasks");
      await expect(page.locator("#tasks")).toContainText("No tasks match");
    } finally {
      await reference.close();
      await context.close();
      await removeDiscoveryFixtures([email]);
    }
  });
}

test("Settings result kinds preserve UI policy when success copy changes", async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const email = "settings-copy@example.test";
  await page.route("**/account-client.js", async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace('"Profile saved."', '"Account details updated."')
      .replace('"All tasks deleted."', '"Task list cleared."');
    await route.fulfill({ response, body });
  });
  try {
    await register(page, "Copy Owner", email, "Designer");
    await login(page, email);
    await page.locator('#nav button[data-page="Settings"]').click();
    await page.locator("#username").fill("Updated Owner");
    await page.locator("#saveProfile").click();
    await expect(page.locator("#settingsMessage")).toHaveText(
      "Account details updated.",
    );
    await expect(page.locator("#settingsMessage")).not.toHaveClass(/danger/);
    await expect(page.locator("#username")).toHaveValue("Updated Owner");
    await page.locator("#theme").click();
    await expect(page.locator("body")).toHaveClass(/dark/);
    await expect(page.locator("#settingsMessage")).toBeEmpty();
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#clear").click();
    await expect(page.locator("#settingsMessage")).toHaveText(
      "Task list cleared.",
    );
    await expect(page.locator("#settingsMessage")).not.toHaveClass(/danger/);
  } finally {
    await page.close();
    await removeDiscoveryFixtures([email]);
  }
});

test("Settings distinguishes server validation and a failed list refresh after Delete All", async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const email = "settings-refresh@example.test";
  try {
    await register(page, "Refresh Owner", email, "Designer");
    await login(page, email);
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Refresh task");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.locator("#task-editor-save").click();
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-title")).toHaveText("Refresh task");
    await page.locator('#nav button[data-page="Settings"]').click();

    const validationResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/profile") &&
        response.request().method() === "PATCH",
    );
    await page.locator("#username").fill("X".repeat(161));
    await page.locator("#saveProfile").click();
    expect((await validationResponse).status()).toBe(400);
    await expect(page.locator("#settingsMessage")).toHaveText(
      "Periksa kembali data yang diisi.",
    );
    await expect(page.locator("#settingsMessage")).toHaveClass(/danger/);
    await expect(page.locator("#profile")).toContainText("Refresh Owner");

    await page.route("**/api/tasks?**", (route) =>
      route.fulfill({ status: 503, json: { error: "service_unavailable" } }),
    );
    const deleteResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/tasks" &&
        response.request().method() === "DELETE",
    );
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#clear").click();
    expect((await deleteResponse).status()).toBe(204);
    await expect(page.locator("#settingsMessage")).toHaveText(
      "Tasks were deleted, but the list could not be refreshed.",
    );
    await expect(page.locator("#settingsMessage")).toHaveClass(/danger/);
    const [rows] = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks t JOIN daily_test.accounts a ON a.id=t.account_id WHERE a.email_normalized=?",
      [email],
    );
    expect(rows[0].count).toBe(0);
  } finally {
    await page.close();
    await removeDiscoveryFixtures([email]);
  }
});

test("Settings cancel, database failures, account isolation and logout use live sessions", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const alice = "settings-alice@example.test";
  const bob = "settings-bob@example.test";
  async function addTask(title, done = false) {
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill(title);
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-detail-title")).toHaveText(title);
    if (done) {
      await page.locator("#task-editor-status").click();
      await expect(page.locator("#task-editor-status")).toHaveText(
        "Move to To Do",
      );
    }
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-title", { hasText: title })).toBeVisible();
  }
  try {
    await register(page, "Alice", alice, "Designer");
    await login(page, alice);
    await addTask("Alice todo");
    await addTask("Alice done", true);
    await expect(page.locator("#pager")).toContainText("2 tasks");
    await page.locator('#nav button[data-page="Settings"]').click();
    await page.locator("#theme").click();
    await expect(page.locator("body")).toHaveClass(/dark/);
    const cancelRequest = page
      .waitForRequest(
        (request) =>
          request.method() === "DELETE" &&
          new URL(request.url()).pathname === "/api/tasks",
        { timeout: 1000 },
      )
      .then(() => true)
      .catch(() => false);
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.locator("#clear").click();
    await expect(page.locator("#clear")).toBeFocused();
    expect(await cancelRequest).toBe(false);
    await page.locator('#nav button[data-page="My Tasks"]').click();
    await expect(page.locator("#pager")).toContainText("2 tasks");
    await page.locator('#nav button[data-page="Settings"]').click();
    await root.query(
      "CREATE TRIGGER daily_test.fail_settings_profile BEFORE UPDATE ON daily_test.accounts FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    await page.locator("#username").fill("Failed name");
    await page.locator("#saveProfile").click();
    await expect(page.locator("#settingsMessage")).toContainText(
      "tidak tersedia",
    );
    await expect(page.locator("#profile")).toContainText("Alice");
    await root.query("DROP TRIGGER daily_test.fail_settings_profile");
    await root.query(
      "CREATE TRIGGER daily_test.fail_settings_clear BEFORE DELETE ON daily_test.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#clear").click();
    await expect(page.locator("#settingsMessage")).toContainText(
      "tidak tersedia",
    );
    await root.query("DROP TRIGGER daily_test.fail_settings_clear");
    const [before] = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks t JOIN daily_test.accounts a ON a.id=t.account_id WHERE a.email_normalized=?",
      [alice],
    );
    expect(before[0].count).toBe(2);
    await page.locator("#settingsLogout").click();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("body")).not.toHaveClass(/dark/);
    await expect(page.locator("#profile")).toBeEmpty();
    await register(page, "Bob", bob, "Writer");
    await login(page, bob);
    await expect(page.locator("body")).not.toHaveClass(/dark/);
    await addTask("Bob task");
    await page.locator('#nav button[data-page="Settings"]').click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#clear").click();
    await expect(page.locator("#settingsMessage")).toHaveText(
      "All tasks deleted.",
    );
    const [rows] = await root.query(
      "SELECT a.email_normalized, COUNT(t.id) AS count FROM daily_test.accounts a LEFT JOIN daily_test.tasks t ON t.account_id=a.id WHERE a.email_normalized IN (?,?) GROUP BY a.email_normalized ORDER BY a.email_normalized",
      [alice, bob],
    );
    expect(rows.map((row) => [row.email_normalized, row.count])).toEqual([
      [alice, 2],
      [bob, 0],
    ]);
    await page.locator("#settingsLogout").click();
    await page.locator("#goLogin").click();
    await login(page, alice);
    await expect(page.locator("#pager")).toContainText("2 tasks");
    await expect(page.locator("#profile")).toContainText("Alice");
    await expect(page.locator("body")).toHaveClass(/dark/);
    await root.query(
      "UPDATE daily_test.sessions s JOIN daily_test.accounts a ON a.id=s.account_id SET s.revoked_at=CURRENT_TIMESTAMP(3) WHERE a.email_normalized=?",
      [alice],
    );
    await page.locator('#nav button[data-page="Settings"]').click();
    await page.locator("#theme").click();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("body")).not.toHaveClass(/dark/);
    await expect(page.locator("#profile")).toBeEmpty();
  } finally {
    await root.query("DROP TRIGGER IF EXISTS daily_test.fail_settings_profile");
    await root.query("DROP TRIGGER IF EXISTS daily_test.fail_settings_clear");
    await context.close();
    await removeDiscoveryFixtures([alice, bob]);
  }
});

// Legacy row completion/delete controls activate in M5-03C; card selection and route context have current live coverage.
test.skip("discovery cards, criteria, paging and account reset use the live API", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const email = "discovery@example.test";
  try {
    await register(page, "Discovery Owner", email, "Designer");
    await login(page, email);
    await expect(page.locator("#stats .filter-card")).toHaveCount(5);
    await expect(page.locator("#stats .filter-card strong")).toHaveText([
      "0",
      "0",
      "0",
      "0",
      "0",
    ]);
    await expect(page.locator("#pager")).toContainText("0 tasks");
    await expect(page.locator("#pager")).toContainText("1 / 1");
    await expect(
      page.getByRole("button", { name: "Previous page" }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Next page" }),
    ).toBeDisabled();
    await capture(page, "discovery-desktop-empty");
    const desktopReference = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    try {
      await desktopReference.goto(`file:///${source.replaceAll("\\", "/")}`, {
        waitUntil: "domcontentloaded",
      });
      await desktopReference.evaluate(() =>
        window.eval("enterAccount(db.users[0])"),
      );
      await capture(desktopReference, "discovery-source-desktop-empty");
      await desktopReference.evaluate(() =>
        window.eval(
          "db.tasks.push({id:'source-one',userId:db.users[0].id,title:'Plan first',priority:'HIGH',status:'TODO',startDate:today(),dueDate:null,createdAt:now(),modifiedAt:now(),modifiedBy:db.users[0].id,content:{format:'quill-delta',version:1,data:{ops:[{insert:'\\n'}]}}});render()",
        ),
      );
      await capture(desktopReference, "discovery-source-desktop-one");
    } finally {
      await desktopReference.close();
    }
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Plan first");
    await page.locator("#task-editor-priority").selectOption("HIGH");
    await page.locator(".task-editor-dialog button[type=submit]").click();
    await expect(page.locator(".tasktitle")).toHaveText("Plan first");
    await expect(
      page.locator("#stats .filter-card").nth(0).locator("strong"),
    ).toHaveText("1");
    await capture(page, "discovery-desktop-one");
    const [accounts] = await root.query(
      "SELECT id FROM daily_test.accounts WHERE email_normalized = ?",
      [email],
    );
    const accountId = accounts[0].id;
    const content = JSON.stringify({
      format: "quill-delta",
      version: 1,
      data: { ops: [{ insert: "Fixture detail\n" }] },
    });
    const rows = Array.from({ length: 53 }, (_, index) => [
      accountId,
      accountId,
      `Bulk ${String(index + 1).padStart(2, "0")}`,
      index % 2 ? "LOW" : "HIGH",
      "TODO",
      content,
    ]);
    await root.query(
      "INSERT INTO daily_test.tasks (account_id, modified_by_account_id, title, priority, status, content) VALUES ?",
      [rows],
    );
    await page.reload();
    await expect(page.locator(".tasktitle")).toHaveCount(10);
    await expect(page.locator("#pager")).toContainText(
      "Showing 1–10 of 54 tasks",
    );
    await expect(
      page.getByRole("button", { name: "Previous page" }),
    ).toBeDisabled();
    await expect(
      page.locator("#stats .filter-card").nth(2).locator("strong"),
    ).toHaveText("54");
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.locator("#pager")).toContainText("2 / 6");
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(page.locator("#pager")).toContainText("1 / 6");
    await page.getByLabel("Tasks per page").selectOption("25");
    await expect(page.locator(".tasktitle")).toHaveCount(25);
    await page.getByLabel("Tasks per page").selectOption("50");
    await expect(page.locator(".tasktitle")).toHaveCount(50);
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.locator(".tasktitle")).toHaveCount(4);
    await expect(
      page.getByRole("button", { name: "Next page" }),
    ).toBeDisabled();
    await page.locator("#search").fill("Plan first");
    await expect(page.locator("#pager")).toContainText("1 / 1");
    await expect(page.locator(".tasktitle")).toHaveText("Plan first");
    await capture(page, "discovery-desktop-one-filtered");
    await page.locator("#search").fill("");
    await page.locator("#filterToggle").click();
    await expect(page.locator("#filterToggle")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await page.locator("#priorityFilter").selectOption("HIGH");
    await page.locator("#fromDate").fill("2026-12-30");
    await page.locator("#toDate").fill("2026-12-29");
    await page.locator("#applyFilters").click();
    await expect(page.locator("#rangeError")).toHaveText(
      "From date must not exceed To date.",
    );
    await expect(page.locator("#pager")).toContainText("54 tasks");
    await page.locator("#fromDate").fill("");
    await page.locator("#toDate").fill("");
    await page.locator("#applyFilters").click();
    await expect(page.locator("#activeFilters")).toContainText(
      "Priority: High",
    );
    await expect(page.locator("#pager")).toContainText("28 tasks");
    await page.locator("#filterToggle").click();
    await page.locator("#resetFilters").click();
    await expect(page.locator("#pager")).toContainText("54 tasks");
    const localDay = await page.evaluate(() => {
      const day = new Date();
      return [
        day.getFullYear(),
        String(day.getMonth() + 1).padStart(2, "0"),
        String(day.getDate()).padStart(2, "0"),
      ].join("-");
    });
    for (const [field, total] of [
      ["startDate", 1],
      ["dueDate", 0],
      ["createdAt", 54],
      ["modifiedAt", 54],
      ["completedAt", 0],
    ]) {
      await page.locator("#dateField").selectOption(field);
      await page.locator("#fromDate").fill(localDay);
      await page.locator("#toDate").fill(localDay);
      await page.locator("#applyFilters").click();
      await expect(page.locator("#pager")).toContainText(`${total} tasks`);
      await page.locator("#filterToggle").click();
      await page.locator("#resetFilters").click();
      await expect(page.locator("#pager")).toContainText("54 tasks");
    }
    await page.locator("#priorityFilter").selectOption("LOW");
    await page.locator("#heading").click();
    await expect(page.locator("#filterPopup")).toBeHidden();
    await page.locator("#filterToggle").click();
    await expect(page.locator("#priorityFilter")).toHaveValue("");
    await page.locator("#closeFilters").click();
    await expect(page.locator("#filterToggle")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#filterToggle")).toBeFocused();
    await page.locator("#sortToggle").click();
    for (const field of [
      "createdAt",
      "startDate",
      "dueDate",
      "completedAt",
      "title",
      "priority",
      "modifiedAt",
    ]) {
      await page.locator("#sort").selectOption(field);
      await expect(page.locator("#pager")).toContainText("54 tasks");
    }
    await page.locator("#sortOrder").selectOption("asc");
    await expect(page.locator("#pager")).toContainText("54 tasks");
    await page.keyboard.press("Escape");
    await page.locator("#stats .filter-card").nth(2).click();
    await expect(page.locator("#stats .filter-card").nth(2)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.locator("#stats .filter-card").nth(2).click();
    await expect(page.locator("#activeFilters")).toContainText("All tasks");
    await capture(page, "discovery-desktop-filled");
    await page.locator("#search").fill("Plan first");
    await page.locator("#stats .filter-card").nth(2).click();
    await expect(page.locator(".tasktitle")).toHaveText("Plan first");
    await page.getByRole("checkbox", { name: "Complete Plan first" }).click();
    await expect(page.locator(".tasktitle")).toHaveCount(0);
    await page.locator("#stats .filter-card").nth(3).click();
    await expect(page.locator(".tasktitle")).toHaveText("Plan first");
    await page.locator(".table-actions button", { hasText: "Edit" }).click();
    await expect(page.locator("#task-editor-title")).toHaveValue("Plan first");
    await page
      .locator("#task-editor-content .ql-editor")
      .fill("Filtered detail");
    await page.getByRole("button", { name: "Checklist", exact: true }).click();
    await page.locator(".task-editor-dialog button[type=submit]").click();
    await expect(page.locator(".preview-wrap .ql-editor")).toContainText(
      "Filtered detail",
    );
    await expect(page.locator(".detail small")).toContainText(
      "0/1 checklist items",
    );
    await page.locator(".preview-wrap .ql-ui").first().click();
    await expect(page.locator(".detail small")).toContainText(
      "1/1 checklist items",
    );
    await page.getByRole("button", { name: "Delete Plan first" }).click();
    await page.locator("#confirmDelete").click();
    await expect(page.locator(".tasktitle")).toHaveCount(0);
    await page.locator("#search").fill("");
    await page.locator("#stats .filter-card").nth(3).click();
    await expect(page.locator("#pager")).toContainText("53 tasks");
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.locator("#pager")).toContainText("2 / 2");
    for (const remaining of [2, 1, 50]) {
      await page
        .locator(".table-actions button[aria-label^='Delete']")
        .first()
        .click();
      await page.locator("#confirmDelete").click();
      await expect(page.locator(".tasktitle")).toHaveCount(remaining);
    }
    await expect(page.locator("#pager")).toContainText("1 / 1");
    await expect(page.locator("#pager")).toContainText("50 tasks");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("#overviewToggle")).toBeVisible();
    await capture(page, "discovery-mobile-filled");
    await page.locator("#overviewToggle").click();
    await expect(page.locator("#stats")).toBeHidden();
    await page.locator("#overviewToggle").click();
    await expect(page.locator("#stats")).toBeVisible();
    await page.locator("#filterToggle").click();
    await capture(page, "discovery-mobile-popup");
    await page.keyboard.press("Escape");
    expect(
      await page
        .locator(".table-scroll")
        .evaluate((node) => node.scrollWidth > node.clientWidth),
    ).toBe(true);
    await page.locator("#mobileMenu").click();
    await page.locator("#logout").click();
    await page.locator("#goRegister").click();
    await register(
      page,
      "Second Discovery",
      "discovery-second@example.test",
      "Engineer",
    );
    await login(page, "discovery-second@example.test");
    await expect(page.locator("#pager")).toContainText("0 tasks");
    await expect(page.locator("#activeFilters")).toContainText("All tasks");
    await capture(page, "discovery-mobile-empty");
    await page.locator("#filterToggle").click();
    await capture(page, "discovery-mobile-empty-popup");
    await page.keyboard.press("Escape");
    const reference = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    try {
      await reference.goto(`file:///${source.replaceAll("\\", "/")}`, {
        waitUntil: "domcontentloaded",
      });
      await reference.evaluate(() => window.eval("enterAccount(db.users[0])"));
      await capture(reference, "discovery-source-mobile-empty");
      await reference.locator("#filterToggle").click();
      await capture(reference, "discovery-source-mobile-empty-popup");
    } finally {
      await reference.close();
    }
  } finally {
    await context.close();
    await removeDiscoveryFixtures([email, "discovery-second@example.test"]);
  }
});

test("discovery rejects failed and stale responses without replacing current results", async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const matcher = /\/api\/tasks\?/;
  try {
    await register(
      page,
      "Discovery Fault",
      "discovery-fault@example.test",
      "Designer",
    );
    await login(page, "discovery-fault@example.test");
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Stable task");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.locator("#task-editor-save").click();
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await page.route(matcher, (route) =>
      route.fulfill({
        status: 400,
        json: { error: "validation_error", field: "search" },
      }),
    );
    await page.locator("#search").fill("bad");
    await expect(page.locator("#taskError")).toHaveText(
      "Periksa kembali data yang diisi.",
    );
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await capture(page, "discovery-400-preserved");
    await page.unroute(matcher);
    await page.route(matcher, (route) =>
      route.fulfill({ status: 503, json: { error: "service_unavailable" } }),
    );
    await page.locator("#search").fill("unavailable");
    await expect(page.locator("#taskError")).toHaveText(
      "Layanan tugas sedang tidak tersedia. Coba lagi nanti.",
    );
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await page.unroute(matcher);
    await page.route(matcher, async (route) => {
      if (new URL(route.request().url()).searchParams.get("search") === "slow")
        await new Promise((done) => setTimeout(done, 500));
      await route.continue();
    });
    await page.locator("#search").fill("slow");
    await page.locator("#search").fill("Stable");
    await expect(page.locator("#taskError")).toBeEmpty();
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await page.waitForTimeout(600);
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await page.unroute(matcher);
    await page.route(matcher, (route) =>
      route.fulfill({ status: 401, json: { error: "session_required" } }),
    );
    await page.locator("#search").fill("expire");
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#activeFilters")).toContainText("All tasks");
    await expect(page.locator("#search")).toHaveValue("");
  } finally {
    await page.close();
    await removeDiscoveryFixtures(["discovery-fault@example.test"]);
  }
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
      await expect(
        page.locator('#nav button[data-page="Settings"]'),
      ).toHaveCount(1);
      await expect(page.locator("#settings")).toBeHidden();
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
    await page.route(/\/api\/tasks\?/, (route) =>
      route.fulfill({ status: 200, body: "not json" }),
    );
    await login(page, "transport@example.test");
    await expect(page.locator("#taskError")).toHaveText(
      "Layanan tugas sedang tidak tersedia. Coba lagi nanti.",
    );
    await expect(page.locator(".task-title")).toHaveCount(0);
    await capture(page, "transport-task-invalid-body");
    await page.unroute(/\/api\/tasks\?/);
    await page.reload();
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Transport task");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.route("**/api/tasks", (route) => route.abort());
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-error")).toContainText(
      "Layanan tugas sedang tidak tersedia",
    );
    await expect(page.locator("#task-editor-title")).toHaveValue(
      "Transport task",
    );
    await capture(page, "transport-task-network-error");
    await page.unroute("**/api/tasks");
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-detail-title")).toHaveText(
      "Transport task",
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

// Legacy dialog and row deletion path; M5-03B route tests replace its active form/detail assertions.
test.skip("task list, editor, persistence and account isolation in Chromium", async ({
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

test("task failures preserve draft and server-backed detail", async ({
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
    await page.locator("#task-editor-save").click();
    await expect(page.locator(".task-route")).toBeVisible();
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
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-detail-title")).toHaveText(
      "Keep draft",
    );
    await root.query(
      "CREATE TRIGGER daily_test.fail_task_update BEFORE UPDATE ON daily_test.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    await page.locator("#task-editor-status").click();
    await expect(page.locator("#task-editor-status")).toHaveText("Done");
    await expect(page.locator("#task-editor-error")).toContainText(
      "Layanan tugas sedang tidak tersedia",
    );
    await root.query("DROP TRIGGER daily_test.fail_task_update");
    const [unchanged] = await root.query(
      "SELECT status FROM daily_test.tasks WHERE title = 'Keep draft'",
    );
    expect(unchanged[0].status).toBe("TODO");
    await root.query("DELETE FROM daily_test.tasks WHERE title = 'Keep draft'");
    await page.locator("#task-editor-edit").click();
    await expect(page.locator(".task-unavailable")).toBeVisible();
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
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-detail-title")).toHaveText(hostile);
    await expect(page.locator(".task-detail .ql-editor")).toContainText(
      hostile,
    );
    await expect(page.locator(".task-detail img")).toHaveCount(0);
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-title")).toHaveText(hostile);
    await expect(page.locator(".task-excerpt")).toContainText(hostile);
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
    await page.locator(".task-card").click();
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
  const aliceEmail = `session-alice-${randomBytes(5).toString("hex")}@example.test`;
  const bobEmail = `session-bob-${randomBytes(5).toString("hex")}@example.test`;
  try {
    await register(page, "Alice", aliceEmail, "Designer");
    await register(page, "Bob", bobEmail, "Designer");
    await page.goto(base);
    await page.locator("#goRegister").click();
    await page.locator("#regName").fill("Duplicate");
    await page.locator("#regEmail").fill(aliceEmail);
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
    await login(page, bobEmail);
    await root.query(
      "UPDATE daily_test.sessions SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE account_id = (SELECT id FROM daily_test.accounts WHERE email_normalized = ?)",
      [bobEmail],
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
    if (!daemon) {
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
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          const reopened = await mysql.createConnection({
            host: "127.0.0.1",
            port: dbPort,
            user: "root",
            connectTimeout: 1000,
          });
          await root.end().catch(() => {});
          root = reopened;
          break;
        } catch {
          await new Promise((done) => setTimeout(done, 100));
        }
      }
      if (!root || root.connection.stream.destroyed)
        throw new Error("Disposable MySQL did not restart");
    }
  }
});

test("M5-02 live cards, visible selection and responsive source regions", async ({
  browser,
}) => {
  async function expectSelection(page) {
    const cards = await page.locator(".task-card").evaluateAll((elements) =>
      elements.map((card) => ({
        id: card.dataset.taskId,
        checked: card.querySelector(".task-select").checked,
      })),
    );
    const selection = await page.evaluate(async () =>
      (await import("/account-client.js")).getTaskSelection(),
    );
    expect(selection.visibleTaskIds).toEqual(cards.map((card) => card.id));
    expect(selection.selectedTaskIds).toEqual(
      cards.filter((card) => card.checked).map((card) => card.id),
    );
    return selection;
  }
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  const email = "m5-cards@example.test";
  try {
    await register(page, "Card Owner", email, "Designer");
    await login(page, email);
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await expect(page.locator("#selectPage")).toBeDisabled();
    await expect(page.locator("#pager")).toContainText("0 tasks");
    expect(await expectSelection(page)).toMatchObject({
      visibleTaskIds: [],
      selectedTaskIds: [],
      page: 1,
    });
    await capture(page, "m5-02-empty-390-light");
    const [accounts] = await root.query(
      "SELECT id FROM daily_test.accounts WHERE email_normalized = ?",
      [email],
    );
    const owner = accounts[0].id;
    const today = new Date();
    const local = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
    const yesterday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - 1,
    );
    const past = [
      yesterday.getFullYear(),
      String(yesterday.getMonth() + 1).padStart(2, "0"),
      String(yesterday.getDate()).padStart(2, "0"),
    ].join("-");
    const longContent = {
      format: "quill-delta",
      version: 1,
      data: {
        ops: [
          { insert: `<img src=x onerror=alert(1)>\n${"x".repeat(29965)}\n` },
        ],
      },
    };
    const ordinary = {
      format: "quill-delta",
      version: 1,
      data: { ops: [{ insert: "Review notes\n" }] },
    };
    const rows = Array.from({ length: 12 }, (_, index) => [
      owner,
      owner,
      index === 0 ? "T".repeat(255) : `Card ${String(index).padStart(2, "0")}`,
      ["HIGH", "MEDIUM", "LOW"][index % 3],
      index === 2 ? "DONE" : "TODO",
      index === 1 ? null : local,
      index === 0 ? past : index === 1 ? local : null,
      JSON.stringify(index === 0 ? longContent : ordinary),
    ]);
    await root.query(
      "INSERT INTO daily_test.tasks (account_id, modified_by_account_id, title, priority, status, start_date, due_date, content) VALUES ?",
      [rows],
    );
    await page.reload();
    await expect(page.locator(".task-card")).toHaveCount(10);
    await expect(
      page.locator(".task-card").first().locator(".task-select"),
    ).toBeVisible();
    await page.getByLabel("Tasks per page").selectOption("25");
    await expect(page.locator(".task-card")).toHaveCount(12);
    await expect(page.locator(".task-card .task-badge.overdue")).toHaveCount(1);
    await expect(page.locator(".task-card .done-title")).toHaveCount(1);
    await expect(page.locator(".task-card .task-excerpt img")).toHaveCount(0);
    await expect(page.locator(".task-card .ql-ui")).toHaveCount(0);
    const longCard = page.locator(".task-card", { hasText: "T".repeat(50) });
    await expect(longCard.locator(".task-title")).toHaveText("T".repeat(255));
    await expect(longCard.locator(".task-excerpt")).toContainText(
      "<img src=x onerror=alert(1)>",
    );
    await capture(page, "m5-02-long-390-light");
    await page.getByLabel("Tasks per page").selectOption("10");
    const before = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks WHERE account_id = ? AND status = 'DONE'",
      [owner],
    );
    expect(before[0][0].count).toBe(1);
    await page.locator("#selectPage").click();
    await expect(page.locator(".task-select:checked")).toHaveCount(10);
    const firstPage = await expectSelection(page);
    expect(firstPage.visibleTaskIds).toHaveLength(10);
    expect(firstPage.selectedTaskIds).toEqual(firstPage.visibleTaskIds);
    await expect(page.locator("#selectPage")).toHaveText("Uncheck all");
    await expect(page.locator("#selectPage")).toBeFocused();
    await capture(page, "m5-02-selected-390-light");
    await page.locator("#selectPage").click();
    await expect(page.locator(".task-select:checked")).toHaveCount(0);
    expect((await expectSelection(page)).selectedTaskIds).toEqual([]);
    await page.locator(".task-select").first().check();
    expect((await expectSelection(page)).selectedTaskIds).toEqual([
      firstPage.visibleTaskIds[0],
    ]);
    await expect(page.locator(".task-select").first()).toBeFocused();
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.locator(".task-card")).toHaveCount(2);
    await expect(page.locator(".task-select:checked")).toHaveCount(0);
    const secondPage = await expectSelection(page);
    expect(secondPage.page).toBe(2);
    expect(secondPage.visibleTaskIds).toHaveLength(2);
    expect(secondPage.visibleTaskIds).not.toEqual(firstPage.visibleTaskIds);
    expect(secondPage.selectedTaskIds).toEqual([]);
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(page.locator(".task-card")).toHaveCount(10);
    expect((await expectSelection(page)).selectedTaskIds).toEqual([]);
    await page.locator(".task-select").first().check();
    expect((await expectSelection(page)).selectedTaskIds).toEqual([
      firstPage.visibleTaskIds[0],
    ]);
    await page.locator("#search").fill("No matching card");
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await expect(page.locator("#selectPage")).toBeDisabled();
    await expect(page.locator(".task-select:checked")).toHaveCount(0);
    const filteredEmpty = await expectSelection(page);
    expect(filteredEmpty.visibleTaskIds).toEqual([]);
    expect(filteredEmpty.selectedTaskIds).toEqual([]);
    expect(filteredEmpty.queryIdentity).not.toBe(firstPage.queryIdentity);
    await capture(page, "m5-02-filtered-empty-390-light");
    await page.locator("#search").fill("");
    await expect(page.locator(".task-card")).toHaveCount(10);
    await page.locator("#stats .filter-card", { hasText: "Completed" }).click();
    await expect(page.locator(".task-card")).toHaveCount(1);
    const completed = await expectSelection(page);
    expect(completed.visibleTaskIds).toHaveLength(1);
    expect(completed.selectedTaskIds).toEqual([]);
    await expect(page.locator(".task-card .task-badge")).toContainText("Done");
    await page.locator("#stats .filter-card", { hasText: "Completed" }).click();
    await expect(page.locator(".task-card")).toHaveCount(10);
    await page.locator("#filterToggle").click();
    await expect(page.locator("#filterPopup")).toBeVisible();
    await page.locator("#priorityFilter").selectOption("HIGH");
    await page.locator("#applyFilters").click();
    await expect(page.locator(".task-card")).toHaveCount(4);
    await expect(page.locator("#activeFilters")).toContainText(
      "Priority: High",
    );
    await page.locator("#filterToggle").click();
    await page.locator("#resetFilters").click();
    await expect(page.locator(".task-card")).toHaveCount(10);
    await page.locator("#closeFilters").click();
    await page.locator("#sortToggle").click();
    await expect(page.locator("#sortPopup")).toBeVisible();
    await page.locator("#sort").selectOption("title");
    await expect(page.locator(".task-card")).toHaveCount(10);
    await page.keyboard.press("Escape");
    await page.locator("#overviewToggle").click();
    await expect(page.locator("#stats")).toBeHidden();
    await page.locator("#overviewToggle").click();
    await expect(page.locator("#stats .filter-card")).toHaveCount(5);
    await page.locator("#mobileMenu").click();
    await expect(page.locator("#sidebar")).toBeVisible();
    await page.locator("#mobileClose").click();
    const after = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks WHERE account_id = ? AND status = 'DONE'",
      [owner],
    );
    expect(after[0][0].count).toBe(1);
    await page.getByLabel("Tasks per page").selectOption("25");
    await expect(page.locator(".task-card")).toHaveCount(12);
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") {
        await page.setViewportSize({ width: 390, height: 900 });
        await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="Settings"]').click();
        await page.locator("#theme").click();
        await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="My Tasks"]').click();
      }
      for (const width of [320, 390, 700, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.locator(".task-card")).toHaveCount(12);
        const metrics = await page.evaluate(() => {
          const luminance = (color) => {
            const parts = color
              .match(/[\d.]+/g)
              .slice(0, 3)
              .map(Number);
            const values = parts.map((value) => {
              const channel = value / 255;
              return channel <= 0.04045
                ? channel / 12.92
                : ((channel + 0.055) / 1.055) ** 2.4;
            });
            return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
          };
          const contrast = (foreground, background) => {
            const a = luminance(foreground);
            const b = luminance(background);
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          };
          const card = getComputedStyle(document.querySelector(".task-card"));
          const action = getComputedStyle(document.querySelector("#new"));
          return {
            overflow:
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
            columns: getComputedStyle(
              document.querySelector(".task-grid"),
            ).gridTemplateColumns.split(" ").length,
            cardHeight: document
              .querySelector(".task-card")
              .getBoundingClientRect().height,
            badgeSize: getComputedStyle(document.querySelector(".task-badge"))
              .fontSize,
            checkboxWidth: document
              .querySelector(".task-select")
              .getBoundingClientRect().width,
            cardContrast: contrast(card.color, card.backgroundColor),
            actionContrast: contrast(action.color, action.backgroundColor),
          };
        });
        expect(metrics.overflow).toBeLessThanOrEqual(0);
        expect(metrics.cardHeight).toBe(252);
        expect(metrics.badgeSize).toBe("10px");
        expect(metrics.checkboxWidth).toBe(16);
        expect(metrics.cardContrast).toBeGreaterThanOrEqual(4.5);
        expect(metrics.actionContrast).toBeGreaterThanOrEqual(4.5);
        if (width === 320) expect(metrics.columns).toBe(1);
        if (width === 390) expect(metrics.columns).toBe(2);
        if (width <= 700)
          await expect(page.locator("#overviewToggle")).toBeVisible();
        else await expect(page.locator("#overviewToggle")).toBeHidden();
        await capture(page, `m5-02-filled-${width}-${theme}`);
      }
      if (theme === "dark") {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator("#selectPage").click();
        await expect(page.locator(".task-select:checked")).toHaveCount(12);
        await capture(page, "m5-02-selected-390-dark");
        await page.locator("#selectPage").click();
        await page.locator("#search").fill("No matching card");
        await expect(page.locator("#selectPage")).toBeDisabled();
        await capture(page, "m5-02-filtered-empty-390-dark");
        await page.locator("#search").fill("");
        await expect(page.locator(".task-card")).toHaveCount(12);
      }
    }
    await page.clock.install();
    let stampMode = "invalid";
    await page.route("**/api/tasks?**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      if (body.tasks?.length) {
        body.tasks[0].updatedAt =
          stampMode === "invalid"
            ? "invalid"
            : stampMode === "future"
              ? new Date(Date.now() + 60000).toISOString()
              : new Date(Date.now() - 59 * 60000).toISOString();
      }
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    await expect(page.locator(".task-modified time").first()).toHaveText(
      "Modified date unavailable",
    );
    stampMode = "future";
    await page.reload();
    await expect(page.locator(".task-modified time").first()).toHaveText(
      "Modified date unavailable",
    );
    stampMode = "relative";
    await page.reload();
    await expect(page.locator(".task-modified time").first()).toHaveText(
      "Modified 59m ago",
    );
    await page.clock.fastForward(61000);
    await expect(page.locator(".task-modified time").first()).toHaveText(
      "Modified 1h ago",
    );
    await page.unrouteAll();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".task-select").first().check();
    await root.query(
      "UPDATE daily_test.sessions SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE account_id = ?",
      [owner],
    );
    await page.locator("#search").fill("Card");
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    expect(await expectSelection(page)).toMatchObject({
      visibleTaskIds: [],
      selectedTaskIds: [],
    });
  } finally {
    await context.close();
  }
});

test("M5-02-01 live compact dates match the card study", async ({
  browser,
}) => {
  test.setTimeout(120000);
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
    timezoneId: "America/Los_Angeles",
  });
  const page = await context.newPage();
  const preview = await browser.newPage({
    viewport: { width: 390, height: 900 },
  });
  const email = "m5-card-dates@example.test";
  const content = (text) =>
    JSON.stringify({
      format: "quill-delta",
      version: 1,
      data: { ops: [{ insert: `${text}\n` }] },
    });
  try {
    await register(page, "Date Owner", email, "Designer");
    await login(page, email);
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    const [accounts] = await root.query(
      "SELECT id FROM daily_test.accounts WHERE email_normalized = ?",
      [email],
    );
    const owner = accounts[0].id;
    const rows = [
      [
        "Prepare presentation",
        "2026-12-28",
        "2026-12-29",
        "Finish the opening slides.",
      ],
      [
        "Grocery list for the weekend",
        "2026-12-30",
        "2027-01-02",
        "Bread and fresh vegetables.",
      ],
      ["Plan spring trip", null, null, "Compare travel dates."],
      ["Organize files", "2027-01-02", null, "Sort the shared folder."],
      ["Due only", null, "2026-12-29", "Review the deadline."],
    ].map(([title, start, due, description]) => [
      owner,
      owner,
      title,
      "MEDIUM",
      "TODO",
      start,
      due,
      content(description),
    ]);
    await root.query(
      "INSERT INTO daily_test.tasks (account_id, modified_by_account_id, title, priority, status, start_date, due_date, content) VALUES ?",
      [rows],
    );
    await page.clock.setFixedTime(new Date("2026-12-31T12:00:00Z"));
    await page.reload();
    await expect(page.locator(".task-card")).toHaveCount(5);
    const card = (title) =>
      page.locator(".task-card", {
        has: page.locator(".task-title", { hasText: title }),
      });
    const dateRow = (title) => card(title).locator(".task-dates");
    await expect(dateRow("Prepare presentation")).toHaveText("28 Dec→29 Dec");
    await expect(dateRow("Grocery list for the weekend")).toHaveText(
      "30 Dec 2026→02 Jan 2027",
    );
    await expect(dateRow("Plan spring trip")).toHaveText("—→—");
    await expect(dateRow("Organize files")).toHaveText("02 Jan 2027→—");
    await expect(dateRow("Due only")).toHaveText("—→29 Dec");
    await expect(
      dateRow("Prepare presentation").locator("time").first(),
    ).toHaveAttribute("aria-label", "Start date 28 December 2026");
    await expect(
      dateRow("Prepare presentation").locator("time").last(),
    ).toHaveAttribute("aria-label", "Due date 29 December 2026");
    await expect(
      dateRow("Grocery list for the weekend").locator("time").last(),
    ).toHaveAttribute("datetime", "2027-01-02");
    await expect(
      dateRow("Plan spring trip").locator("span").first(),
    ).toHaveAttribute("aria-label", "No start date");
    await expect(
      dateRow("Plan spring trip").locator("span").last(),
    ).toHaveAttribute("aria-label", "No due date");
    await page.locator(".task-select").first().check();
    await expect(page.locator(".task-select:checked")).toHaveCount(1);
    await expect(dateRow("Prepare presentation")).toHaveText("28 Dec→29 Dec");
    await preview.goto(
      `file:///${resolve(".atlas/card-preview/m5-list-route-preview.html").replaceAll("\\", "/")}`,
    );
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") {
        await page.setViewportSize({ width: 390, height: 900 });
        await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="Settings"]').click();
        await page.locator("#theme").click();
        await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="My Tasks"]').click();
        await preview
          .locator("body")
          .evaluate((body) => body.classList.add("dark"));
      }
      for (const width of [320, 390, 700, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await preview.setViewportSize({ width, height: 900 });
        const layout = await page.locator(".task-card").evaluateAll((cards) =>
          cards.map((element) => {
            const box = (selector) =>
              element.querySelector(selector).getBoundingClientRect();
            const cardBox = element.getBoundingClientRect();
            const dates = box(".task-dates");
            const start = element
              .querySelector(".task-dates > :first-child")
              .getBoundingClientRect();
            const arrow = box(".task-date-arrow");
            const due = element
              .querySelector(".task-dates > :last-child")
              .getBoundingClientRect();
            const badges = [
              ...element.querySelectorAll(".task-badges > *"),
            ].map((badge) => badge.getBoundingClientRect());
            const checkbox = box(".task-select");
            return {
              cardHeight: cardBox.height,
              within:
                dates.left >= cardBox.left && dates.right <= cardBox.right,
              vertical:
                dates.top >= box(".task-card-top").bottom &&
                dates.bottom <= box(".task-title").top,
              horizontal: start.right <= arrow.left && arrow.right <= due.left,
              centered:
                Math.abs(
                  (arrow.left + arrow.right) / 2 -
                    (dates.left + dates.right) / 2,
                ) < 1,
              textFits: [
                ...element.querySelectorAll(
                  ".task-dates > :not(.task-date-arrow)",
                ),
              ].every((part) => part.scrollWidth <= part.clientWidth),
              badgeGaps: badges
                .slice(1)
                .map((badge, index) => badge.left - badges[index].right),
              badgesFit:
                badges[0].left >= checkbox.right + 4 &&
                badges.at(-1).right <= cardBox.right - 12,
            };
          }),
        );
        for (const item of layout) {
          expect(item.cardHeight).toBe(252);
          expect(item.within).toBe(true);
          expect(item.vertical).toBe(true);
          expect(item.horizontal).toBe(true);
          expect(item.centered).toBe(true);
          expect(item.textFits).toBe(true);
          expect(
            item.badgeGaps.every((gap) => gap >= (width > 700 ? 6 : 4) - 0.1),
          ).toBe(true);
          expect(item.badgesFit).toBe(true);
        }
        await capture(page, `m5-02-01-live-${width}-${theme}`);
        await capture(preview, `m5-02-01-study-${width}-${theme}`);
      }
    }
    await page.locator("#search").fill("No matching task");
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await page.locator("#search").fill("");
    await expect(page.locator(".task-card")).toHaveCount(5);
    await page.route("**/api/tasks?**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.tasks.find(
        (task) => task.title === "Prepare presentation",
      ).startDate = "2026-02-30";
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    await expect(
      dateRow("Prepare presentation").locator("span").first(),
    ).toHaveAttribute("aria-label", "No start date");
  } finally {
    await context.close();
    await preview.close();
  }
});

test("M6-02 Report-Only CSP and auth shell styles on live routes", async ({
  page,
}) => {
  test.setTimeout(120000);
  const violations = [];
  const responses = [];
  const styles = [];
  const assets = [];
  const assetFailures = [];
  const email = `csp-${randomBytes(5).toString("hex")}@example.test`;
  page.on("response", (response) => {
    if (response.url().includes("/vendor/quill/"))
      assets.push({ url: response.url(), status: response.status() });
  });
  await page.exposeFunction("recordCspViolation", (event) =>
    violations.push(event),
  );
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      window.recordCspViolation({
        directive: event.effectiveDirective,
        blockedURI: event.blockedURI,
        route: window.location.pathname,
        disposition: event.disposition,
      });
    });
  });
  const visit = async (route) => {
    const response = await page.goto(`${base}${route}`);
    responses.push({
      route,
      status: response.status(),
      reportOnly: response.headers()["content-security-policy-report-only"],
      enforced: response.headers()["content-security-policy"],
    });
    expect(responses.at(-1).status).toBe(200);
    expect(responses.at(-1).reportOnly).toContain("style-src-attr 'none'");
    expect(responses.at(-1).enforced).toBeUndefined();
  };
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await visit("/");
    await expect(page.locator("#welcome")).toBeVisible();
    styles.push(
      await page.evaluate(() => ({
        route: window.location.pathname,
        width: window.innerWidth,
        login: getComputedStyle(document.querySelector(".welcome-login"))
          .marginTop,
        register: getComputedStyle(document.querySelector(".welcome-register"))
          .marginTop,
        nav: getComputedStyle(document.querySelector(".workspace-nav")).display,
        inlineStyles: document.querySelectorAll("#app [style]").length,
      })),
    );
    expect(styles.at(-1)).toMatchObject({
      login: "24px",
      register: "10px",
      nav: "contents",
      inlineStyles: 0,
    });
    await capture(page, "m6-02-welcome-390-light");
    await page.locator("#goRegister").click();
    await capture(page, "m6-02-register-390-light");
    await page.locator("#registerBack").click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await capture(page, "m6-02-welcome-1440-light");
    await page.locator("#goLogin").click();
    await page.locator("#loginEmail").fill("missing@example.test");
    await page.locator("#loginPassword").fill("invalid password");
    await page.locator("#loginForm button.primary").click();
    await expect(page.locator("#authError")).not.toBeEmpty();
    await capture(page, "m6-02-login-error-1440-light");
    await register(page, "CSP Owner", email, "Planner");
    await login(page, email);
    await expect(page.locator(".task-card")).toHaveCount(0);
    styles.push(
      await page.evaluate(() => ({
        route: window.location.pathname,
        width: window.innerWidth,
        nav: getComputedStyle(document.querySelector(".workspace-nav")).display,
        inlineStyles: document.querySelectorAll("#app [style]").length,
      })),
    );
    expect(styles.at(-1)).toMatchObject({
      nav: "contents",
      inlineStyles: 0,
    });
    await capture(page, "m6-02-shell-1440-light");
    await page.locator('#nav [data-page="Settings"]').click();
    await expect(page.locator("#settings")).toBeVisible();
    await page.locator("#theme").click();
    await capture(page, "m6-02-settings-1440-dark");
    await page.setViewportSize({ width: 701, height: 900 });
    await capture(page, "m6-02-shell-701-dark");
    await page.setViewportSize({ width: 700, height: 900 });
    await page.locator("#mobileMenu").click();
    await capture(page, "m6-02-drawer-700-dark");
    await page.locator('#nav [data-page="My Tasks"]').click();
    await page.locator("#new").click();
    await expect(page).toHaveURL(/\/new$/);
    await visit("/new");
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-error")).not.toBeEmpty();
    await page
      .locator("#task-editor-title")
      .fill("<img src=x onerror=alert(1)>");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.locator("#task-editor-content .ql-editor").fill("Safe detail");
    await page.locator("#task-editor-content .ql-editor").click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.locator("#task-editor-ribbon .ql-bold").click();
    await expect(
      page.locator("#task-editor-content .ql-editor strong"),
    ).toContainText("Safe detail");
    await page.locator('#task-editor-ribbon .ql-list[value="check"]').click();
    await page.locator('#task-editor-ribbon [data-action="divider"]').click();
    await page.locator("#task-editor-save").click();
    await expect(page).toHaveURL(/\/\d+$/);
    const id = page.url().split("/").at(-1);
    await expect(page.locator("#task-editor-detail-title")).toHaveText(
      "<img src=x onerror=alert(1)>",
    );
    await expect(page.locator(".task-detail img")).toHaveCount(0);
    await expect(page.locator(".task-detail .ql-editor")).toHaveAttribute(
      "contenteditable",
      "false",
    );
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-card")).toHaveCount(1);
    await visit(`/${id}`);
    await page.locator("#task-editor-edit").click();
    await visit(`/${id}/edit`);
    await page.locator("#task-editor-title").fill("Dirty title");
    await page.locator("#task-editor-cancel").click();
    await expect(page.locator(".task-confirmation")).toBeVisible();
    await page.getByRole("button", { name: "Tetap di sini" }).click();
    await page.locator("#task-editor-cancel").click();
    await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
    await page.locator("#task-editor-delete").click();
    await expect(page.locator(".task-confirmation")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    const brokenAssetPage = await page.context().newPage();
    await brokenAssetPage.exposeFunction("recordCspViolation", (event) =>
      violations.push(event),
    );
    await brokenAssetPage.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        window.recordCspViolation({
          directive: event.effectiveDirective,
          blockedURI: event.blockedURI,
          route: window.location.pathname,
          disposition: event.disposition,
        });
      });
    });
    brokenAssetPage.on("requestfailed", (request) => {
      if (request.url().includes("/vendor/quill/"))
        assetFailures.push({ url: request.url(), failure: request.failure() });
    });
    await brokenAssetPage.route("**/vendor/quill/quill.js", (route) =>
      route.abort(),
    );
    await brokenAssetPage.goto(`${base}/${id}/edit`);
    await expect(brokenAssetPage.locator("#task-editor-error")).not.toBeEmpty();
    await brokenAssetPage.close();
    expect(
      assets.some(
        (asset) =>
          asset.url.endsWith("quill.js") && [200, 304].includes(asset.status),
      ),
    ).toBe(true);
    expect(
      assets.some(
        (asset) =>
          asset.url.endsWith("quill.snow.css") &&
          [200, 304].includes(asset.status),
      ),
    ).toBe(true);
    expect(assetFailures.some((asset) => asset.url.endsWith("quill.js"))).toBe(
      true,
    );
    const unknown = await page.request.get(`${base}/missing.js`);
    expect(unknown.status()).toBe(404);
    expect(
      unknown.headers()["content-security-policy-report-only"],
    ).toBeUndefined();
    expect(violations.every((event) => event.disposition === "report")).toBe(
      true,
    );
    if (evidence)
      await writeFile(
        resolve(evidence, "m6-02-csp-observation.json"),
        JSON.stringify(
          { responses, styles, assets, assetFailures, violations },
          null,
          2,
        ),
      );
  } finally {
    await removeDiscoveryFixtures([email]);
  }
});
