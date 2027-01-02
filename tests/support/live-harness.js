import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { expect } from "@playwright/test";
import { createDisposableFixture, freePort } from "./disposable-fixture.js";

export const evidence = process.env.DAILY_UI_EVIDENCE_DIR;
const captureMode = process.env.DAILY_UI_CAPTURE_MODE || "all";
export const source = resolve("requirements/UI/daily-workspace-quill-v12.html");
export let root;
export let base;
let fixture;

export async function capture(page, name) {
  const baseline = name.includes("source-") || name.includes("-study-");
  if (
    evidence &&
    (captureMode === "all" ||
      (captureMode === "current" && !baseline) ||
      (captureMode === "baseline" && baseline))
  )
    await page.screenshot({
      path: resolve(evidence, `${name}.png`),
      fullPage: true,
    });
}

export async function removeDiscoveryFixtures(emails) {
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

export async function register(page, name, email, jobTitle) {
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

export async function login(page, email) {
  await page.locator("#loginEmail").fill(email);
  await page.locator("#loginPassword").fill("A long test password 123");
  await page.locator("#loginForm button.primary").click();
  await expect(page.locator("#workspace")).toBeVisible();
}

export function installLiveHarness(test) {
  test.beforeAll(async () => {
    fixture = await createDisposableFixture({ prefix: "daily-m1-04-mysql-" });
    try {
      root = fixture.root;
      const password = randomBytes(24).toString("hex");
      await root.query("CREATE DATABASE daily_test");
      await root.query("CREATE USER 'daily_test'@'127.0.0.1' IDENTIFIED BY ?", [
        password,
      ]);
      await root.query(
        "GRANT ALL PRIVILEGES ON daily_test.* TO 'daily_test'@'127.0.0.1'",
      );
      const env = fixture.env("daily_test", "daily_test", password, {
        DAILY_PORT: String(await freePort()),
      });
      fixture.migrate(env);
      await fixture.startServer(env);
      base = `http://127.0.0.1:${env.DAILY_PORT}`;
      if (evidence) await mkdir(evidence, { recursive: true });
    } catch (error) {
      await fixture.close();
      fixture = null;
      root = null;
      throw error;
    }
  });
  test.afterAll(async () => {
    if (fixture) await fixture.close();
    fixture = null;
    root = null;
  });
}

export async function interruptDatabase() {
  await fixture.stopDatabase();
  root = null;
}

export async function resumeDatabase() {
  root = await fixture.restartDatabase();
}
