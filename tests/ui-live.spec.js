/* global localStorage */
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
      await expect(page.getByText("New task")).toHaveCount(0);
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
